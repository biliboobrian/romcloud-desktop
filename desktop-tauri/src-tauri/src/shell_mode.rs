// Mode console : RomCloud remplace le bureau Windows (l'explorateur) pour le compte de l'utilisateur.
// Activé par la valeur « Shell » de HKCU\Software\Microsoft\Windows NT\CurrentVersion\Winlogon,
// lue par Windows à l'ouverture de la session : pour ce compte seulement, sans droits
// d'administrateur, et réversible (valeur supprimée : l'explorateur revient à la session suivante ;
// le désinstalleur la supprime aussi). La session ouverte sur RomCloud n'a ni barre des tâches ni
// bureau : RomCloud y est en plein écran, avec l'heure, la batterie et un menu d'alimentation
// (veille, redémarrage, arrêt, bureau Windows).
use crate::error::{AppError, Result};
use serde_json::{json, Value};
use std::sync::atomic::{AtomicBool, Ordering};
use std::time::{Duration, Instant};

/// Argument de la ligne de commande écrite dans le registre : RomCloud lancé comme bureau.
pub const ARG: &str = "--shell";

const WINLOGON: &str = r"Software\Microsoft\Windows NT\CurrentVersion\Winlogon";
const VALUE: &str = "Shell";

/// Bureau Windows ouvert depuis RomCloud pendant cette session (« Ouvrir le bureau Windows ») :
/// plus de mode console jusqu'au prochain démarrage.
static DESKTOP_OPENED: AtomicBool = AtomicBool::new(false);

#[cfg(windows)]
mod win {
    use std::ffi::c_void;

    pub type Hkey = *mut c_void;
    pub const HKEY_CURRENT_USER: Hkey = 0x8000_0001_usize as Hkey;
    pub const RRF_RT_REG_SZ: u32 = 0x2;
    pub const REG_SZ: u32 = 1;
    pub const TOKEN_ADJUST_PRIVILEGES: u32 = 0x20;
    pub const TOKEN_QUERY: u32 = 0x8;
    pub const SE_PRIVILEGE_ENABLED: u32 = 0x2;

    #[repr(C)]
    #[derive(Default)]
    pub struct SystemPowerStatus {
        pub ac_line_status: u8,
        pub battery_flag: u8,
        pub battery_life_percent: u8,
        pub system_status_flag: u8,
        pub battery_life_time: u32,
        pub battery_full_life_time: u32,
    }

    #[repr(C)]
    #[derive(Default, Clone, Copy)]
    pub struct Luid {
        pub low: u32,
        pub high: i32,
    }

    #[repr(C)]
    pub struct TokenPrivileges {
        pub count: u32,
        pub luid: Luid,
        pub attributes: u32,
    }

    #[link(name = "advapi32")]
    extern "system" {
        pub fn RegGetValueW(key: Hkey, sub_key: *const u16, value: *const u16, flags: u32, kind: *mut u32, data: *mut c_void, size: *mut u32) -> i32;
        pub fn RegSetKeyValueW(key: Hkey, sub_key: *const u16, value: *const u16, kind: u32, data: *const c_void, size: u32) -> i32;
        pub fn RegDeleteKeyValueW(key: Hkey, sub_key: *const u16, value: *const u16) -> i32;
        pub fn OpenProcessToken(process: *mut c_void, access: u32, token: *mut *mut c_void) -> i32;
        pub fn LookupPrivilegeValueW(system: *const u16, name: *const u16, luid: *mut Luid) -> i32;
        pub fn AdjustTokenPrivileges(token: *mut c_void, disable_all: i32, new: *const TokenPrivileges, len: u32, previous: *mut c_void, ret_len: *mut u32) -> i32;
    }

    #[link(name = "kernel32")]
    extern "system" {
        pub fn GetSystemPowerStatus(status: *mut SystemPowerStatus) -> i32;
        pub fn GetCurrentProcess() -> *mut c_void;
        pub fn CloseHandle(handle: *mut c_void) -> i32;
    }

    #[link(name = "user32")]
    extern "system" {
        pub fn FindWindowW(class: *const u16, title: *const u16) -> *mut c_void;
    }

    #[link(name = "powrprof")]
    extern "system" {
        pub fn SetSuspendState(hibernate: u8, force: u8, wakeup_events_disabled: u8) -> u8;
    }

    pub fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }
}

/// Ligne de commande écrite dans le registre : cet exécutable, entre guillemets, suivi de --shell.
fn command_line() -> Result<String> {
    let exe = std::env::current_exe()?;
    Ok(format!("\"{}\" {ARG}", exe.to_string_lossy()))
}

/// Ligne de commande [value] lançant RomCloud comme bureau (cet exécutable ou un autre RomCloud).
pub fn is_ours(value: &str) -> bool {
    let lower = value.to_lowercase();
    lower.contains("romcloud") && lower.trim_end().ends_with(ARG)
}

/// Valeur « Shell » du compte (None : absente, bureau Windows habituel).
#[cfg(windows)]
fn read_value() -> Option<String> {
    use win::*;
    let (key, value) = (wide(WINLOGON), wide(VALUE));
    let mut size: u32 = 0;
    unsafe {
        if RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), std::ptr::null_mut(), &mut size) != 0 || size == 0 {
            return None;
        }
        let mut buf = vec![0u16; (size as usize).div_ceil(2)];
        if RegGetValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), RRF_RT_REG_SZ, std::ptr::null_mut(), buf.as_mut_ptr().cast(), &mut size) != 0 {
            return None;
        }
        let len = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        Some(String::from_utf16_lossy(&buf[..len]))
    }
}

#[cfg(windows)]
fn write_value(text: &str) -> Result<()> {
    use win::*;
    let (key, value, data) = (wide(WINLOGON), wide(VALUE), wide(text));
    let status = unsafe { RegSetKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr(), REG_SZ, data.as_ptr().cast(), (data.len() * 2) as u32) };
    if status == 0 { Ok(()) } else { Err(AppError::msg(format!("registre : erreur {status}"))) }
}

#[cfg(windows)]
fn delete_value() -> Result<()> {
    use win::*;
    let (key, value) = (wide(WINLOGON), wide(VALUE));
    let status = unsafe { RegDeleteKeyValueW(HKEY_CURRENT_USER, key.as_ptr(), value.as_ptr()) };
    // 2 : valeur déjà absente.
    if status == 0 || status == 2 { Ok(()) } else { Err(AppError::msg(format!("registre : erreur {status}"))) }
}

#[cfg(not(windows))]
fn read_value() -> Option<String> {
    None
}
#[cfg(not(windows))]
fn write_value(_: &str) -> Result<()> {
    Err(AppError::msg("Windows seulement"))
}
#[cfg(not(windows))]
fn delete_value() -> Result<()> {
    Ok(())
}

/// Barre des tâches de l'explorateur présente (bureau Windows ouvert dans la session).
fn taskbar_present() -> bool {
    #[cfg(windows)]
    {
        let class = win::wide("Shell_TrayWnd");
        !unsafe { win::FindWindowW(class.as_ptr(), std::ptr::null()) }.is_null()
    }
    #[cfg(not(windows))]
    false
}

/// Mode console choisi pour ce compte (valeur du registre écrite par RomCloud).
pub fn enabled() -> bool {
    read_value().is_some_and(|v| is_ours(&v))
}

/// RomCloud est le bureau de cette session : lancé avec --shell (ouverture de la session), ou mode
/// choisi et pas de barre des tâches (relancé après une mise à jour) ; plus depuis que le bureau
/// Windows a été ouvert.
pub fn active() -> bool {
    if DESKTOP_OPENED.load(Ordering::SeqCst) {
        return false;
    }
    std::env::args().any(|a| a == ARG) || (enabled() && !taskbar_present())
}

/// État pour l'interface : { available, enabled, active, other } (other : autre programme déjà
/// choisi comme bureau de ce compte, laissé tel quel).
pub fn state() -> Value {
    let current = read_value();
    json!({
        "available": cfg!(windows),
        "enabled": current.as_deref().is_some_and(is_ours),
        "active": active(),
        "other": current.filter(|v| !is_ours(v) && !v.trim().is_empty()),
    })
}

/// Active (ou retire) RomCloud comme bureau de ce compte, à partir de la prochaine session.
pub fn set_enabled(on: bool) -> Result<Value> {
    let current = read_value();
    if on {
        if let Some(other) = current.as_deref().filter(|v| !is_ours(v) && !v.trim().is_empty()) {
            return Err(AppError::new("shell.errors.other", json!({ "program": other })));
        }
        write_value(&command_line()?)?;
    } else if current.as_deref().is_some_and(is_ours) {
        delete_value()?;
    }
    Ok(state())
}

/// Batterie et alimentation : { battery: pourcentage ou null (pas de batterie), charging }.
pub fn status() -> Value {
    #[cfg(windows)]
    {
        let mut s = win::SystemPowerStatus::default();
        if unsafe { win::GetSystemPowerStatus(&mut s) } != 0 {
            // 128 : pas de batterie ; 255 : état inconnu.
            let none = s.battery_flag & 128 != 0 || s.battery_flag == 255 || s.battery_life_percent > 100;
            return json!({
                "battery": if none { Value::Null } else { json!(s.battery_life_percent) },
                "charging": s.ac_line_status == 1,
            });
        }
    }
    json!({ "battery": null, "charging": false })
}

/// Ouvre le bureau Windows (explorateur) dans la session. L'explorateur ne devient le bureau (barre
/// des tâches) que si la valeur « Shell » du compte le désigne : elle est retirée le temps qu'il
/// démarre, puis remise si [keep] (le mode console reste choisi pour les sessions suivantes).
fn open_desktop(keep: bool) -> Result<()> {
    let was_ours = read_value().is_some_and(|v| is_ours(&v));
    if was_ours {
        delete_value()?;
    }
    let windows = std::env::var("WINDIR").unwrap_or_else(|_| r"C:\Windows".into());
    let spawned = std::process::Command::new(format!(r"{windows}\explorer.exe")).spawn();
    DESKTOP_OPENED.store(true, Ordering::SeqCst);
    std::thread::spawn(move || {
        let start = Instant::now();
        while !taskbar_present() && start.elapsed() < Duration::from_secs(20) {
            std::thread::sleep(Duration::from_millis(250));
        }
        // Laisse l'explorateur finir de lire la valeur avant de la remettre.
        std::thread::sleep(Duration::from_secs(2));
        if keep && was_ours {
            if let Ok(line) = command_line() {
                let _ = write_value(&line);
            }
        }
        // Fenêtre de RomCloud ramenée à une fenêtre ordinaire, sous la barre des tâches.
        if let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) {
            let _ = window.set_fullscreen(false);
            apply_zoom(&window, false);
        }
        crate::events::emit("shellMode:update", state());
    });
    spawned.map(|_| ()).map_err(AppError::from)
}

/// Interface agrandie en mode console, lisible de loin sur un téléviseur : hauteur de l'écran (en
/// pixels logiques) rapportée à 820, jamais en dessous de 1 (1080p à 100 % : ×1,32).
pub fn apply_zoom(window: &tauri::WebviewWindow, console: bool) {
    let factor = if console {
        window
            .current_monitor()
            .ok()
            .flatten()
            .map(|m| m.size().height as f64 / m.scale_factor() / 820.0)
            .unwrap_or(1.0)
            .clamp(1.0, 3.0)
            // Taille choisie dans les paramètres (Normale, Grande, Très grande).
            * crate::settings::load()["uiScale"].as_f64().unwrap_or(1.0).clamp(0.8, 1.6)
    } else {
        1.0
    };
    let _ = window.set_zoom(factor);
}

/// Zoom de la fenêtre principale recalculé (taille de l'interface changée).
pub fn reapply_zoom() {
    if let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) {
        apply_zoom(&window, active());
    }
}

/// Droit d'éteindre le PC activé pour ce processus (exigé par la mise en veille).
#[cfg(windows)]
fn enable_shutdown_privilege() {
    use win::*;
    unsafe {
        let mut token = std::ptr::null_mut();
        if OpenProcessToken(GetCurrentProcess(), TOKEN_ADJUST_PRIVILEGES | TOKEN_QUERY, &mut token) == 0 {
            return;
        }
        let name = wide("SeShutdownPrivilege");
        let mut luid = Luid::default();
        if LookupPrivilegeValueW(std::ptr::null(), name.as_ptr(), &mut luid) != 0 {
            let privileges = TokenPrivileges { count: 1, luid, attributes: SE_PRIVILEGE_ENABLED };
            AdjustTokenPrivileges(token, 0, &privileges, 0, std::ptr::null_mut(), std::ptr::null_mut());
        }
        CloseHandle(token);
    }
}

/// shutdown.exe avec [args], sans fenêtre.
fn shutdown(args: &[&str]) -> Result<()> {
    let mut command = std::process::Command::new("shutdown.exe");
    command.args(args);
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        command.creation_flags(0x0800_0000); // CREATE_NO_WINDOW
    }
    command.spawn()?;
    Ok(())
}

/// Menu d'alimentation : « sleep », « restart », « shutdown », « logoff », « desktop » (bureau
/// Windows pour cette session, mode console gardé), « leave » (mode console retiré et bureau ouvert).
pub fn power(action: &str) -> Result<()> {
    match action {
        "sleep" => {
            #[cfg(windows)]
            unsafe {
                enable_shutdown_privilege();
                if win::SetSuspendState(0, 0, 0) == 0 {
                    return Err(AppError::msg("mise en veille refusée par Windows"));
                }
            }
            Ok(())
        }
        "restart" => shutdown(&["/r", "/t", "0"]),
        "shutdown" => shutdown(&["/s", "/hybrid", "/t", "0"]),
        "logoff" => shutdown(&["/l"]),
        "desktop" => open_desktop(true),
        "leave" => {
            delete_value()?;
            open_desktop(false)
        }
        other => Err(AppError::msg(format!("action inconnue : {other}"))),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn ligne_de_romcloud() {
        assert!(is_ours(r#""C:\Users\a\AppData\Local\RomCloud\romcloud.exe" --shell"#));
        assert!(is_ours(r#""D:\RomCloud\RomCloud.exe" --shell "#));
        assert!(!is_ours("explorer.exe"));
        assert!(!is_ours(r#""C:\Playnite\Playnite.FullscreenApp.exe" --shell"#));
        assert!(!is_ours(r#""C:\RomCloud\romcloud.exe""#));
    }
}
