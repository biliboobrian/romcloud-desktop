// Mode console, côté Windows : manettes surveillées en permanence (XInput, lu même quand RomCloud
// n'est pas au premier plan) et fenêtres des autres programmes.
//
// - Pendant un jeu, bouton Xbox (Guide) tenu 1 s, ou Back + Start tenus 2 s : RomCloud revient au
//   premier plan avec le menu du jeu (« console:gameMenu » : revenir au jeu ou le quitter).
// - Manette connectée ou déconnectée, batterie faible : « console:pad », « console:padBattery ».
// - Fenêtre d'un autre programme apparue pendant que RomCloud est affiché (installation, demande
//   d'un jeu…) : « console:windowAppeared ».
// - Liste des fenêtres ouvertes, pour y revenir ou les fermer depuis RomCloud.
use crate::error::{AppError, Result};
use serde_json::{json, Value};
use std::sync::Mutex;

/// Processus des jeux lancés par RomCloud (moteur intégré, émulateurs, jeux PC).
static GAME_PIDS: Mutex<Vec<u32>> = Mutex::new(Vec::new());
/// Fenêtre au premier plan quand le menu du jeu a été demandé : (fenêtre, processus).
static GAME_WINDOW: Mutex<Option<(isize, u32)>> = Mutex::new(None);

/// Jeu lancé : son processus est retenu (« Quitter le jeu » le ferme, avec ceux qu'il a lancés).
pub fn track(pid: Option<u32>) {
    if let Some(pid) = pid {
        let mut list = GAME_PIDS.lock().unwrap();
        list.retain(|&p| imp::alive(p));
        list.push(pid);
    }
}

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::{BOOL, PCSTR, PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HWND, LPARAM, WPARAM};
    use windows::Win32::Graphics::Dwm::{DwmGetWindowAttribute, DWMWA_CLOAKED};
    use windows::Win32::System::LibraryLoader::{GetProcAddress, LoadLibraryW};
    use windows::Win32::System::Threading::{GetExitCodeProcess, OpenProcess, QueryFullProcessImageNameW, PROCESS_NAME_WIN32, PROCESS_QUERY_LIMITED_INFORMATION};
    use windows::Win32::UI::Input::KeyboardAndMouse::{keybd_event, KEYEVENTF_KEYUP, VK_MENU};
    use windows::Win32::UI::Input::XboxController::{XInputGetBatteryInformation, BATTERY_DEVTYPE_GAMEPAD, BATTERY_LEVEL_EMPTY, BATTERY_LEVEL_LOW, BATTERY_TYPE_DISCONNECTED, BATTERY_TYPE_WIRED, XINPUT_BATTERY_INFORMATION, XINPUT_STATE};
    use windows::Win32::UI::WindowsAndMessaging::*;

    const GUIDE: u16 = 0x0400;
    const BACK: u16 = 0x0020;
    const START: u16 = 0x0010;
    const STILL_ACTIVE: u32 = 259;

    type GetState = unsafe extern "system" fn(u32, *mut XINPUT_STATE) -> u32;

    pub fn alive(pid: u32) -> bool {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return false };
            let mut code = 0u32;
            let ok = GetExitCodeProcess(h, &mut code).is_ok() && code == STILL_ACTIVE;
            let _ = CloseHandle(h);
            ok
        }
    }

    /// Nom de l'exécutable du processus [pid] (« game.exe »), vide s'il n'est pas lisible.
    pub fn exe_name(pid: u32) -> String {
        unsafe {
            let Ok(h) = OpenProcess(PROCESS_QUERY_LIMITED_INFORMATION, false, pid) else { return String::new() };
            let mut buf = [0u16; 1024];
            let mut len = buf.len() as u32;
            let ok = QueryFullProcessImageNameW(h, PROCESS_NAME_WIN32, PWSTR(buf.as_mut_ptr()), &mut len).is_ok();
            let _ = CloseHandle(h);
            if !ok {
                return String::new();
            }
            let path = String::from_utf16_lossy(&buf[..len as usize]);
            path.rsplit('\\').next().unwrap_or("").to_string()
        }
    }

    fn title(hwnd: HWND) -> String {
        unsafe {
            let len = GetWindowTextLengthW(hwnd);
            if len <= 0 {
                return String::new();
            }
            let mut buf = vec![0u16; len as usize + 1];
            let n = GetWindowTextW(hwnd, &mut buf);
            String::from_utf16_lossy(&buf[..n.max(0) as usize])
        }
    }

    fn pid_of(hwnd: HWND) -> u32 {
        let mut pid = 0u32;
        unsafe { GetWindowThreadProcessId(hwnd, Some(&mut pid)) };
        pid
    }

    fn ours(pid: u32) -> bool {
        pid == std::process::id()
    }

    /// RomCloud est au premier plan.
    pub fn foreground_is_ours() -> bool {
        let hwnd = unsafe { GetForegroundWindow() };
        !hwnd.is_invalid() && ours(pid_of(hwnd))
    }

    /// Fenêtres principales visibles des autres programmes (ni outils, ni fenêtres masquées par Windows).
    pub fn windows() -> Vec<(isize, String, u32)> {
        unsafe extern "system" fn each(hwnd: HWND, lparam: LPARAM) -> BOOL {
            let list = &mut *(lparam.0 as *mut Vec<HWND>);
            list.push(hwnd);
            BOOL(1)
        }
        let mut all: Vec<HWND> = Vec::new();
        unsafe {
            let _ = EnumWindows(Some(each), LPARAM(&mut all as *mut _ as isize));
        }
        let mut out = Vec::new();
        for hwnd in all {
            unsafe {
                if !IsWindowVisible(hwnd).as_bool() {
                    continue;
                }
                if GetWindow(hwnd, GW_OWNER).is_ok_and(|o| !o.is_invalid()) {
                    continue;
                }
                let ex = GetWindowLongW(hwnd, GWL_EXSTYLE) as u32;
                if ex & WS_EX_TOOLWINDOW.0 != 0 {
                    continue;
                }
                let mut cloaked = 0u32;
                if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 {
                    continue;
                }
            }
            let pid = pid_of(hwnd);
            let name = title(hwnd);
            if ours(pid) || name.trim().is_empty() || name == "Program Manager" {
                continue;
            }
            out.push((hwnd.0 as isize, name, pid));
        }
        out
    }

    /// Aucune vraie fenêtre au premier plan : rien, le bureau, une fenêtre cachée ou masquée par
    /// Windows, ou l'écran de verrouillage resté devant après le déverrouillage (sortie de veille en
    /// mode console, sans le bureau de Windows pour redonner le focus).
    pub fn foreground_orphan() -> bool {
        unsafe {
            let hwnd = GetForegroundWindow();
            if hwnd.is_invalid() || !IsWindowVisible(hwnd).as_bool() || hwnd == GetShellWindow() || hwnd == GetDesktopWindow() {
                return true;
            }
            let mut cloaked = 0u32;
            if DwmGetWindowAttribute(hwnd, DWMWA_CLOAKED, &mut cloaked as *mut _ as *mut _, 4).is_ok() && cloaked != 0 {
                return true;
            }
            let exe = exe_name(pid_of(hwnd)).to_ascii_lowercase();
            exe == "lockapp.exe" || exe == "logonui.exe"
        }
    }

    /// Fenêtre [id] ramenée au premier plan (restaurée si réduite).
    pub fn focus_window(id: isize) -> bool {
        let hwnd = HWND(id as *mut _);
        unsafe {
            if !IsWindow(Some(hwnd)).as_bool() {
                return false;
            }
            if IsIconic(hwnd).as_bool() {
                let _ = ShowWindow(hwnd, SW_RESTORE);
            }
            let _ = BringWindowToTop(hwnd);
            if !SetForegroundWindow(hwnd).as_bool() {
                // Premier plan refusé par Windows : une frappe d'Alt simulée le débloque.
                keybd_event(VK_MENU.0 as u8, 0, Default::default(), 0);
                keybd_event(VK_MENU.0 as u8, 0, KEYEVENTF_KEYUP, 0);
                return SetForegroundWindow(hwnd).as_bool();
            }
        }
        true
    }

    /// Demande de fermeture de la fenêtre [id] (comme sa croix).
    pub fn close_window(id: isize) -> bool {
        unsafe { PostMessageW(Some(HWND(id as *mut _)), WM_CLOSE, WPARAM(0), LPARAM(0)).is_ok() }
    }

    /// Fenêtre au premier plan : (fenêtre, titre, processus).
    pub fn foreground() -> Option<(isize, String, u32)> {
        let hwnd = unsafe { GetForegroundWindow() };
        if hwnd.is_invalid() {
            return None;
        }
        Some((hwnd.0 as isize, title(hwnd), pid_of(hwnd)))
    }

    /// Fenêtre de RomCloud ramenée au premier plan, par-dessus le jeu.
    pub fn bring_romcloud() {
        let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) else { return };
        let _ = window.unminimize();
        let _ = window.show();
        if let Ok(h) = window.hwnd() {
            focus_window(h.0 as isize);
        }
        let _ = window.set_focus();
    }

    /// XInputGetState, ou XInputGetStateEx (numéro 100 de xinput1_4.dll) qui lit aussi le bouton Guide.
    fn load_xinput() -> Option<GetState> {
        unsafe {
            for dll in ["xinput1_4.dll", "xinput1_3.dll", "xinput9_1_0.dll"] {
                let name: Vec<u16> = dll.encode_utf16().chain(std::iter::once(0)).collect();
                let Ok(module) = LoadLibraryW(PCWSTR(name.as_ptr())) else { continue };
                if let Some(f) = GetProcAddress(module, PCSTR(100usize as *const u8)) {
                    return Some(std::mem::transmute::<unsafe extern "system" fn() -> isize, GetState>(f));
                }
                if let Some(f) = GetProcAddress(module, PCSTR(b"XInputGetState\0".as_ptr())) {
                    return Some(std::mem::transmute::<unsafe extern "system" fn() -> isize, GetState>(f));
                }
            }
        }
        None
    }

    /// Niveau de batterie de la manette [index] : Some("low" | "empty"), None si correct ou filaire.
    fn battery_warning(index: u32) -> Option<&'static str> {
        let mut info = XINPUT_BATTERY_INFORMATION::default();
        if unsafe { XInputGetBatteryInformation(index, BATTERY_DEVTYPE_GAMEPAD, &mut info) } != 0 {
            return None;
        }
        if info.BatteryType == BATTERY_TYPE_WIRED || info.BatteryType == BATTERY_TYPE_DISCONNECTED {
            return None;
        }
        if info.BatteryLevel == BATTERY_LEVEL_EMPTY {
            Some("empty")
        } else if info.BatteryLevel == BATTERY_LEVEL_LOW {
            Some("low")
        } else {
            None
        }
    }

    /// Manette Sony ou Nintendo (Windows.Gaming.Input, que XInput ne voit pas) : boutons lus comme
    /// ceux d'une manette Xbox (PS / Home = Guide, Create / Share / − = Back, Options / + = Start :
    /// boutons 12, 8 et 9 de leur description HID).
    struct Raw {
        ctrl: windows::Gaming::Input::RawGameController,
        id: String,
        name: String,
        warned: Option<&'static str>,
        buttons: Vec<bool>,
        switches: Vec<windows::Gaming::Input::GameControllerSwitchPosition>,
        axes: Vec<f64>,
        signature: u64,
    }

    const SONY: u16 = 0x054C;
    const NINTENDO: u16 = 0x057E;

    /// Liste des manettes Sony et Nintendo mise à jour ; [announce] : arrivées et départs signalés.
    fn refresh_raw(known: &mut Vec<Raw>, announce: bool) {
        use windows::Gaming::Input::{Gamepad, GameControllerSwitchPosition, RawGameController};
        let Ok(all) = RawGameController::RawGameControllers() else { return };
        let mut seen = Vec::new();
        let mut xinput_vendors: Vec<u16> = Vec::new();
        for ctrl in all {
            let vendor = ctrl.HardwareVendorId().unwrap_or(0);
            // Manette vue comme une manette Xbox (XInput) : lue par XInput, pas ici. Son fabricant est
            // relevé pour l'interface (le navigateur n'y voit qu'une « Xbox 360 Controller ») : une
            // manette Sony passée par un pilote XInput (PS3 avec DsHidMini, SCP…) garde le sien.
            if Gamepad::FromGameController(&ctrl).is_ok() {
                xinput_vendors.push(vendor);
                continue;
            }
            if vendor != SONY && vendor != NINTENDO {
                continue;
            }
            let id = ctrl.NonRoamableId().map(|s| s.to_string()).unwrap_or_default();
            seen.push(id.clone());
            if known.iter().any(|r| r.id == id) {
                continue;
            }
            let name = ctrl.DisplayName().map(|s| s.to_string()).unwrap_or_default();
            let count = |n: windows::core::Result<i32>| n.unwrap_or(0).max(0) as usize;
            let (b, s, a) = (count(ctrl.ButtonCount()), count(ctrl.SwitchCount()), count(ctrl.AxisCount()));
            if announce {
                crate::events::emit("console:pad", json!({ "name": name, "connected": true }));
            }
            known.push(Raw { ctrl, id, name, warned: None, buttons: vec![false; b], switches: vec![GameControllerSwitchPosition::Center; s], axes: vec![0.0; a], signature: 0 });
        }
        known.retain(|r| {
            let keep = seen.contains(&r.id);
            if !keep && announce {
                crate::events::emit("console:pad", json!({ "name": r.name, "connected": false }));
            }
            keep
        });
        xinput_vendors.sort_unstable();
        xinput_vendors.dedup();
        let mut known = super::XINPUT_VENDORS.lock().unwrap();
        if known.as_ref() != Some(&xinput_vendors) {
            *known = Some(xinput_vendors.clone());
            drop(known);
            crate::events::emit("console:padVendors", json!(xinput_vendors));
        }
    }

    /// Boutons Guide / Back / Start de [r] (masque XInput) ; vrai en second si la manette a bougé.
    fn read_raw(r: &mut Raw) -> (u16, bool) {
        if r.ctrl.GetCurrentReading(&mut r.buttons, &mut r.switches, &mut r.axes).is_err() {
            return (0, false);
        }
        let on = |i: usize| r.buttons.get(i).copied().unwrap_or(false);
        let mut mask = 0u16;
        if on(12) {
            mask |= GUIDE;
        }
        if on(8) {
            mask |= BACK;
        }
        if on(9) {
            mask |= START;
        }
        // Empreinte des boutons, croix et sticks (au huitième près) : activité de l'utilisateur.
        let mut sig: u64 = 0;
        for (i, b) in r.buttons.iter().enumerate().take(48) {
            if *b {
                sig |= 1 << i;
            }
        }
        for (i, s) in r.switches.iter().enumerate() {
            sig = sig.wrapping_mul(31).wrapping_add(s.0 as u64 + i as u64);
        }
        for a in &r.axes {
            sig = sig.wrapping_mul(31).wrapping_add((a * 8.0).round() as i64 as u64);
        }
        let moved = sig != r.signature;
        r.signature = sig;
        (mask, moved)
    }

    /// Batterie de [r] : Some("low" | "empty") sous 20 % / 5 %.
    fn raw_battery(r: &Raw) -> Option<&'static str> {
        let report = r.ctrl.TryGetBatteryReport().ok()?;
        let left = report.RemainingCapacityInMilliwattHours().ok()?.Value().ok()?;
        let full = report.FullChargeCapacityInMilliwattHours().ok()?.Value().ok()?;
        if full <= 0 {
            return None;
        }
        let percent = left * 100 / full;
        if percent <= 5 {
            Some("empty")
        } else if percent <= 20 {
            Some("low")
        } else {
            None
        }
    }

    /// Secondes depuis la dernière frappe ou le dernier mouvement de souris.
    fn input_idle_secs() -> u64 {
        use windows::Win32::System::SystemInformation::GetTickCount;
        use windows::Win32::UI::Input::KeyboardAndMouse::{GetLastInputInfo, LASTINPUTINFO};
        let mut info = LASTINPUTINFO { cbSize: std::mem::size_of::<LASTINPUTINFO>() as u32, dwTime: 0 };
        if !unsafe { GetLastInputInfo(&mut info) }.as_bool() {
            return 0;
        }
        (unsafe { GetTickCount() }.wrapping_sub(info.dwTime) / 1000) as u64
    }

    /// Manette utilisée : Windows ne s'endort pas et garde l'écran allumé (la manette ne compte pas
    /// pour lui comme une activité, d'où l'écran éteint au milieu d'une partie d'émulateur).
    fn keep_awake() {
        use windows::Win32::System::Power::{SetThreadExecutionState, ES_DISPLAY_REQUIRED, ES_SYSTEM_REQUIRED};
        unsafe { SetThreadExecutionState(ES_SYSTEM_REQUIRED | ES_DISPLAY_REQUIRED) };
    }

    /// Boucle de surveillance (fil à part, toutes les 50 ms).
    pub fn watch() {
        use std::time::{Duration, Instant};
        use windows::Win32::System::WinRT::{RoInitialize, RO_INIT_MULTITHREADED};
        let _ = unsafe { RoInitialize(RO_INIT_MULTITHREADED) };
        let get_state = load_xinput();
        let mut connected = [false; 4];
        let mut packets = [0u32; 4];
        let mut warned: [Option<&str>; 4] = [None; 4];
        let mut raws: Vec<Raw> = Vec::new();
        refresh_raw(&mut raws, false);
        // Combinaison tenue (menu du jeu) et appui court sur Guide (menu rapide dans RomCloud).
        let mut held_since: Option<Instant> = None;
        let mut fired = false;
        let mut guide_since: Option<Instant> = None;
        let mut known_windows: Option<Vec<isize>> = None;
        let mut away_since: Option<Instant> = None;
        // Mise en veille après une inactivité : dernière action à la manette, réglage relu toutes les 10 s.
        let mut last_pad = Instant::now();
        let mut last_awake = Instant::now() - Duration::from_secs(60);
        let mut idle_minutes: u64 = 30;
        let mut idle_warned = false;
        let mut tick: u64 = 0;
        let mut last_refocus = Instant::now() - Duration::from_secs(60);
        loop {
            let mut buttons = 0u16;
            let mut moved = false;
            if let Some(get_state) = get_state {
                for i in 0..4u32 {
                    let slot = i as usize;
                    // Emplacement libre : relu toutes les 2 s seulement (lecture lente quand rien n'y est).
                    if !connected[slot] && tick % 40 != 0 {
                        continue;
                    }
                    let mut state = XINPUT_STATE::default();
                    let now = unsafe { get_state(i, &mut state) } == 0;
                    if now != connected[slot] {
                        connected[slot] = now;
                        if !now {
                            warned[slot] = None;
                        }
                        // Premier passage : manettes déjà là, pas annoncées.
                        if tick > 0 {
                            crate::events::emit("console:pad", json!({ "index": i, "connected": now }));
                        }
                    }
                    if now {
                        buttons |= state.Gamepad.wButtons.0;
                        // Numéro de paquet : change à chaque mouvement de la manette.
                        if state.dwPacketNumber != packets[slot] {
                            moved |= tick > 0;
                            packets[slot] = state.dwPacketNumber;
                        }
                    }
                }
            }
            if tick % 40 == 10 {
                refresh_raw(&mut raws, true);
            }
            for r in &mut raws {
                let (mask, m) = read_raw(r);
                buttons |= mask;
                moved |= m;
            }
            // Mode console, rien en cours, aucune fenêtre devant (sortie de veille : l'écran de
            // verrouillage parti, personne ne reprend le focus et l'interface ignore la manette) :
            // la manette ramène RomCloud au premier plan. Une seconde au moins entre deux essais.
            if moved && !foreground_is_ours() && last_refocus.elapsed() >= Duration::from_secs(1) && crate::shell_mode::active() && crate::launcher::games_running() == 0 && foreground_orphan() {
                last_refocus = Instant::now();
                bring_romcloud();
            }
            if moved {
                last_pad = Instant::now();
                if last_awake.elapsed() >= Duration::from_secs(30) {
                    last_awake = Instant::now();
                    keep_awake();
                }
            }
            // Guide tenu 1 s, ou Back + Start tenus 2 s : menu du jeu.
            let guide = buttons & GUIDE != 0;
            let combo = buttons & (BACK | START) == BACK | START;
            if guide || combo {
                let since = *held_since.get_or_insert_with(Instant::now);
                let needed = if guide { 1000 } else { 2000 };
                if !fired && since.elapsed().as_millis() >= needed {
                    fired = true;
                    if !foreground_is_ours() && (crate::shell_mode::active() || crate::launcher::games_running() > 0) {
                        super::open_game_menu();
                    }
                }
            } else {
                held_since = None;
            }
            // Guide relâché après un appui court, RomCloud au premier plan : menu rapide.
            if guide {
                guide_since.get_or_insert_with(Instant::now);
            } else if let Some(since) = guide_since.take() {
                if !fired && since.elapsed() < Duration::from_millis(600) && foreground_is_ours() {
                    crate::events::emit("console:guide", ());
                }
            }
            if !guide && !combo {
                fired = false;
            }
            // Batterie des manettes sans fil : toutes les minutes.
            if tick % 1200 == 600 {
                for i in 0..4u32 {
                    let slot = i as usize;
                    if !connected[slot] {
                        continue;
                    }
                    let level = battery_warning(i);
                    if level.is_some() && level != warned[slot] {
                        crate::events::emit("console:padBattery", json!({ "index": i, "level": level }));
                    }
                    warned[slot] = level;
                }
                for r in &mut raws {
                    let level = raw_battery(r);
                    if level.is_some() && level != r.warned {
                        crate::events::emit("console:padBattery", json!({ "name": r.name, "level": level }));
                    }
                    r.warned = level;
                }
            }
            // Mode console, jeu au premier plan depuis 5 s : interface de RomCloud mise en pause
            // complète (WebView2 suspendu) ; réveillée dès que RomCloud revient devant.
            if super::webview_suspended() {
                if foreground_is_ours() || crate::launcher::games_running() == 0 {
                    super::set_webview_suspended(false);
                }
            } else if tick % 20 == 15 {
                let away = crate::shell_mode::active() && crate::launcher::games_running() > 0 && !foreground_is_ours();
                if !away {
                    away_since = None;
                } else if away_since.get_or_insert_with(Instant::now).elapsed() >= Duration::from_secs(5) {
                    super::set_webview_suspended(true);
                }
            }
            // Mode console : fenêtres apparues pendant que RomCloud est affiché (toutes les 2 s).
            if tick % 40 == 20 {
                if crate::shell_mode::active() {
                    let list = windows();
                    let ids: Vec<isize> = list.iter().map(|w| w.0).collect();
                    if let Some(known) = &known_windows {
                        if foreground_is_ours() && crate::launcher::games_running() == 0 {
                            for (id, title, pid) in list.iter().filter(|w| !known.contains(&w.0)) {
                                crate::events::emit("console:windowAppeared", json!({ "id": id, "title": title, "exe": exe_name(*pid) }));
                            }
                        }
                    }
                    known_windows = Some(ids);
                } else {
                    known_windows = None;
                }
            }
            // Mode console : mise en veille après [idle_minutes] sans rien faire (ni jeu ni
            // téléchargement en cours), prévenue une minute avant.
            if tick % 200 == 0 {
                idle_minutes = crate::settings::load()["idleSleep"].as_u64().unwrap_or(30);
            }
            if tick % 20 == 5 {
                let busy = !crate::shell_mode::active() || idle_minutes == 0 || crate::launcher::games_running() > 0 || crate::downloads::active_count() > 0;
                let idle = last_pad.elapsed().as_secs().min(input_idle_secs());
                let limit = idle_minutes * 60;
                if busy || idle + 60 < limit {
                    if idle_warned {
                        idle_warned = false;
                        crate::events::emit("console:idle", json!({ "seconds": null }));
                    }
                } else if idle >= limit {
                    idle_warned = false;
                    last_pad = Instant::now();
                    crate::events::emit("console:idle", json!({ "seconds": null }));
                    let _ = crate::shell_mode::power("sleep");
                } else if !idle_warned {
                    idle_warned = true;
                    crate::events::emit("console:idle", json!({ "seconds": limit - idle }));
                }
            }
            tick += 1;
            std::thread::sleep(Duration::from_millis(50));
        }
    }

    /// Priorité du processus [pid] (None : RomCloud) : « below », « normal » ou « above ».
    pub fn set_priority(pid: Option<u32>, level: &str) {
        use windows::Win32::System::Threading::{GetCurrentProcess, SetPriorityClass, ABOVE_NORMAL_PRIORITY_CLASS, BELOW_NORMAL_PRIORITY_CLASS, NORMAL_PRIORITY_CLASS, PROCESS_SET_INFORMATION};
        let class = match level {
            "below" => BELOW_NORMAL_PRIORITY_CLASS,
            "above" => ABOVE_NORMAL_PRIORITY_CLASS,
            _ => NORMAL_PRIORITY_CLASS,
        };
        unsafe {
            match pid {
                None => {
                    let _ = SetPriorityClass(GetCurrentProcess(), class);
                }
                Some(pid) => {
                    if let Ok(h) = OpenProcess(PROCESS_SET_INFORMATION, false, pid) {
                        let _ = SetPriorityClass(h, class);
                        let _ = CloseHandle(h);
                    }
                }
            }
        }
    }

    /// Mode d'alimentation de Windows (« Meilleures performances » de la barre des tâches) : actuel,
    /// ou remplacé par [guid]. Fonctions de powrprof.dll lues à l'exécution (absentes avant Windows 10).
    pub fn power_overlay(set: Option<windows::core::GUID>) -> Option<windows::core::GUID> {
        type Get = unsafe extern "system" fn(*mut windows::core::GUID) -> u32;
        type Set = unsafe extern "system" fn(windows::core::GUID) -> u32;
        unsafe {
            let name: Vec<u16> = "powrprof.dll".encode_utf16().chain(std::iter::once(0)).collect();
            let module = LoadLibraryW(PCWSTR(name.as_ptr())).ok()?;
            match set {
                None => {
                    let f = GetProcAddress(module, PCSTR(b"PowerGetEffectiveOverlayScheme\0".as_ptr()))?;
                    let get = std::mem::transmute::<unsafe extern "system" fn() -> isize, Get>(f);
                    let mut guid = windows::core::GUID::zeroed();
                    (get(&mut guid) == 0).then_some(guid)
                }
                Some(guid) => {
                    let f = GetProcAddress(module, PCSTR(b"PowerSetActiveOverlayScheme\0".as_ptr()))?;
                    let put = std::mem::transmute::<unsafe extern "system" fn() -> isize, Set>(f);
                    (put(guid) == 0).then_some(guid)
                }
            }
        }
    }

    /// Valeur DWORD de HKCU\[key]\[name].
    pub fn read_hkcu_dword(key: &str, name: &str) -> Option<u32> {
        use windows::Win32::System::Registry::{RegGetValueW, HKEY_CURRENT_USER, RRF_RT_REG_DWORD};
        let (k, v) = (wide(key), wide(name));
        let mut value = 0u32;
        let mut size = 4u32;
        let status = unsafe { RegGetValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_DWORD, None, Some((&mut value as *mut u32).cast()), Some(&mut size)) };
        (status.0 == 0).then_some(value)
    }

    pub fn write_hkcu_dword(key: &str, name: &str, value: u32) -> bool {
        use windows::Win32::System::Registry::{RegSetKeyValueW, HKEY_CURRENT_USER, REG_DWORD};
        let (k, v) = (wide(key), wide(name));
        unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), REG_DWORD.0, Some((&value as *const u32).cast()), 4).0 == 0 }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Processus [pid] fermé avec tous ceux qu'il a lancés (taskkill /T /F, sans fenêtre).
    pub fn kill_tree(pid: u32) -> bool {
        use std::os::windows::process::CommandExt;
        std::process::Command::new("taskkill.exe")
            .args(["/PID", &pid.to_string(), "/T", "/F"])
            .creation_flags(0x0800_0000)
            .status()
            .is_ok_and(|s| s.success())
    }
}

#[cfg(not(windows))]
mod imp {
    pub fn alive(_: u32) -> bool {
        false
    }
    pub fn exe_name(_: u32) -> String {
        String::new()
    }
    pub fn windows() -> Vec<(isize, String, u32)> {
        Vec::new()
    }
    pub fn focus_window(_: isize) -> bool {
        false
    }
    pub fn close_window(_: isize) -> bool {
        false
    }
    pub fn foreground() -> Option<(isize, String, u32)> {
        None
    }
    pub fn bring_romcloud() {}
    pub fn watch() {}
    pub fn kill_tree(_: u32) -> bool {
        false
    }
}

/// Fabricants (identifiants USB) des manettes XInput branchées, relevés par la surveillance des
/// manettes ; None avant le premier relevé.
static XINPUT_VENDORS: Mutex<Option<Vec<u16>>> = Mutex::new(None);

/// Fabricants des manettes que le navigateur voit comme des manettes Xbox (XInput), pour choisir les
/// boutons affichés ; null tant qu'ils ne sont pas connus (ou hors Windows).
pub fn xinput_vendors() -> Value {
    json!(*XINPUT_VENDORS.lock().unwrap())
}

/// Surveillance des manettes et des fenêtres, démarrée une fois avec l'application.
pub fn start() {
    std::thread::spawn(imp::watch);
}

/// Menu du jeu : la fenêtre au premier plan (le jeu) est retenue, RomCloud revient par-dessus et
/// l'interface affiche « Revenir au jeu » / « Quitter le jeu ».
pub fn open_game_menu() {
    let Some((id, title, pid)) = imp::foreground() else { return };
    set_webview_suspended(false);
    *GAME_WINDOW.lock().unwrap() = Some((id, pid));
    crate::events::emit("console:gameMenu", json!({ "title": title, "exe": imp::exe_name(pid) }));
    imp::bring_romcloud();
}

/// Retour au jeu laissé par le menu du jeu.
pub fn resume_game() -> Result<Value> {
    let Some((id, _)) = *GAME_WINDOW.lock().unwrap() else { return Ok(json!(false)) };
    Ok(json!(imp::focus_window(id)))
}

/// Ferme le jeu : les jeux lancés par RomCloud encore ouverts, et le programme dont la fenêtre était
/// au premier plan (jeu lancé autrement, ou par un lanceur qui s'est fermé). Nombre fermé.
pub fn quit_game() -> Result<Value> {
    let mut pids: Vec<u32> = GAME_PIDS.lock().unwrap().drain(..).filter(|&p| imp::alive(p)).collect();
    if let Some((_, pid)) = GAME_WINDOW.lock().unwrap().take() {
        let name = imp::exe_name(pid).to_lowercase();
        if pid != std::process::id() && name != "explorer.exe" && !pids.contains(&pid) {
            pids.push(pid);
        }
    }
    let closed = pids.into_iter().filter(|&p| imp::kill_tree(p)).count();
    Ok(json!(closed))
}

/// Fenêtres ouvertes des autres programmes : [{ id, title, exe, game }].
pub fn windows() -> Value {
    let games = GAME_PIDS.lock().unwrap().clone();
    Value::Array(
        imp::windows()
            .into_iter()
            .map(|(id, title, pid)| json!({ "id": id, "title": title, "exe": imp::exe_name(pid), "game": games.contains(&pid) }))
            .collect(),
    )
}

pub fn focus_window(id: i64) -> Result<Value> {
    if imp::focus_window(id as isize) {
        Ok(Value::Null)
    } else {
        Err(AppError::new("console.windowGone", json!({})))
    }
}

pub fn close_window(id: i64) -> Result<Value> {
    imp::close_window(id as isize);
    // Laisse au programme le temps de se fermer (ou d'afficher « Enregistrer ? »).
    std::thread::sleep(std::time::Duration::from_millis(600));
    Ok(windows())
}

// ---------------------------------------------------------------------------
// Pendant les jeux : RomCloud se fait discret (priorité basse, mémoire de WebView2 rendue, interface
// en pause), le jeu passe en priorité haute et Windows en mode « Meilleures performances » ; tout est
// rétabli quand le dernier jeu se ferme.
// ---------------------------------------------------------------------------

/// Mode d'alimentation « Meilleures performances » (Windows 10 et 11, mode Équilibré).
#[cfg(windows)]
const BEST_PERFORMANCE: u128 = 0xded574b5_45a0_4f42_8737_46345c09c238;
/// Mode de gestion « Performances élevées », à défaut (anciens PC, autres modes).
#[cfg(windows)]
const HIGH_PERFORMANCE_SCHEME: &str = "8c5e7fda-e8bf-4a96-9a85-a6e23a8c635c";

/// Jeu lancé (processus [pid]) ; [first] : aucun autre jeu n'était ouvert.
pub fn on_game_started(pid: Option<u32>, first: bool) {
    std::thread::spawn(move || {
        let _one = PERF.lock().unwrap();
        game_started_now(pid, first);
    });
}

/// Un seul changement de mode à la fois (lancement et fermeture rapprochés).
static PERF: Mutex<()> = Mutex::new(());

fn game_started_now(pid: Option<u32>, first: bool) {
    #[cfg(windows)]
    if pid.is_some() {
        imp::set_priority(pid, "above");
    }
    if !first {
        return;
    }
    #[cfg(windows)]
    {
        imp::set_priority(None, "below");
        webview_memory(true);
        if crate::settings::load()["gamePerformance"].as_bool().unwrap_or(true) {
            performance_on();
        }
    }
    crate::events::emit("console:gameRunning", json!({ "running": true }));
}

/// Dernier jeu fermé.
pub fn on_games_stopped() {
    std::thread::spawn(|| {
        let _one = PERF.lock().unwrap();
        games_stopped_now();
    });
}

/// Au démarrage : mode d'alimentation laissé par un jeu en cours quand RomCloud s'est fermé, remis.
pub fn restore_performance() {
    #[cfg(windows)]
    std::thread::spawn(|| {
        let _one = PERF.lock().unwrap();
        performance_off();
    });
}

fn games_stopped_now() {
    set_webview_suspended(false);
    #[cfg(windows)]
    {
        imp::set_priority(None, "normal");
        webview_memory(false);
        performance_off();
    }
    crate::events::emit("console:gameRunning", json!({ "running": false }));
}

/// Mémoire de WebView2 : rendue autant que possible pendant un jeu ([low]), puis normale.
#[cfg(windows)]
fn webview_memory(low: bool) {
    let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) else { return };
    let _ = window.with_webview(move |webview| unsafe {
        use webview2_com::Microsoft::Web::WebView2::Win32::{ICoreWebView2_19, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW, COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL};
        use windows::core::Interface;
        if let Ok(core) = webview.controller().CoreWebView2() {
            if let Ok(core) = core.cast::<ICoreWebView2_19>() {
                let _ = core.SetMemoryUsageTargetLevel(if low { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_LOW } else { COREWEBVIEW2_MEMORY_USAGE_TARGET_LEVEL_NORMAL });
            }
        }
    });
}

static WEBVIEW_SUSPENDED: std::sync::atomic::AtomicBool = std::sync::atomic::AtomicBool::new(false);

/// Vrai si l'interface est en pause complète (jeu au premier plan).
pub fn webview_suspended() -> bool {
    WEBVIEW_SUSPENDED.load(std::sync::atomic::Ordering::SeqCst)
}

/**
 * Interface de RomCloud en pause complète ([suspend] : page cachée puis WebView2 suspendu, plus aucun
 * calcul ni minuterie) ou réveillée (reprise, page de nouveau affichée). Sans effet si rien ne change.
 */
pub fn set_webview_suspended(suspend: bool) {
    if WEBVIEW_SUSPENDED.swap(suspend, std::sync::atomic::Ordering::SeqCst) == suspend {
        return;
    }
    #[cfg(windows)]
    {
        let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) else { return };
        let _ = window.with_webview(move |webview| unsafe {
            use webview2_com::Microsoft::Web::WebView2::Win32::ICoreWebView2_3;
            use windows::core::Interface;
            let controller = webview.controller();
            let core = controller.CoreWebView2().ok().and_then(|c| c.cast::<ICoreWebView2_3>().ok());
            if suspend {
                // Suspension possible seulement page cachée.
                let _ = controller.SetIsVisible(false);
                if let Some(core) = core {
                    let handler = webview2_com::TrySuspendCompletedHandler::create(Box::new(|_, _| Ok(())));
                    let _ = core.TrySuspend(&handler);
                }
            } else {
                if let Some(core) = core {
                    let _ = core.Resume();
                }
                let _ = controller.SetIsVisible(true);
            }
        });
    }
}

/// powercfg sans fenêtre : sa sortie.
#[cfg(windows)]
fn powercfg(args: &[&str]) -> Option<String> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("powercfg.exe").args(args).creation_flags(0x0800_0000).output().ok()?;
    out.status.success().then(|| String::from_utf8_lossy(&out.stdout).into_owned())
}

/// Premier GUID (8-4-4-4-12) du texte.
#[cfg(windows)]
fn find_guid(text: &str) -> Option<String> {
    text.split(|c: char| !(c.is_ascii_hexdigit() || c == '-'))
        .find(|w| w.len() == 36 && w.split('-').map(str::len).eq([8, 4, 4, 4, 12]))
        .map(str::to_lowercase)
}

/// Windows en mode performance ; ce qu'il faudra remettre est gardé dans les réglages (rétabli au
/// prochain démarrage si RomCloud est fermé pendant le jeu).
#[cfg(windows)]
fn performance_on() {
    let mut restore = serde_json::Map::new();
    let best = windows::core::GUID::from_u128(BEST_PERFORMANCE);
    match imp::power_overlay(None) {
        Some(previous) if previous == best => {}
        Some(previous) if imp::power_overlay(Some(best)).is_some() => {
            restore.insert("overlay".into(), json!(format!("{:032x}", previous.to_u128())));
        }
        _ => {
            if let Some(previous) = powercfg(&["/getactivescheme"]).as_deref().and_then(find_guid) {
                if previous != HIGH_PERFORMANCE_SCHEME && powercfg(&["/setactive", HIGH_PERFORMANCE_SCHEME]).is_some() {
                    restore.insert("scheme".into(), json!(previous));
                }
            }
        }
    }
    if !restore.is_empty() {
        crate::settings::save(json!({ "perfRestore": restore }));
    }
}

/// Mode d'alimentation d'avant le jeu remis.
#[cfg(windows)]
fn performance_off() {
    let restore = crate::settings::load()["perfRestore"].clone();
    if restore.is_null() {
        return;
    }
    if let Some(guid) = restore["overlay"].as_str().and_then(|s| u128::from_str_radix(s, 16).ok()) {
        imp::power_overlay(Some(windows::core::GUID::from_u128(guid)));
    }
    if let Some(scheme) = restore["scheme"].as_str() {
        powercfg(&["/setactive", scheme]);
    }
    crate::settings::save(json!({ "perfRestore": null }));
}

// ---------------------------------------------------------------------------
// Bouton Xbox : la Game Bar de Windows s'ouvre aussi à l'appui (HKCU, réglage de Windows) ; en mode
// console, il peut être laissé à RomCloud (menu rapide, menu du jeu).
// ---------------------------------------------------------------------------

#[cfg(windows)]
const GAME_BAR: &str = r"Software\Microsoft\GameBar";

/// Vrai si le bouton Xbox ouvre la Game Bar de Windows.
pub fn guide_opens_game_bar() -> bool {
    #[cfg(windows)]
    return imp::read_hkcu_dword(GAME_BAR, "UseNexusForGameBarEnabled").unwrap_or(1) != 0;
    #[cfg(not(windows))]
    false
}

pub fn set_guide_opens_game_bar(on: bool) -> Result<Value> {
    #[cfg(windows)]
    if !imp::write_hkcu_dword(GAME_BAR, "UseNexusForGameBarEnabled", u32::from(on)) {
        return Err(AppError::msg("registre : écriture refusée"));
    }
    #[cfg(not(windows))]
    let _ = on;
    Ok(json!(guide_opens_game_bar()))
}
