// Bluetooth du PC (paramètres du mode console) : radio allumée ou éteinte, appareils associés,
// recherche des appareils à associer (manettes, casques…), association et dissociation. API WinRT de
// Windows (Windows.Devices), sans droits d'administrateur ni fenêtre de Windows : l'association
// accepte elle-même les confirmations (« ConfirmOnly », code affiché, code « 0000 » demandé).
use crate::error::{AppError, Result};
use serde_json::{json, Value};

#[cfg(windows)]
mod imp {
    use super::*;
    use windows::core::HSTRING;
    use windows::Devices::Bluetooth::{BluetoothConnectionStatus, BluetoothDevice, BluetoothLEDevice, BluetoothMajorClass};
    use windows::Devices::Enumeration::{DeviceInformation, DeviceInformationCustomPairing, DevicePairingKinds, DevicePairingRequestedEventArgs, DevicePairingResultStatus, DeviceUnpairingResultStatus};
    use windows::Devices::Radios::{Radio, RadioAccessStatus, RadioKind, RadioState};
    use windows::Foundation::TypedEventHandler;

    pub fn err(e: windows::core::Error) -> AppError {
        AppError::msg(format!("Bluetooth : {}", e.message()))
    }

    fn radio() -> Result<Option<Radio>> {
        let radios = Radio::GetRadiosAsync().map_err(err)?.join().map_err(err)?;
        for r in radios {
            if r.Kind().map_err(err)? == RadioKind::Bluetooth {
                return Ok(Some(r));
            }
        }
        Ok(None)
    }

    /// Genre d'appareil (manette, audio…) d'après sa classe Bluetooth, pour l'icône et le libellé.
    fn kind_of(id: &HSTRING) -> (&'static str, bool) {
        if let Ok(d) = BluetoothDevice::FromIdAsync(id).and_then(|op| op.join()) {
            let connected = d.ConnectionStatus().map(|s| s == BluetoothConnectionStatus::Connected).unwrap_or(false);
            let kind = match d.ClassOfDevice().and_then(|c| c.MajorClass()) {
                Ok(BluetoothMajorClass::Peripheral) => "peripheral",
                Ok(BluetoothMajorClass::AudioVideo) => "audio",
                Ok(BluetoothMajorClass::Phone) => "phone",
                Ok(BluetoothMajorClass::Computer) => "computer",
                _ => "other",
            };
            return (kind, connected);
        }
        if let Ok(d) = BluetoothLEDevice::FromIdAsync(id).and_then(|op| op.join()) {
            let connected = d.ConnectionStatus().map(|s| s == BluetoothConnectionStatus::Connected).unwrap_or(false);
            return ("le", connected);
        }
        ("other", false)
    }

    /// Appareils Bluetooth classiques et Low Energy, associés ([paired]) ou à portée.
    fn find(paired: bool) -> Result<Vec<Value>> {
        let mut out: Vec<Value> = Vec::new();
        let selectors = [
            BluetoothDevice::GetDeviceSelectorFromPairingState(paired).map_err(err)?,
            BluetoothLEDevice::GetDeviceSelectorFromPairingState(paired).map_err(err)?,
        ];
        for selector in selectors {
            let found = DeviceInformation::FindAllAsyncAqsFilter(&selector).map_err(err)?.join().map_err(err)?;
            for info in found {
                let name = info.Name().map_err(err)?.to_string();
                let id = info.Id().map_err(err)?;
                // Appareils sans nom (balises, appareils LE anonymes) : inutiles ici.
                if name.trim().is_empty() || out.iter().any(|e| e["name"] == name.as_str()) {
                    continue;
                }
                let (kind, connected) = if paired { kind_of(&id) } else { ("other", false) };
                out.push(json!({ "id": id.to_string(), "name": name, "kind": kind, "connected": connected }));
            }
        }
        Ok(out)
    }

    pub fn state() -> Result<Value> {
        let radio = radio()?;
        let on = match &radio {
            Some(r) => r.State().map_err(err)? == RadioState::On,
            None => false,
        };
        let paired = if radio.is_some() { find(true)? } else { Vec::new() };
        Ok(json!({ "radio": if radio.is_none() { "none" } else if on { "on" } else { "off" }, "paired": paired }))
    }

    pub fn set_radio(on: bool) -> Result<()> {
        let access = Radio::RequestAccessAsync().map_err(err)?.join().map_err(err)?;
        if access != RadioAccessStatus::Allowed {
            return Err(AppError::msg("Bluetooth : Windows refuse de changer l'état de la radio"));
        }
        let r = radio()?.ok_or_else(|| AppError::msg("Bluetooth : aucun adaptateur"))?;
        r.SetStateAsync(if on { RadioState::On } else { RadioState::Off }).map_err(err)?.join().map_err(err)?;
        Ok(())
    }

    /// Appareils à portée et non associés : observateurs (Bluetooth classique et Low Energy) laissés
    /// 15 s, comme la recherche de Windows (une recherche d'un coup attend une minute).
    pub fn scan() -> Result<Value> {
        use std::sync::{Arc, Mutex};
        use windows::Devices::Enumeration::{DeviceInformationKind, DeviceWatcher};
        let found: Arc<Mutex<Vec<Value>>> = Arc::default();
        let mut watchers = Vec::new();
        for selector in [
            BluetoothDevice::GetDeviceSelectorFromPairingState(false).map_err(err)?,
            BluetoothLEDevice::GetDeviceSelectorFromPairingState(false).map_err(err)?,
        ] {
            let watcher = DeviceInformation::CreateWatcherWithKindAqsFilterAndAdditionalProperties(&selector, None, DeviceInformationKind::AssociationEndpoint).map_err(err)?;
            let list = found.clone();
            watcher
                .Added(&TypedEventHandler::<DeviceWatcher, DeviceInformation>::new(move |_, info| {
                    if let Some(info) = info.as_ref() {
                        let name = info.Name()?.to_string();
                        let mut list = list.lock().unwrap();
                        // Sans nom (balises, appareils LE anonymes) ou déjà vu : ignoré.
                        if !name.trim().is_empty() && !list.iter().any(|e| e["name"] == name.as_str()) {
                            list.push(json!({ "id": info.Id()?.to_string(), "name": name, "kind": "other", "connected": false }));
                        }
                    }
                    Ok(())
                }))
                .map_err(err)?;
            watcher.Start().map_err(err)?;
            watchers.push(watcher);
        }
        std::thread::sleep(std::time::Duration::from_secs(15));
        for w in &watchers {
            let _ = w.Stop();
        }
        let list = found.lock().unwrap().clone();
        Ok(json!(list))
    }

    pub fn pair(id: &str) -> Result<Value> {
        let info = DeviceInformation::CreateFromIdAsync(&HSTRING::from(id)).map_err(err)?.join().map_err(err)?;
        let custom: DeviceInformationCustomPairing = info.Pairing().map_err(err)?.Custom().map_err(err)?;
        // Confirmations acceptées par RomCloud : pas de fenêtre de Windows (absente en mode console).
        let handler = TypedEventHandler::<DeviceInformationCustomPairing, DevicePairingRequestedEventArgs>::new(|_, args| {
            if let Some(args) = args.as_ref() {
                if args.PairingKind()? == DevicePairingKinds::ProvidePin {
                    args.AcceptWithPin(&HSTRING::from("0000"))?;
                } else {
                    args.Accept()?;
                }
            }
            Ok(())
        });
        let token = custom.PairingRequested(&handler).map_err(err)?;
        let kinds = DevicePairingKinds::ConfirmOnly | DevicePairingKinds::DisplayPin | DevicePairingKinds::ConfirmPinMatch | DevicePairingKinds::ProvidePin;
        let result = custom.PairAsync(kinds).map_err(err)?.join().map_err(err);
        let _ = custom.RemovePairingRequested(token);
        let status = result?.Status().map_err(err)?;
        let ok = status == DevicePairingResultStatus::Paired || status == DevicePairingResultStatus::AlreadyPaired;
        Ok(json!({ "paired": ok, "status": status.0 }))
    }

    pub fn unpair(id: &str) -> Result<()> {
        let info = DeviceInformation::CreateFromIdAsync(&HSTRING::from(id)).map_err(err)?.join().map_err(err)?;
        let status = info.Pairing().map_err(err)?.UnpairAsync().map_err(err)?.join().map_err(err)?.Status().map_err(err)?;
        if status != DeviceUnpairingResultStatus::Unpaired && status != DeviceUnpairingResultStatus::AlreadyUnpaired {
            return Err(AppError::msg(format!("Bluetooth : dissociation refusée ({})", status.0)));
        }
        Ok(())
    }
}

async fn blocking<T: Send + 'static>(f: impl FnOnce() -> Result<T> + Send + 'static) -> Result<T> {
    tokio::task::spawn_blocking(f).await.map_err(|e| AppError::msg(e.to_string()))?
}

#[cfg(windows)]
pub async fn state() -> Result<Value> {
    blocking(imp::state).await
}
#[cfg(windows)]
pub async fn set_radio(on: bool) -> Result<Value> {
    blocking(move || imp::set_radio(on)).await?;
    state().await
}
#[cfg(windows)]
pub async fn scan() -> Result<Value> {
    blocking(imp::scan).await
}
#[cfg(windows)]
pub async fn pair(id: String) -> Result<Value> {
    blocking(move || imp::pair(&id)).await
}
#[cfg(windows)]
pub async fn unpair(id: String) -> Result<Value> {
    blocking(move || imp::unpair(&id)).await?;
    state().await
}

#[cfg(not(windows))]
pub async fn state() -> Result<Value> {
    Ok(json!({ "radio": "none", "paired": [] }))
}
#[cfg(not(windows))]
pub async fn set_radio(_: bool) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn scan() -> Result<Value> {
    Ok(json!([]))
}
#[cfg(not(windows))]
pub async fn pair(_: String) -> Result<Value> {
    Err(AppError::msg("Windows uniquement"))
}
#[cfg(not(windows))]
pub async fn unpair(_: String) -> Result<Value> {
    state().await
}
