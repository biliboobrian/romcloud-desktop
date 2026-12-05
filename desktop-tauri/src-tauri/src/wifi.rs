// Wi-Fi du PC (paramètres du mode console) : réseaux visibles, connexion (profil enregistré, ou créé
// avec le mot de passe), déconnexion, oubli d'un réseau. API WLAN de Windows, sans droits
// d'administrateur. Depuis Windows 11 24H2, la liste des réseaux demande la localisation autorisée
// pour les applications de bureau ; sinon elle revient vide (« locationHint » dans l'état).
use crate::error::{AppError, Result};
use serde_json::{json, Value};

#[cfg(windows)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use windows::core::{GUID, PCWSTR};
    use windows::Win32::Foundation::HANDLE;
    use windows::Win32::NetworkManagement::WiFi::*;

    /// Session WLAN (fermée à la fin) et première carte Wi-Fi.
    struct Wlan {
        handle: HANDLE,
        iface: GUID,
    }

    impl Drop for Wlan {
        fn drop(&mut self) {
            unsafe { WlanCloseHandle(self.handle, None) };
        }
    }

    fn check(code: u32, what: &str) -> Result<()> {
        if code == 0 {
            Ok(())
        } else {
            let msg = windows::core::Error::from_hresult(windows::core::HRESULT::from_win32(code)).message();
            Err(AppError::msg(format!("Wi-Fi ({what}) : {msg}")))
        }
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// None : pas de carte Wi-Fi.
    fn open() -> Result<Option<Wlan>> {
        let mut version = 0u32;
        let mut handle = HANDLE::default();
        let code = unsafe { WlanOpenHandle(2, None, &mut version, &mut handle) };
        // Service WLAN arrêté ou absent (PC sans Wi-Fi).
        if code != 0 {
            return Ok(None);
        }
        let mut list: *mut WLAN_INTERFACE_INFO_LIST = std::ptr::null_mut();
        let code = unsafe { WlanEnumInterfaces(handle, None, &mut list) };
        if code != 0 || list.is_null() {
            unsafe { WlanCloseHandle(handle, None) };
            return Ok(None);
        }
        let iface = unsafe {
            let count = (*list).dwNumberOfItems as usize;
            let items = std::slice::from_raw_parts((*list).InterfaceInfo.as_ptr(), count);
            let found = items.first().map(|i| i.InterfaceGuid);
            WlanFreeMemory(list as *const c_void);
            found
        };
        match iface {
            Some(iface) => Ok(Some(Wlan { handle, iface })),
            None => {
                unsafe { WlanCloseHandle(handle, None) };
                Ok(None)
            }
        }
    }

    fn ssid_of(n: &WLAN_AVAILABLE_NETWORK) -> String {
        let len = (n.dot11Ssid.uSSIDLength as usize).min(32);
        String::from_utf8_lossy(&n.dot11Ssid.ucSSID[..len]).into_owned()
    }

    fn profile_of(n: &WLAN_AVAILABLE_NETWORK) -> String {
        let end = n.strProfileName.iter().position(|&c| c == 0).unwrap_or(n.strProfileName.len());
        String::from_utf16_lossy(&n.strProfileName[..end])
    }

    /// Type de sécurité pris en charge par la connexion avec mot de passe : (authentification,
    /// chiffrement) du profil XML ; None : réseau d'entreprise (identifiant), non pris en charge.
    fn security(n: &WLAN_AVAILABLE_NETWORK) -> Option<(&'static str, &'static str)> {
        let auth = n.dot11DefaultAuthAlgorithm;
        if auth == DOT11_AUTH_ALGO_80211_OPEN && !n.bSecurityEnabled.as_bool() {
            Some(("open", "none"))
        } else if auth == DOT11_AUTH_ALGO_RSNA_PSK {
            Some(("WPA2PSK", "AES"))
        } else if auth == DOT11_AUTH_ALGO_WPA3_SAE {
            Some(("WPA3SAE", "AES"))
        } else if auth == DOT11_AUTH_ALGO_WPA_PSK {
            Some(("WPAPSK", if n.dot11DefaultCipherAlgorithm == DOT11_CIPHER_ALGO_CCMP { "AES" } else { "TKIP" }))
        } else {
            None
        }
    }

    /// Réseaux visibles (le meilleur signal par nom), connecté et enregistrés en tête.
    fn networks(w: &Wlan) -> Result<Vec<Value>> {
        let mut list: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
        check(unsafe { WlanGetAvailableNetworkList(w.handle, &w.iface, 0, None, &mut list) }, "liste")?;
        let mut out: Vec<Value> = Vec::new();
        unsafe {
            let count = (*list).dwNumberOfItems as usize;
            let items = std::slice::from_raw_parts((*list).Network.as_ptr(), count);
            for n in items {
                let ssid = ssid_of(n);
                if ssid.is_empty() {
                    continue; // réseau masqué
                }
                let connected = n.dwFlags & WLAN_AVAILABLE_NETWORK_CONNECTED != 0;
                let saved = n.dwFlags & WLAN_AVAILABLE_NETWORK_HAS_PROFILE != 0;
                let entry = json!({
                    "ssid": ssid,
                    "profile": profile_of(n),
                    "signal": n.wlanSignalQuality,
                    "secured": n.bSecurityEnabled.as_bool(),
                    "connected": connected,
                    "saved": saved,
                    "supported": saved || security(n).is_some(),
                });
                // Même nom vu plusieurs fois (profil enregistré et réseau brut) : l'entrée la plus utile.
                match out.iter_mut().find(|e| e["ssid"] == entry["ssid"]) {
                    Some(e) => {
                        let better = connected || (saved && e["saved"] != true) || (e["connected"] != true && e["saved"] == entry["saved"] && n.wlanSignalQuality > e["signal"].as_u64().unwrap_or(0) as u32);
                        if better {
                            *e = entry;
                        }
                    }
                    None => out.push(entry),
                }
            }
            WlanFreeMemory(list as *const c_void);
        }
        out.sort_by_key(|e| (e["connected"] != true, e["saved"] != true, std::cmp::Reverse(e["signal"].as_u64().unwrap_or(0))));
        Ok(out)
    }

    pub fn state(scan: bool) -> Result<Value> {
        let Some(w) = open()? else {
            return Ok(json!({ "available": false, "networks": [] }));
        };
        if scan {
            // Recherche de quelques secondes ; la liste se remplit au fil des réponses.
            unsafe { WlanScan(w.handle, &w.iface, None, None, None) };
            std::thread::sleep(std::time::Duration::from_millis(3500));
        }
        let list = networks(&w)?;
        let location_hint = list.is_empty();
        Ok(json!({ "available": true, "networks": list, "locationHint": location_hint }))
    }

    fn xml_escape(s: &str) -> String {
        s.replace('&', "&amp;").replace('<', "&lt;").replace('>', "&gt;").replace('"', "&quot;").replace('\'', "&apos;")
    }

    fn connect_profile(w: &Wlan, profile: &str) -> Result<()> {
        let name = wide(profile);
        let params = WLAN_CONNECTION_PARAMETERS {
            wlanConnectionMode: wlan_connection_mode_profile,
            strProfile: PCWSTR(name.as_ptr()),
            pDot11Ssid: std::ptr::null_mut(),
            pDesiredBssidList: std::ptr::null_mut(),
            dot11BssType: dot11_BSS_type_infrastructure,
            dwFlags: 0,
        };
        check(unsafe { WlanConnect(w.handle, &w.iface, &params, None) }, "connexion")
    }

    /// Connecté à [ssid] dans les 20 s qui suivent ?
    fn wait_connected(w: &Wlan, ssid: &str) -> bool {
        for _ in 0..40 {
            std::thread::sleep(std::time::Duration::from_millis(500));
            if networks(w).map(|l| l.iter().any(|n| n["ssid"] == ssid && n["connected"] == true)).unwrap_or(false) {
                return true;
            }
        }
        false
    }

    /// Connexion à [ssid] : profil enregistré, sinon profil créé avec [password] (supprimé si la
    /// connexion échoue, mauvais mot de passe par exemple).
    pub fn connect(ssid: &str, password: Option<&str>) -> Result<Value> {
        let w = open()?.ok_or_else(|| AppError::msg("Wi-Fi : aucune carte Wi-Fi"))?;
        let list = networks(&w)?;
        let net = list.iter().find(|n| n["ssid"] == ssid).cloned();
        let saved = net.as_ref().is_some_and(|n| n["saved"] == true);
        if saved && password.is_none() {
            let profile = net.as_ref().and_then(|n| n["profile"].as_str()).filter(|p| !p.is_empty()).unwrap_or(ssid).to_string();
            connect_profile(&w, &profile)?;
            return Ok(json!({ "connected": wait_connected(&w, ssid) }));
        }
        // Nouveau réseau : sécurité lue dans la liste des réseaux visibles.
        let mut raw: *mut WLAN_AVAILABLE_NETWORK_LIST = std::ptr::null_mut();
        check(unsafe { WlanGetAvailableNetworkList(w.handle, &w.iface, 0, None, &mut raw) }, "liste")?;
        let sec = unsafe {
            let count = (*raw).dwNumberOfItems as usize;
            let items = std::slice::from_raw_parts((*raw).Network.as_ptr(), count);
            let found = items.iter().filter(|n| ssid_of(n) == ssid).find_map(security);
            WlanFreeMemory(raw as *const c_void);
            found
        };
        let (auth, cipher) = sec.ok_or_else(|| AppError::msg("Wi-Fi : réseau d'entreprise (identifiant), non pris en charge ici"))?;
        let hex: String = ssid.as_bytes().iter().map(|b| format!("{b:02X}")).collect();
        let key = if auth == "open" {
            String::new()
        } else {
            let pass = password.filter(|p| !p.is_empty()).ok_or_else(|| AppError::msg("Wi-Fi : mot de passe requis"))?;
            format!("<sharedKey><keyType>passPhrase</keyType><protected>false</protected><keyMaterial>{}</keyMaterial></sharedKey>", xml_escape(pass))
        };
        let xml = format!(
            r#"<?xml version="1.0"?><WLANProfile xmlns="http://www.microsoft.com/networking/WLAN/profile/v1"><name>{name}</name><SSIDConfig><SSID><hex>{hex}</hex><name>{name}</name></SSID></SSIDConfig><connectionType>ESS</connectionType><connectionMode>auto</connectionMode><MSM><security><authEncryption><authentication>{auth}</authentication><encryption>{cipher}</encryption><useOneX>false</useOneX></authEncryption>{key}</security></MSM></WLANProfile>"#,
            name = xml_escape(ssid)
        );
        let xml_w = wide(&xml);
        let mut reason = 0u32;
        // Profil pour tous les comptes ; refusé par une stratégie : profil de ce compte seulement.
        let mut code = unsafe { WlanSetProfile(w.handle, &w.iface, 0, PCWSTR(xml_w.as_ptr()), PCWSTR::null(), true, None, &mut reason) };
        if code != 0 {
            code = unsafe { WlanSetProfile(w.handle, &w.iface, WLAN_PROFILE_USER, PCWSTR(xml_w.as_ptr()), PCWSTR::null(), true, None, &mut reason) };
        }
        check(code, "profil")?;
        connect_profile(&w, ssid)?;
        let connected = wait_connected(&w, ssid);
        if !connected {
            let name = wide(ssid);
            unsafe { WlanDeleteProfile(w.handle, &w.iface, PCWSTR(name.as_ptr()), None) };
        }
        Ok(json!({ "connected": connected }))
    }

    pub fn disconnect() -> Result<()> {
        let w = open()?.ok_or_else(|| AppError::msg("Wi-Fi : aucune carte Wi-Fi"))?;
        check(unsafe { WlanDisconnect(w.handle, &w.iface, None) }, "déconnexion")
    }

    pub fn forget(profile: &str) -> Result<()> {
        let w = open()?.ok_or_else(|| AppError::msg("Wi-Fi : aucune carte Wi-Fi"))?;
        let name = wide(profile);
        check(unsafe { WlanDeleteProfile(w.handle, &w.iface, PCWSTR(name.as_ptr()), None) }, "oubli")
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::msg(e.to_string()))?
}

#[cfg(windows)]
pub async fn state(scan: bool) -> Result<Value> {
    blocking(move || imp::state(scan)).await
}
#[cfg(windows)]
pub async fn connect(ssid: String, password: Option<String>) -> Result<Value> {
    blocking(move || imp::connect(&ssid, password.as_deref())).await
}
#[cfg(windows)]
pub async fn disconnect() -> Result<Value> {
    blocking(imp::disconnect).await?;
    Ok(Value::Null)
}
#[cfg(windows)]
pub async fn forget(profile: String) -> Result<Value> {
    blocking(move || imp::forget(&profile)).await?;
    Ok(Value::Null)
}

#[cfg(not(windows))]
pub async fn state(_: bool) -> Result<Value> {
    Ok(json!({ "available": false, "networks": [] }))
}
#[cfg(not(windows))]
pub async fn connect(_: String, _: Option<String>) -> Result<Value> {
    Err(AppError::msg("Windows uniquement"))
}
#[cfg(not(windows))]
pub async fn disconnect() -> Result<Value> {
    Ok(Value::Null)
}
#[cfg(not(windows))]
pub async fn forget(_: String) -> Result<Value> {
    Ok(Value::Null)
}
