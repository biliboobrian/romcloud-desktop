// Mise à jour de Windows depuis les paramètres du mode console (le bureau, et donc l'application
// Paramètres de Windows, n'y sont pas ouverts).
//
// Recherche et état : interface COM de Windows Update (Microsoft.Update.Session…), utilisable sans
// droits d'administrateur. Installation : demandée au service de mise à jour de Windows (UsoClient,
// qui tourne en SYSTEM) ; il installe ce que Windows installerait de lui-même, sans fenêtre
// d'autorisation. Les pilotes optionnels ne sont pas installés.
use crate::error::{AppError, Result};
use serde_json::Value;

/// Script PowerShell : mises à jour en attente, redémarrage nécessaire, dates de la dernière
/// recherche et de la dernière installation, et derniers évènements du journal de Windows Update.
/// RC_ONLINE=0 : recherche dans les informations déjà connues de Windows (rapide, pendant
/// l'installation), sinon recherche sur les serveurs de Microsoft (une dizaine de secondes).
const SCRIPT: &str = r#"
[Console]::OutputEncoding = [Text.Encoding]::UTF8
$o = [ordered]@{}
$utc = { param($d) if ($d -is [DateTime] -and $d.Year -gt 1601) { [DateTime]::SpecifyKind($d, 'Utc').ToString('o') } else { $null } }
try {
  $s = New-Object -ComObject Microsoft.Update.Session
  $s.ClientApplicationID = 'RomCloud'
  $searcher = $s.CreateUpdateSearcher()
  $searcher.Online = $env:RC_ONLINE -ne '0'
  $r = $searcher.Search('IsInstalled=0 and IsHidden=0')
  $o.updates = @(foreach ($u in $r.Updates) {
    [ordered]@{
      title = $u.Title
      size = [int64]$u.MaxDownloadSize
      downloaded = [bool]$u.IsDownloaded
      optional = ($u.Type -eq 2 -and -not $u.AutoSelectOnWebSites)
      reboot = ($u.InstallationBehavior.RebootBehavior -ne 0)
    }
  })
} catch { $o.error = $_.Exception.Message; $o.updates = @() }
try { $o.rebootRequired = [bool](New-Object -ComObject Microsoft.Update.SystemInfo).RebootRequired } catch { $o.rebootRequired = $false }
try {
  $au = (New-Object -ComObject Microsoft.Update.AutoUpdate).Results
  $o.lastSearch = & $utc $au.LastSearchSuccessDate
  $o.lastInstall = & $utc $au.LastInstallationSuccessDate
} catch {}
$o.activity = @(Get-WinEvent -LogName 'Microsoft-Windows-WindowsUpdateClient/Operational' -MaxEvents 8 -ErrorAction SilentlyContinue | ForEach-Object {
  [ordered]@{ time = $_.TimeCreated.ToUniversalTime().ToString('o'); id = $_.Id; text = (($_.Message -split '\r?\n')[0]).Trim() }
})
$o | ConvertTo-Json -Compress -Depth 4
"#;

#[cfg(windows)]
fn run_status(online: bool) -> Result<Value> {
    use std::os::windows::process::CommandExt;
    let out = std::process::Command::new("powershell.exe")
        .args(["-NoProfile", "-NonInteractive", "-ExecutionPolicy", "Bypass", "-Command", SCRIPT])
        .env("RC_ONLINE", if online { "1" } else { "0" })
        .creation_flags(0x0800_0000) // CREATE_NO_WINDOW
        .output()?;
    let text = String::from_utf8_lossy(&out.stdout);
    let json = text.trim().trim_start_matches('\u{feff}');
    serde_json::from_str(json).map_err(|_| {
        let err = String::from_utf8_lossy(&out.stderr);
        AppError::msg(format!("Windows Update : {}", err.lines().next().unwrap_or("réponse illisible")))
    })
}

#[cfg(not(windows))]
fn run_status(_online: bool) -> Result<Value> {
    Err(AppError::msg("Windows uniquement"))
}

/// État de Windows Update ; [online] : nouvelle recherche sur les serveurs de Microsoft.
pub async fn status(online: bool) -> Result<Value> {
    tokio::task::spawn_blocking(move || run_status(online)).await.map_err(|e| AppError::msg(e.to_string()))?
}

/// Recherche, téléchargement et installation demandés au service de Windows (il continue seul ;
/// l'avancement se lit dans le journal de Windows Update, voir [status]).
pub async fn install() -> Result<Value> {
    #[cfg(windows)]
    {
        use std::os::windows::process::CommandExt;
        tokio::task::spawn_blocking(|| -> Result<()> {
            for step in ["StartScan", "StartDownload", "StartInstall"] {
                let status = std::process::Command::new("UsoClient.exe").arg(step).creation_flags(0x0800_0000).status()?;
                if !status.success() {
                    return Err(AppError::msg(format!("UsoClient {step} : code {}", status.code().unwrap_or(-1))));
                }
            }
            Ok(())
        })
        .await
        .map_err(|e| AppError::msg(e.to_string()))??;
    }
    Ok(Value::Null)
}
