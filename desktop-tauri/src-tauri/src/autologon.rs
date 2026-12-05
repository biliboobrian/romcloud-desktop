// Ouverture de session automatique (paramètres du mode console) : Windows ouvre la session de ce
// compte au démarrage, sans écran de connexion, et RomCloud apparaît directement.
//
// Réglage de Windows prévu pour cela (celui d'Autologon de Sysinternals) : AutoAdminLogon et le nom
// du compte dans HKLM\...\Winlogon, le mot de passe dans le secret LSA « DefaultPassword » (chiffré
// par Windows, jamais en clair dans le registre). Il faut les droits d'administrateur : RomCloud se
// relance lui-même en administrateur (--autologon-helper, demande de Windows affichée) pour ces seules
// écritures. Le mot de passe, vérifié d'abord par Windows (LogonUser), passe par un canal nommé,
// jamais par la ligne de commande. La connexion demandée à la sortie de veille est aussi retirée.
use crate::error::{AppError, Result};
use serde_json::{json, Value};

/// Argument de la relance en administrateur.
pub const HELPER: &str = "--autologon-helper";

#[cfg(windows)]
const WINLOGON: &str = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\Winlogon";

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::{PCWSTR, PWSTR};
    use windows::Win32::Foundation::{CloseHandle, HANDLE};
    use windows::Win32::Security::Authentication::Identity::{LsaClose, LsaNtStatusToWinError, LsaOpenPolicy, LsaStorePrivateData, LSA_HANDLE, LSA_OBJECT_ATTRIBUTES, LSA_UNICODE_STRING};
    use windows::Win32::Security::{LogonUserW, LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT};
    use windows::Win32::Storage::FileSystem::{CreateFileW, ReadFile, WriteFile, FILE_ATTRIBUTE_NORMAL, FILE_FLAGS_AND_ATTRIBUTES, FILE_SHARE_NONE, OPEN_EXISTING};
    use windows::Win32::System::Pipes::{ConnectNamedPipe, CreateNamedPipeW, NAMED_PIPE_MODE};
    use windows::Win32::System::Registry::{RegDeleteKeyValueW, RegGetValueW, RegSetKeyValueW, HKEY_LOCAL_MACHINE, REG_DWORD, REG_SZ, RRF_RT_REG_DWORD, RRF_RT_REG_SZ};
    use windows::Win32::System::Threading::{GetExitCodeProcess, WaitForSingleObject};
    use windows::Win32::System::WindowsProgramming::{GetComputerNameW, GetUserNameW};
    use windows::Win32::UI::Shell::{ShellExecuteExW, SEE_MASK_NOCLOSEPROCESS, SHELLEXECUTEINFOW};

    pub fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    pub fn user() -> String {
        let mut buf = [0u16; 257];
        let mut len = buf.len() as u32;
        if unsafe { GetUserNameW(Some(PWSTR(buf.as_mut_ptr())), &mut len) }.is_err() {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len.saturating_sub(1) as usize])
    }

    pub fn computer() -> String {
        let mut buf = [0u16; 64];
        let mut len = buf.len() as u32;
        if unsafe { GetComputerNameW(Some(PWSTR(buf.as_mut_ptr())), &mut len) }.is_err() {
            return String::new();
        }
        String::from_utf16_lossy(&buf[..len as usize])
    }

    pub fn read_sz(name: &str) -> Option<String> {
        let (key, value) = (wide(WINLOGON), wide(name));
        let mut size = 0u32;
        unsafe {
            if RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(key.as_ptr()), PCWSTR(value.as_ptr()), RRF_RT_REG_SZ, None, None, Some(&mut size)).0 != 0 {
                return None;
            }
            let mut buf = vec![0u16; (size as usize).div_ceil(2).max(1)];
            if RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(key.as_ptr()), PCWSTR(value.as_ptr()), RRF_RT_REG_SZ, None, Some(buf.as_mut_ptr().cast()), Some(&mut size)).0 != 0 {
                return None;
            }
            let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
            Some(String::from_utf16_lossy(&buf[..n]))
        }
    }

    fn set_sz(key: &str, name: &str, text: &str) -> u32 {
        let (k, v, d) = (wide(key), wide(name), wide(text));
        unsafe { RegSetKeyValueW(HKEY_LOCAL_MACHINE, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), REG_SZ.0, Some(d.as_ptr().cast()), (d.len() * 2) as u32).0 }
    }

    fn delete(key: &str, name: &str) {
        let (k, v) = (wide(key), wide(name));
        unsafe {
            let _ = RegDeleteKeyValueW(HKEY_LOCAL_MACHINE, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()));
        }
    }

    /// Windows Hello exigé pour les comptes Microsoft (« DevicePasswordLessBuildVersion » = 2) : il
    /// empêche l'ouverture automatique ; remis à 0 s'il y est.
    fn allow_password_logon() {
        let key = r"SOFTWARE\Microsoft\Windows NT\CurrentVersion\PasswordLess\Device";
        let (k, v) = (wide(key), wide("DevicePasswordLessBuildVersion"));
        let mut value = 0u32;
        let mut size = 4u32;
        unsafe {
            if RegGetValueW(HKEY_LOCAL_MACHINE, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), RRF_RT_REG_DWORD, None, Some((&mut value as *mut u32).cast()), Some(&mut size)).0 == 0 && value != 0 {
                let zero = 0u32;
                let _ = RegSetKeyValueW(HKEY_LOCAL_MACHINE, PCWSTR(k.as_ptr()), PCWSTR(v.as_ptr()), REG_DWORD.0, Some((&zero as *const u32).cast()), 4);
            }
        }
    }

    /// Secret LSA « DefaultPassword » : [password] enregistré, ou effacé (None).
    fn store_secret(password: Option<&str>) -> u32 {
        unsafe {
            let attrs = LSA_OBJECT_ATTRIBUTES { Length: std::mem::size_of::<LSA_OBJECT_ATTRIBUTES>() as u32, ..Default::default() };
            let mut policy = LSA_HANDLE::default();
            // POLICY_CREATE_SECRET | POLICY_GET_PRIVATE_INFORMATION…
            let status = LsaOpenPolicy(None, &attrs, 0x000F_0FFF, &mut policy);
            if status.0 != 0 {
                return LsaNtStatusToWinError(status);
            }
            let mut name = wide("DefaultPassword");
            let key = LSA_UNICODE_STRING { Length: ((name.len() - 1) * 2) as u16, MaximumLength: (name.len() * 2) as u16, Buffer: PWSTR(name.as_mut_ptr()) };
            let mut data_buf = password.map(wide);
            let data = data_buf.as_mut().map(|d| LSA_UNICODE_STRING { Length: ((d.len() - 1) * 2) as u16, MaximumLength: (d.len() * 2) as u16, Buffer: PWSTR(d.as_mut_ptr()) });
            let status = LsaStorePrivateData(policy, &key, data.as_ref().map(|d| d as *const _));
            let _ = LsaClose(policy);
            // Mot de passe effacé de la mémoire.
            if let Some(d) = data_buf.as_mut() {
                d.iter_mut().for_each(|c| *c = 0);
            }
            // 0xC0000034 : secret déjà absent.
            if status.0 == 0 || (password.is_none() && status.0 as u32 == 0xC000_0034) { 0 } else { LsaNtStatusToWinError(status) }
        }
    }

    /// Connexion demandée à la sortie de veille (secteur et batterie) : [on].
    fn console_lock(on: bool) {
        use std::os::windows::process::CommandExt;
        let value = if on { "1" } else { "0" };
        for kind in ["/SETACVALUEINDEX", "/SETDCVALUEINDEX"] {
            let _ = std::process::Command::new("powercfg.exe").args([kind, "SCHEME_CURRENT", "SUB_NONE", "CONSOLELOCK", value]).creation_flags(0x0800_0000).status();
        }
        let _ = std::process::Command::new("powercfg.exe").args(["/SETACTIVE", "SCHEME_CURRENT"]).creation_flags(0x0800_0000).status();
    }

    /// Mot de passe [password] du compte [user] vérifié par Windows (sans ouvrir de session).
    pub fn check_password(user: &str, password: &str) -> std::result::Result<(), u32> {
        let (u, d, p) = (wide(user), wide("."), wide(password));
        let mut token = HANDLE::default();
        match unsafe { LogonUserW(PCWSTR(u.as_ptr()), PCWSTR(d.as_ptr()), PCWSTR(p.as_ptr()), LOGON32_LOGON_INTERACTIVE, LOGON32_PROVIDER_DEFAULT, &mut token) } {
            Ok(()) => {
                unsafe {
                    let _ = CloseHandle(token);
                }
                Ok(())
            }
            Err(e) => Err((e.code().0 as u32) & 0xFFFF),
        }
    }

    /// RomCloud relancé en administrateur avec [params] ; [password] envoyé par le canal [pipe].
    /// Code de sortie de la relance (1223 : demande refusée).
    pub fn run_helper(params: &str, pipe: Option<(&str, &str)>) -> std::result::Result<u32, u32> {
        let exe = std::env::current_exe().map_err(|_| 2u32)?;
        let (verb, file, args) = (wide("runas"), wide(&exe.to_string_lossy()), wide(params));
        // Canal créé avant la relance (elle s'y connecte en premier).
        let server = match pipe {
            Some((name, _)) => {
                let n = wide(name);
                let h = unsafe { CreateNamedPipeW(PCWSTR(n.as_ptr()), FILE_FLAGS_AND_ATTRIBUTES(0x2), NAMED_PIPE_MODE(0), 1, 4096, 4096, 0, None) };
                if h.is_invalid() {
                    return Err(5);
                }
                Some(h)
            }
            None => None,
        };
        let mut info = SHELLEXECUTEINFOW {
            cbSize: std::mem::size_of::<SHELLEXECUTEINFOW>() as u32,
            fMask: SEE_MASK_NOCLOSEPROCESS,
            lpVerb: PCWSTR(verb.as_ptr()),
            lpFile: PCWSTR(file.as_ptr()),
            lpParameters: PCWSTR(args.as_ptr()),
            nShow: 0,
            ..Default::default()
        };
        let launched = unsafe { ShellExecuteExW(&mut info) };
        if let Err(e) = launched {
            if let Some(h) = server {
                unsafe {
                    let _ = CloseHandle(h);
                }
            }
            return Err((e.code().0 as u32) & 0xFFFF);
        }
        if let (Some(h), Some((name, password))) = (server, pipe) {
            // Relance fermée sans s'être connectée : le canal est débloqué en s'y connectant soi-même.
            let process = info.hProcess.0 as isize;
            let pipe_name = name.to_string();
            let done = std::sync::Arc::new(std::sync::atomic::AtomicBool::new(false));
            let flag = done.clone();
            std::thread::spawn(move || {
                unsafe { WaitForSingleObject(HANDLE(process as *mut _), 120_000) };
                if !flag.load(std::sync::atomic::Ordering::SeqCst) {
                    let n = wide(&pipe_name);
                    if let Ok(client) = unsafe { CreateFileW(PCWSTR(n.as_ptr()), 0x8000_0000, FILE_SHARE_NONE, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None) } {
                        unsafe {
                            let _ = CloseHandle(client);
                        }
                    }
                }
            });
            unsafe {
                let _ = ConnectNamedPipe(h, None);
                done.store(true, std::sync::atomic::Ordering::SeqCst);
                let mut bytes: Vec<u8> = password.encode_utf16().flat_map(|c| c.to_le_bytes()).collect();
                let _ = WriteFile(h, Some(&bytes), None, None);
                bytes.iter_mut().for_each(|b| *b = 0);
                let _ = CloseHandle(h);
            }
        }
        let mut code = 1u32;
        unsafe {
            WaitForSingleObject(info.hProcess, 120_000);
            let _ = GetExitCodeProcess(info.hProcess, &mut code);
            let _ = CloseHandle(info.hProcess);
        }
        Ok(code)
    }

    /// Relance en administrateur : « on <canal> <compte> <domaine> » ou « off ». Code de sortie.
    pub fn helper(args: &[String]) -> i32 {
        match args.first().map(String::as_str) {
            Some("on") if args.len() >= 4 => {
                let (pipe, user, domain) = (&args[1], &args[2], &args[3]);
                let n = wide(pipe);
                let Ok(h) = (unsafe { CreateFileW(PCWSTR(n.as_ptr()), 0x8000_0000, FILE_SHARE_NONE, None, OPEN_EXISTING, FILE_ATTRIBUTE_NORMAL, None) }) else { return 3 };
                let mut bytes = Vec::new();
                let mut chunk = [0u8; 512];
                loop {
                    let mut read = 0u32;
                    if unsafe { ReadFile(h, Some(&mut chunk), Some(&mut read), None) }.is_err() || read == 0 {
                        break;
                    }
                    bytes.extend_from_slice(&chunk[..read as usize]);
                }
                unsafe {
                    let _ = CloseHandle(h);
                }
                let units: Vec<u16> = bytes.chunks_exact(2).map(|c| u16::from_le_bytes([c[0], c[1]])).collect();
                let mut password = String::from_utf16_lossy(&units);
                bytes.iter_mut().for_each(|b| *b = 0);
                if password.is_empty() {
                    return 4;
                }
                let status = store_secret(Some(&password));
                // SAFETY : remplacement octet par octet par des zéros (UTF-8 valide).
                unsafe { password.as_bytes_mut().iter_mut().for_each(|b| *b = 0) };
                if status != 0 {
                    return status as i32;
                }
                delete(WINLOGON, "DefaultPassword");
                delete(WINLOGON, "AutoLogonCount");
                for (name, value) in [("DefaultUserName", user.as_str()), ("DefaultDomainName", domain.as_str()), ("AutoAdminLogon", "1")] {
                    let status = set_sz(WINLOGON, name, value);
                    if status != 0 {
                        return status as i32;
                    }
                }
                allow_password_logon();
                console_lock(false);
                0
            }
            Some("off") => {
                let status = set_sz(WINLOGON, "AutoAdminLogon", "0");
                store_secret(None);
                delete(WINLOGON, "DefaultPassword");
                console_lock(true);
                status as i32
            }
            _ => 87,
        }
    }
}

/// Relance en administrateur (--autologon-helper …) : exécutée à la place de l'application.
pub fn helper_main(args: &[String]) -> Option<i32> {
    let at = args.iter().position(|a| a == HELPER)?;
    #[cfg(windows)]
    return Some(imp::helper(&args[at + 1..]));
    #[cfg(not(windows))]
    {
        let _ = at;
        Some(1)
    }
}

/// { available, enabled, user, other } : other = autre compte ouvert automatiquement.
pub fn state() -> Value {
    #[cfg(windows)]
    {
        let user = imp::user();
        let on = imp::read_sz("AutoAdminLogon").is_some_and(|v| v.trim() == "1");
        let who = imp::read_sz("DefaultUserName").unwrap_or_default();
        let mine = who.eq_ignore_ascii_case(&user);
        return json!({ "available": true, "enabled": on && mine, "user": user, "other": if on && !mine && !who.is_empty() { Value::String(who) } else { Value::Null } });
    }
    #[cfg(not(windows))]
    json!({ "available": false, "enabled": false, "user": "", "other": null })
}

#[cfg(windows)]
fn helper_error(code: u32) -> AppError {
    match code {
        1223 => AppError::new("autologon.errors.cancelled", json!({})),
        _ => AppError::new("autologon.errors.failed", json!({ "code": code })),
    }
}

/// Active l'ouverture automatique de ce compte avec son mot de passe [password].
pub async fn enable(password: String) -> Result<Value> {
    #[cfg(windows)]
    {
        return tokio::task::spawn_blocking(move || {
            let user = imp::user();
            // 1326 : mot de passe faux ; 1327 : compte sans mot de passe ou restreint.
            if let Err(code) = imp::check_password(&user, &password) {
                return Err(match code {
                    1326 => AppError::new("autologon.errors.password", json!({})),
                    1327 if password.is_empty() => AppError::new("autologon.errors.password", json!({})),
                    _ => AppError::new("autologon.errors.failed", json!({ "code": code })),
                });
            }
            let pipe = format!(r"\\.\pipe\romcloud-autologon-{}-{}", std::process::id(), rand::random::<u32>());
            let params = format!("{HELPER} on {pipe} \"{user}\" \"{}\"", imp::computer());
            match imp::run_helper(&params, Some((&pipe, &password))) {
                Ok(0) => Ok(state()),
                Ok(code) | Err(code) => Err(helper_error(code)),
            }
        })
        .await
        .map_err(|e| AppError::msg(e.to_string()))?;
    }
    #[cfg(not(windows))]
    {
        let _ = password;
        Err(AppError::msg("Windows seulement"))
    }
}

/// Retire l'ouverture automatique (écran de connexion de nouveau au démarrage).
pub async fn disable() -> Result<Value> {
    #[cfg(windows)]
    {
        return tokio::task::spawn_blocking(|| match imp::run_helper(&format!("{HELPER} off"), None) {
            Ok(0) => Ok(state()),
            Ok(code) | Err(code) => Err(helper_error(code)),
        })
        .await
        .map_err(|e| AppError::msg(e.to_string()))?;
    }
    #[cfg(not(windows))]
    Ok(state())
}
