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

    /// Boucle de surveillance (fil à part, toutes les 50 ms).
    pub fn watch() {
        let Some(get_state) = load_xinput() else { return };
        let mut connected = [false; 4];
        let mut warned: [Option<&str>; 4] = [None; 4];
        let mut held_since: Option<std::time::Instant> = None;
        let mut fired = false;
        let mut known_windows: Option<Vec<isize>> = None;
        let mut tick: u64 = 0;
        loop {
            let mut buttons = 0u16;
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
                }
            }
            // Guide tenu 1 s, ou Back + Start tenus 2 s.
            let guide = buttons & GUIDE != 0;
            let combo = buttons & (BACK | START) == BACK | START;
            if guide || combo {
                let since = *held_since.get_or_insert_with(std::time::Instant::now);
                let needed = if guide { 1000 } else { 2000 };
                if !fired && since.elapsed().as_millis() >= needed {
                    fired = true;
                    if !foreground_is_ours() && (crate::shell_mode::active() || crate::launcher::games_running() > 0) {
                        super::open_game_menu();
                    }
                }
            } else {
                held_since = None;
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
            tick += 1;
            std::thread::sleep(std::time::Duration::from_millis(50));
        }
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

/// Surveillance des manettes et des fenêtres, démarrée une fois avec l'application.
pub fn start() {
    std::thread::spawn(imp::watch);
}

/// Menu du jeu : la fenêtre au premier plan (le jeu) est retenue, RomCloud revient par-dessus et
/// l'interface affiche « Revenir au jeu » / « Quitter le jeu ».
pub fn open_game_menu() {
    let Some((id, title, pid)) = imp::foreground() else { return };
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
