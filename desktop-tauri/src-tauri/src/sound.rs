// Son du PC (paramètres du mode console) : volume et muet de la sortie par défaut, liste des sorties
// audio et choix de celle par défaut. Core Audio (MMDevice API), sans droits d'administrateur.
//
// La sortie par défaut se change par IPolicyConfig : interface non documentée de Windows, la seule
// qui le permet (utilisée par tous les outils qui changent de sortie audio).
use crate::error::{AppError, Result};
use serde_json::{json, Value};

// Méthodes de l'interface COM aux noms de Windows.
#[cfg(windows)]
#[allow(non_snake_case)]
mod imp {
    use super::*;
    use std::ffi::c_void;
    use windows::core::{GUID, HRESULT, PCWSTR};
    use windows::Win32::Devices::FunctionDiscovery::PKEY_Device_FriendlyName;
    use windows::Win32::Media::Audio::Endpoints::IAudioEndpointVolume;
    use windows::Win32::Media::Audio::{eCommunications, eConsole, eMultimedia, eRender, ERole, IMMDevice, IMMDeviceEnumerator, MMDeviceEnumerator, DEVICE_STATE_ACTIVE};
    use windows::Win32::System::Com::{CoCreateInstance, CoInitializeEx, CoTaskMemFree, CLSCTX_ALL, COINIT_MULTITHREADED, STGM_READ};

    // Noms des méthodes de Windows (ordre de la table de l'interface, seule SetDefaultEndpoint sert).
    #[windows::core::interface("f8679f50-850a-41cf-9c72-430f290290c8")]
    unsafe trait IPolicyConfig: windows::core::IUnknown {
        fn GetMixFormat(&self, id: PCWSTR, format: *mut *mut c_void) -> HRESULT;
        fn GetDeviceFormat(&self, id: PCWSTR, default: i32, format: *mut *mut c_void) -> HRESULT;
        fn ResetDeviceFormat(&self, id: PCWSTR) -> HRESULT;
        fn SetDeviceFormat(&self, id: PCWSTR, endpoint: *mut c_void, mix: *mut c_void) -> HRESULT;
        fn GetProcessingPeriod(&self, id: PCWSTR, default: i32, period: *mut i64, minimum: *mut i64) -> HRESULT;
        fn SetProcessingPeriod(&self, id: PCWSTR, period: *mut i64) -> HRESULT;
        fn GetShareMode(&self, id: PCWSTR, mode: *mut c_void) -> HRESULT;
        fn SetShareMode(&self, id: PCWSTR, mode: *mut c_void) -> HRESULT;
        fn GetPropertyValue(&self, id: PCWSTR, key: *const c_void, value: *mut c_void) -> HRESULT;
        fn SetPropertyValue(&self, id: PCWSTR, key: *const c_void, value: *mut c_void) -> HRESULT;
        fn SetDefaultEndpoint(&self, id: PCWSTR, role: ERole) -> HRESULT;
        fn SetEndpointVisibility(&self, id: PCWSTR, visible: i32) -> HRESULT;
    }
    const CLSID_POLICY_CONFIG: GUID = GUID::from_u128(0x870af99c_171d_4f9e_af0d_e63df40c2bc9);

    fn com() {
        // Déjà initialisé dans un autre mode sur ce fil : sans importance, l'appel suivant marche.
        let _ = unsafe { CoInitializeEx(None, COINIT_MULTITHREADED) };
    }

    fn enumerator() -> Result<IMMDeviceEnumerator> {
        com();
        unsafe { CoCreateInstance(&MMDeviceEnumerator, None, CLSCTX_ALL) }.map_err(err)
    }

    pub fn err(e: windows::core::Error) -> AppError {
        AppError::msg(format!("Son : {}", e.message()))
    }

    fn device_id(device: &IMMDevice) -> Result<String> {
        unsafe {
            let p = device.GetId().map_err(err)?;
            let id = p.to_string().unwrap_or_default();
            CoTaskMemFree(Some(p.0 as *const c_void));
            Ok(id)
        }
    }

    fn device_name(device: &IMMDevice) -> String {
        unsafe {
            device
                .OpenPropertyStore(STGM_READ)
                .and_then(|store| store.GetValue(&PKEY_Device_FriendlyName))
                .map(|v| v.to_string())
                .unwrap_or_default()
        }
    }

    fn volume_of(device: &IMMDevice) -> Result<IAudioEndpointVolume> {
        unsafe { device.Activate::<IAudioEndpointVolume>(CLSCTX_ALL, None) }.map_err(err)
    }

    pub fn state() -> Result<Value> {
        let e = enumerator()?;
        unsafe {
            let default = e.GetDefaultAudioEndpoint(eRender, eConsole).ok();
            let default_id = default.as_ref().map(device_id).transpose()?.unwrap_or_default();
            let (volume, muted) = match &default {
                Some(d) => {
                    let v = volume_of(d)?;
                    (v.GetMasterVolumeLevelScalar().map_err(err)?, v.GetMute().map_err(err)?.as_bool())
                }
                None => (0.0, false),
            };
            let list = e.EnumAudioEndpoints(eRender, DEVICE_STATE_ACTIVE).map_err(err)?;
            let mut outputs = Vec::new();
            for i in 0..list.GetCount().map_err(err)? {
                let d = list.Item(i).map_err(err)?;
                let id = device_id(&d)?;
                outputs.push(json!({ "id": id, "name": device_name(&d), "default": id == default_id }));
            }
            Ok(json!({ "volume": (volume * 100.0).round() as i64, "muted": muted, "outputs": outputs }))
        }
    }

    fn default_volume() -> Result<IAudioEndpointVolume> {
        let e = enumerator()?;
        let d = unsafe { e.GetDefaultAudioEndpoint(eRender, eConsole) }.map_err(err)?;
        volume_of(&d)
    }

    pub fn set_volume(percent: f64) -> Result<()> {
        let v = default_volume()?;
        let level = (percent / 100.0).clamp(0.0, 1.0) as f32;
        unsafe {
            v.SetMasterVolumeLevelScalar(level, std::ptr::null()).map_err(err)?;
            // Volume monté depuis zéro : le son revient.
            if level > 0.0 {
                v.SetMute(false, std::ptr::null()).map_err(err)?;
            }
        }
        Ok(())
    }

    pub fn set_mute(muted: bool) -> Result<()> {
        let v = default_volume()?;
        unsafe { v.SetMute(muted, std::ptr::null()) }.map_err(err)
    }

    pub fn set_output(id: &str) -> Result<()> {
        com();
        let policy: IPolicyConfig = unsafe { CoCreateInstance(&CLSID_POLICY_CONFIG, None, CLSCTX_ALL) }.map_err(err)?;
        let wide: Vec<u16> = id.encode_utf16().chain(std::iter::once(0)).collect();
        for role in [eConsole, eMultimedia, eCommunications] {
            unsafe { policy.SetDefaultEndpoint(PCWSTR(wide.as_ptr()), role) }.ok().map_err(err)?;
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
pub async fn set_volume(percent: f64) -> Result<Value> {
    blocking(move || imp::set_volume(percent)).await?;
    state().await
}
#[cfg(windows)]
pub async fn set_mute(muted: bool) -> Result<Value> {
    blocking(move || imp::set_mute(muted)).await?;
    state().await
}
#[cfg(windows)]
pub async fn set_output(id: String) -> Result<Value> {
    blocking(move || imp::set_output(&id)).await?;
    state().await
}

#[cfg(not(windows))]
pub async fn state() -> Result<Value> {
    Err(AppError::msg("Windows uniquement"))
}
#[cfg(not(windows))]
pub async fn set_volume(_: f64) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn set_mute(_: bool) -> Result<Value> {
    state().await
}
#[cfg(not(windows))]
pub async fn set_output(_: String) -> Result<Value> {
    state().await
}
