// Écrans du PC (paramètres du mode console) : résolution et fréquence de chaque écran, écran
// principal, mise à l'échelle (taille du texte et des fenêtres de Windows) et projection (écran du PC
// seul, dupliquer, étendre, second écran seulement). Sans droits d'administrateur.
//
// Une nouvelle résolution est d'abord essayée sans être enregistrée : l'interface demande de la
// garder, sinon l'ancienne revient (écran noir ou illisible sur un téléviseur).
use crate::error::{AppError, Result};
use serde_json::{json, Value};

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::PCWSTR;
    use windows::Win32::Devices::Display::*;
    use windows::Win32::Foundation::LUID;
    use windows::Win32::Graphics::Gdi::*;

    /// Échelles de Windows, en pourcentage (l'API les donne par rapport à celle recommandée).
    const SCALES: [u32; 12] = [100, 125, 150, 175, 200, 225, 250, 300, 350, 400, 450, 500];
    const GET_DPI: i32 = -3;
    const SET_DPI: i32 = -4;

    #[repr(C)]
    struct DpiGet {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        min: i32,
        cur: i32,
        max: i32,
    }

    #[repr(C)]
    struct DpiSet {
        header: DISPLAYCONFIG_DEVICE_INFO_HEADER,
        scale: i32,
    }

    fn text(buf: &[u16]) -> String {
        let n = buf.iter().position(|&c| c == 0).unwrap_or(buf.len());
        String::from_utf16_lossy(&buf[..n])
    }

    fn wide(s: &str) -> Vec<u16> {
        s.encode_utf16().chain(std::iter::once(0)).collect()
    }

    /// Écran affiché : nom GDI (\\.\DISPLAY1), carte et source (mise à l'échelle), nom du moniteur.
    pub struct Source {
        pub gdi: String,
        adapter: LUID,
        source: u32,
        pub names: Vec<String>,
    }

    fn query(flags: QUERY_DISPLAY_CONFIG_FLAGS, topology: Option<&mut DISPLAYCONFIG_TOPOLOGY_ID>) -> Vec<DISPLAYCONFIG_PATH_INFO> {
        let (mut np, mut nm) = (0u32, 0u32);
        unsafe {
            if GetDisplayConfigBufferSizes(flags, &mut np, &mut nm).0 != 0 {
                return Vec::new();
            }
            let mut paths = vec![DISPLAYCONFIG_PATH_INFO::default(); np as usize];
            let mut modes = vec![DISPLAYCONFIG_MODE_INFO::default(); nm as usize];
            let status = QueryDisplayConfig(flags, &mut np, paths.as_mut_ptr(), &mut nm, modes.as_mut_ptr(), topology.map(|t| t as *mut _));
            if status.0 != 0 {
                return Vec::new();
            }
            paths.truncate(np as usize);
            paths
        }
    }

    pub fn sources() -> Vec<Source> {
        let mut out: Vec<Source> = Vec::new();
        for p in query(QDC_ONLY_ACTIVE_PATHS, None) {
            let mut source = DISPLAYCONFIG_SOURCE_DEVICE_NAME::default();
            source.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_SOURCE_NAME,
                size: std::mem::size_of::<DISPLAYCONFIG_SOURCE_DEVICE_NAME>() as u32,
                adapterId: p.sourceInfo.adapterId,
                id: p.sourceInfo.id,
            };
            let mut target = DISPLAYCONFIG_TARGET_DEVICE_NAME::default();
            target.header = DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_GET_TARGET_NAME,
                size: std::mem::size_of::<DISPLAYCONFIG_TARGET_DEVICE_NAME>() as u32,
                adapterId: p.targetInfo.adapterId,
                id: p.targetInfo.id,
            };
            unsafe {
                if DisplayConfigGetDeviceInfo(&mut source.header) != 0 {
                    continue;
                }
                let _ = DisplayConfigGetDeviceInfo(&mut target.header);
            }
            let gdi = text(&source.viewGdiDeviceName);
            let name = text(&target.monitorFriendlyDeviceName);
            // Écrans dupliqués : une source, plusieurs moniteurs.
            if let Some(existing) = out.iter_mut().find(|s| s.gdi == gdi) {
                if !name.is_empty() {
                    existing.names.push(name);
                }
                continue;
            }
            out.push(Source { gdi, adapter: p.sourceInfo.adapterId, source: p.sourceInfo.id, names: if name.is_empty() { vec![] } else { vec![name] } });
        }
        out
    }

    /// Moniteurs branchés (affichés ou non) : la projection n'a de sens qu'à partir de deux.
    pub fn connected_count() -> usize {
        let mut targets: Vec<(u32, i32, u32)> = Vec::new();
        for p in query(QDC_ALL_PATHS, None) {
            let key = (p.targetInfo.adapterId.LowPart, p.targetInfo.adapterId.HighPart, p.targetInfo.id);
            if p.targetInfo.targetAvailable.as_bool() && !targets.contains(&key) {
                targets.push(key);
            }
        }
        targets.len()
    }

    pub fn topology() -> Option<&'static str> {
        let mut topo = DISPLAYCONFIG_TOPOLOGY_ID(0);
        query(QDC_DATABASE_CURRENT, Some(&mut topo));
        match topo {
            DISPLAYCONFIG_TOPOLOGY_INTERNAL => Some("internal"),
            DISPLAYCONFIG_TOPOLOGY_CLONE => Some("clone"),
            DISPLAYCONFIG_TOPOLOGY_EXTEND => Some("extend"),
            DISPLAYCONFIG_TOPOLOGY_EXTERNAL => Some("external"),
            _ => None,
        }
    }

    fn devmode() -> DEVMODEW {
        let mut dm = DEVMODEW::default();
        dm.dmSize = std::mem::size_of::<DEVMODEW>() as u16;
        dm
    }

    /// Mode actuel de l'écran [gdi] : (largeur, hauteur, fréquence, x, y).
    pub fn current(gdi: &str) -> Option<(u32, u32, u32, i32, i32)> {
        let name = wide(gdi);
        let mut dm = devmode();
        unsafe {
            if !EnumDisplaySettingsW(PCWSTR(name.as_ptr()), ENUM_CURRENT_SETTINGS, &mut dm).as_bool() {
                return None;
            }
            let pos = dm.Anonymous1.Anonymous2.dmPosition;
            Some((dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency, pos.x, pos.y))
        }
    }

    /// Résolutions de l'écran [gdi] (de la plus grande à la plus petite), chacune avec ses fréquences.
    pub fn modes(gdi: &str) -> Vec<(u32, u32, Vec<u32>)> {
        let name = wide(gdi);
        let mut out: Vec<(u32, u32, Vec<u32>)> = Vec::new();
        let mut i = 0u32;
        loop {
            let mut dm = devmode();
            if !unsafe { EnumDisplaySettingsW(PCWSTR(name.as_ptr()), ENUM_DISPLAY_SETTINGS_MODE(i), &mut dm) }.as_bool() {
                break;
            }
            i += 1;
            let (w, h, hz) = (dm.dmPelsWidth, dm.dmPelsHeight, dm.dmDisplayFrequency);
            if dm.dmBitsPerPel != 32 || w < 800 || h < 600 {
                continue;
            }
            match out.iter_mut().find(|m| m.0 == w && m.1 == h) {
                Some(m) if !m.2.contains(&hz) => m.2.push(hz),
                Some(_) => {}
                None => out.push((w, h, vec![hz])),
            }
        }
        out.sort_by(|a, b| (b.0 * b.1, b.0).cmp(&(a.0 * a.1, a.0)));
        for m in &mut out {
            m.2.sort_by(|a, b| b.cmp(a));
        }
        out
    }

    /// Mise à l'échelle de [s] : (actuelle, recommandée, possibles), en pourcentage.
    pub fn scale(s: &Source) -> Option<(u32, u32, Vec<u32>)> {
        let mut get = DpiGet {
            header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_TYPE(GET_DPI),
                size: std::mem::size_of::<DpiGet>() as u32,
                adapterId: s.adapter,
                id: s.source,
            },
            min: 0,
            cur: 0,
            max: 0,
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut get.header) } != 0 {
            return None;
        }
        let recommended = get.min.unsigned_abs() as usize;
        let at = |rel: i32| SCALES.get((recommended as i32 + rel).max(0) as usize).copied();
        let current = at(get.cur)?;
        let last = (recommended as i32 + get.max).clamp(0, SCALES.len() as i32 - 1) as usize;
        Some((current, SCALES[recommended.min(SCALES.len() - 1)], SCALES[..=last].to_vec()))
    }

    pub fn set_scale(gdi: &str, percent: u32) -> Result<()> {
        let s = sources().into_iter().find(|s| s.gdi == gdi).ok_or_else(|| AppError::msg("écran introuvable"))?;
        let mut get = DpiGet {
            header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_TYPE(GET_DPI),
                size: std::mem::size_of::<DpiGet>() as u32,
                adapterId: s.adapter,
                id: s.source,
            },
            min: 0,
            cur: 0,
            max: 0,
        };
        if unsafe { DisplayConfigGetDeviceInfo(&mut get.header) } != 0 {
            return Err(AppError::msg("mise à l'échelle illisible"));
        }
        let index = SCALES.iter().position(|&p| p == percent).ok_or_else(|| AppError::msg("échelle inconnue"))? as i32;
        let rel = index - get.min.abs();
        let set = DpiSet {
            header: DISPLAYCONFIG_DEVICE_INFO_HEADER {
                r#type: DISPLAYCONFIG_DEVICE_INFO_TYPE(SET_DPI),
                size: std::mem::size_of::<DpiSet>() as u32,
                adapterId: s.adapter,
                id: s.source,
            },
            scale: rel,
        };
        let status = unsafe { DisplayConfigSetDeviceInfo(&set.header) };
        if status != 0 {
            return Err(AppError::msg(format!("mise à l'échelle refusée ({status})")));
        }
        Ok(())
    }

    fn check(result: DISP_CHANGE) -> Result<()> {
        match result {
            DISP_CHANGE_SUCCESSFUL => Ok(()),
            DISP_CHANGE_RESTART => Err(AppError::new("display.errors.restart", json!({}))),
            other => Err(AppError::new("display.errors.refused", json!({ "code": other.0 }))),
        }
    }

    /// Mode [w]×[h] à [hz] Hz pour l'écran [gdi] ; [save] : enregistré (sinon essayé seulement).
    pub fn set_mode(gdi: &str, w: u32, h: u32, hz: u32, save: bool) -> Result<()> {
        let name = wide(gdi);
        let mut dm = devmode();
        dm.dmPelsWidth = w;
        dm.dmPelsHeight = h;
        dm.dmDisplayFrequency = hz;
        dm.dmFields = DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY;
        unsafe {
            check(ChangeDisplaySettingsExW(PCWSTR(name.as_ptr()), Some(&dm), None, CDS_TEST, None))?;
            check(ChangeDisplaySettingsExW(PCWSTR(name.as_ptr()), Some(&dm), None, if save { CDS_UPDATEREGISTRY } else { CDS_TYPE(0) }, None))
        }
    }

    /// Mode enregistré de l'écran [gdi] remis (essai abandonné).
    pub fn revert(gdi: &str) -> Result<()> {
        let name = wide(gdi);
        unsafe { check(ChangeDisplaySettingsExW(PCWSTR(name.as_ptr()), None, None, CDS_TYPE(0), None)) }
    }

    /// [gdi] devient l'écran principal : placé en (0, 0), les autres décalés d'autant.
    pub fn set_primary(gdi: &str) -> Result<()> {
        let all = sources();
        let (_, _, _, ox, oy) = current(gdi).ok_or_else(|| AppError::msg("écran introuvable"))?;
        for s in &all {
            let Some((w, h, hz, x, y)) = current(&s.gdi) else { continue };
            let name = wide(&s.gdi);
            let mut dm = devmode();
            dm.dmPelsWidth = w;
            dm.dmPelsHeight = h;
            dm.dmDisplayFrequency = hz;
            dm.Anonymous1.Anonymous2.dmPosition.x = x - ox;
            dm.Anonymous1.Anonymous2.dmPosition.y = y - oy;
            dm.dmFields = DM_POSITION | DM_PELSWIDTH | DM_PELSHEIGHT | DM_DISPLAYFREQUENCY;
            let mut flags = CDS_UPDATEREGISTRY | CDS_NORESET;
            if s.gdi == gdi {
                flags |= CDS_SET_PRIMARY;
            }
            unsafe { check(ChangeDisplaySettingsExW(PCWSTR(name.as_ptr()), Some(&dm), None, flags, None))? };
        }
        unsafe { check(ChangeDisplaySettingsExW(PCWSTR::null(), None, None, CDS_TYPE(0), None)) }
    }

    pub fn set_topology(kind: &str) -> Result<()> {
        let flag = match kind {
            "internal" => SDC_TOPOLOGY_INTERNAL,
            "clone" => SDC_TOPOLOGY_CLONE,
            "extend" => SDC_TOPOLOGY_EXTEND,
            "external" => SDC_TOPOLOGY_EXTERNAL,
            other => return Err(AppError::msg(format!("projection inconnue : {other}"))),
        };
        let status = unsafe { SetDisplayConfig(None, None, SDC_APPLY | flag) };
        if status != 0 {
            return Err(AppError::new("display.errors.refused", json!({ "code": status })));
        }
        Ok(())
    }
}

#[cfg(windows)]
fn state_sync() -> Value {
    let sources = imp::sources();
    let label = |s: &imp::Source| if s.names.is_empty() { s.gdi.trim_start_matches(r"\\.\").to_string() } else { s.names.join(" + ") };
    let labels: Vec<String> = sources.iter().map(label).collect();
    let monitors: Vec<Value> = sources
        .iter()
        .enumerate()
        .map(|(i, s)| {
            let (w, h, hz, x, y) = imp::current(&s.gdi).unwrap_or((0, 0, 0, 0, 0));
            let scale = imp::scale(s);
            // Deux moniteurs du même modèle : numéro de Windows ajouté (« 27G15N (3) »).
            let mut name = labels[i].clone();
            if labels.iter().filter(|l| **l == name).count() > 1 {
                name = format!("{name} ({})", s.gdi.trim_start_matches(r"\\.\DISPLAY"));
            }
            json!({
                "id": s.gdi,
                "name": name,
                "primary": x == 0 && y == 0,
                "width": w, "height": h, "hz": hz,
                "modes": imp::modes(&s.gdi).into_iter().map(|(w, h, rates)| json!({ "width": w, "height": h, "rates": rates })).collect::<Vec<_>>(),
                "scale": scale.as_ref().map(|s| s.0),
                "recommended": scale.as_ref().map(|s| s.1),
                "scales": scale.map(|s| s.2).unwrap_or_default(),
            })
        })
        .collect();
    json!({ "monitors": monitors, "connected": imp::connected_count(), "topology": imp::topology() })
}

/// Interface agrandie du mode console recalculée après un changement d'écran.
fn rezoom() {
    std::thread::spawn(|| {
        std::thread::sleep(std::time::Duration::from_millis(1500));
        if crate::shell_mode::active() {
            if let Some(window) = crate::events::handle().and_then(|h| tauri::Manager::get_webview_window(h, "main")) {
                let _ = window.set_fullscreen(false);
                let _ = window.set_fullscreen(true);
                crate::shell_mode::apply_zoom(&window, true);
            }
        }
    });
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::msg(e.to_string()))?
}

#[cfg(windows)]
pub async fn state() -> Result<Value> {
    blocking(|| Ok(state_sync())).await
}

/// Change le mode d'un écran : { id, width, height, hz, save }.
#[cfg(windows)]
pub async fn set_mode(args: Value) -> Result<Value> {
    blocking(move || {
        let id = args["id"].as_str().unwrap_or("").to_string();
        let n = |k: &str| args[k].as_u64().unwrap_or(0) as u32;
        imp::set_mode(&id, n("width"), n("height"), n("hz"), args["save"].as_bool().unwrap_or(false))?;
        rezoom();
        Ok(state_sync())
    })
    .await
}

#[cfg(windows)]
pub async fn revert(id: String) -> Result<Value> {
    blocking(move || {
        imp::revert(&id)?;
        rezoom();
        Ok(state_sync())
    })
    .await
}

#[cfg(windows)]
pub async fn set_primary(id: String) -> Result<Value> {
    blocking(move || {
        imp::set_primary(&id)?;
        rezoom();
        Ok(state_sync())
    })
    .await
}

#[cfg(windows)]
pub async fn set_scale(id: String, percent: u32) -> Result<Value> {
    blocking(move || {
        imp::set_scale(&id, percent)?;
        rezoom();
        Ok(state_sync())
    })
    .await
}

#[cfg(windows)]
pub async fn set_topology(kind: String) -> Result<Value> {
    blocking(move || {
        imp::set_topology(&kind)?;
        // Les écrans se rallument : l'état est relu une fois stabilisé.
        std::thread::sleep(std::time::Duration::from_secs(2));
        rezoom();
        Ok(state_sync())
    })
    .await
}

#[cfg(not(windows))]
pub async fn state() -> Result<Value> {
    Ok(json!({ "monitors": [], "connected": 0, "topology": null }))
}
#[cfg(not(windows))]
pub async fn set_mode(_: Value) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn revert(_: String) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn set_primary(_: String) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn set_scale(_: String, _: u32) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn set_topology(_: String) -> Result<Value> {
    state().await
}
