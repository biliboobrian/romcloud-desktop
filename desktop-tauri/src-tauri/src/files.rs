// Contenu des dossiers pour le sélecteur de fichiers de l'interface (mode console ou manette : la
// fenêtre de Windows ne se pilote pas à la manette). Racine : emplacements usuels et lecteurs.
use crate::error::Result;
use serde_json::{json, Value};
use std::path::Path;

/// Fichiers et dossiers cachés ou système (attributs de Windows) : pas montrés.
fn hidden(meta: &std::fs::Metadata) -> bool {
    #[cfg(windows)]
    {
        use std::os::windows::fs::MetadataExt;
        meta.file_attributes() & (0x2 | 0x4) != 0
    }
    #[cfg(not(windows))]
    {
        let _ = meta;
        false
    }
}

/// Lecteurs du PC : [(racine, nom du volume, libre, total)].
fn drives() -> Vec<Value> {
    let mut out = Vec::new();
    #[cfg(windows)]
    {
        use windows::core::PCWSTR;
        use windows::Win32::Storage::FileSystem::{GetLogicalDrives, GetVolumeInformationW};
        let mask = unsafe { GetLogicalDrives() };
        for i in 0..26u32 {
            if mask & (1 << i) == 0 {
                continue;
            }
            let root = format!("{}:\\", (b'A' + i as u8) as char);
            let wide: Vec<u16> = root.encode_utf16().chain(std::iter::once(0)).collect();
            let mut label = [0u16; 261];
            let ok = unsafe { GetVolumeInformationW(PCWSTR(wide.as_ptr()), Some(&mut label), None, None, None, None) }.is_ok();
            // Lecteur vide (CD, carte) : ignoré.
            if !ok {
                continue;
            }
            let n = label.iter().position(|&c| c == 0).unwrap_or(0);
            let (free, total) = crate::paths::disk_space(Path::new(&root)).unwrap_or((0, 0));
            out.push(json!({ "kind": "drive", "path": root, "name": String::from_utf16_lossy(&label[..n]), "free": free, "total": total }));
        }
    }
    out
}

/// Racine (path vide) : emplacements et lecteurs ; sinon le dossier [path] :
/// { path, parent, entries: [{ kind: place | drive | dir | file, path, name, size? }] }.
pub fn list(path: &str) -> Result<Value> {
    if path.trim().is_empty() {
        let mut entries = Vec::new();
        let places = [
            ("romcloud", Some(crate::folders::root())),
            ("desktop", dirs::desktop_dir()),
            ("documents", dirs::document_dir()),
            ("downloads", dirs::download_dir()),
        ];
        for (id, dir) in places {
            if let Some(dir) = dir.filter(|d| d.is_dir()) {
                entries.push(json!({ "kind": "place", "id": id, "path": dir.to_string_lossy(), "name": crate::paths::file_name(&dir) }));
            }
        }
        entries.extend(drives());
        return Ok(json!({ "path": "", "parent": null, "entries": entries }));
    }
    let dir = Path::new(path);
    let mut dirs_list = Vec::new();
    let mut files = Vec::new();
    for entry in std::fs::read_dir(dir)?.flatten() {
        let Ok(meta) = entry.metadata() else { continue };
        let name = entry.file_name().to_string_lossy().into_owned();
        // Dossiers de Windows commençant par $ ($Recycle.Bin, $WINDOWS.~BT…) : cachés aussi.
        if hidden(&meta) || name.starts_with('$') {
            continue;
        }
        let full = entry.path().to_string_lossy().into_owned();
        if meta.is_dir() {
            dirs_list.push(json!({ "kind": "dir", "path": full, "name": name }));
        } else {
            files.push(json!({ "kind": "file", "path": full, "name": name, "size": meta.len() }));
        }
    }
    let key = |v: &Value| v["name"].as_str().unwrap_or("").to_lowercase();
    dirs_list.sort_by_key(key);
    files.sort_by_key(key);
    dirs_list.extend(files);
    // Racine d'un lecteur : son parent est la liste des lecteurs.
    let parent = dir.parent().map(|p| p.to_string_lossy().into_owned()).unwrap_or_default();
    Ok(json!({ "path": dir.to_string_lossy(), "parent": parent, "entries": dirs_list }))
}
