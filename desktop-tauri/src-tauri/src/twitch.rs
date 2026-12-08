// Twitch : parcourir (API Helix, connexion par code d'appareil) et regarder une chaîne dans une
// fenêtre à part (lecteur intégré officiel de Twitch, autres directs en carrousel, page twitch.html).
//
// Blocage des pubs (réglage « twitchAdblock ») : script vaft de TwitchAdSolutions (vendor/vaft,
// licence MIT), injecté dans le cadre du lecteur intégré (player.twitch.tv) avant ses scripts. Il
// intercepte le Worker du lecteur : quand une liste de lecture HLS annonce une pub, il demande le
// même direct sous un autre type de lecteur (embed, popout…) sans pub, sinon retire les segments de
// pub (image figée le temps de la pub). Aucun serveur tiers : seulement ceux de Twitch.
use crate::error::{AppError, Result};
use crate::{api, events, paths, settings, shell_mode};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::Duration;

const ID_URL: &str = "https://id.twitch.tv/oauth2";
const HELIX: &str = "https://api.twitch.tv/helix";
/// Lecture des chaînes suivies.
const SCOPES: &str = "user:read:follows";
const WINDOW: &str = "twitch";

/// Code d'appareil de la connexion en cours (device_code), échangé contre le jeton.
static DEVICE: Mutex<Option<String>> = Mutex::new(None);
/// Arguments de Chromium et blocage des pubs de la fenêtre Twitch ouverte (mêmes : fenêtre réutilisée).
static OPEN_ARGS: Mutex<Option<String>> = Mutex::new(None);

/// Client ID de l'application Twitch de RomCloud (client public, connexion par code d'appareil :
/// pas de secret), utilisé quand le réglage « twitchClientId » est vide.
pub const DEFAULT_CLIENT_ID: &str = "hpmpnwmu81ve9lodvfivhkn86fhvwo";

fn client_id() -> String {
    let id = settings::get_str("twitchClientId").trim().to_string();
    if id.is_empty() { DEFAULT_CLIENT_ID.to_string() } else { id }
}

fn auth() -> Value {
    settings::load().get("twitchAuth").cloned().unwrap_or(Value::Null)
}

fn adblock() -> bool {
    settings::load().get("twitchAdblock").and_then(Value::as_bool).unwrap_or(false)
}

/// Amélioration de l'image du lecteur (twitch_player.js) : « off », « light » ou « strong ».
fn enhance() -> &'static str {
    match settings::get_str("twitchEnhance").as_str() {
        "off" => "off",
        "strong" => "strong",
        _ => "light",
    }
}

/// Niveau d'amélioration de l'image choisi dans la fenêtre Twitch (gardé pour les prochains directs).
pub fn set_enhance(level: &str) {
    if matches!(level, "off" | "light" | "strong") {
        settings::save(json!({ "twitchEnhance": level }));
    }
}

/// État pour l'interface : Client ID réglé, compte connecté, blocage des pubs.
pub fn status() -> Value {
    let a = auth();
    json!({
        "clientId": !client_id().is_empty(),
        "defaultClientId": DEFAULT_CLIENT_ID,
        "signedIn": a.get("accessToken").and_then(Value::as_str).is_some_and(|t| !t.is_empty()),
        "login": a.get("login").cloned().unwrap_or(Value::Null),
        "displayName": a.get("displayName").cloned().unwrap_or(Value::Null),
        "expired": a.get("expired").and_then(Value::as_bool).unwrap_or(false),
        "adblock": adblock(),
    })
}

fn twitch_error(status: reqwest::StatusCode, body: &Value) -> AppError {
    let message = body.get("message").and_then(Value::as_str).unwrap_or("");
    AppError::with_message("twitch.error", json!({ "detail": format!("{} {message}", status.as_u16()) }), message.to_string())
}

/// « a=1&b=2 » (valeurs encodées pour une URL ou un formulaire).
fn encode<K: AsRef<str>, V: AsRef<str>>(params: &[(K, V)]) -> String {
    params.iter().map(|(k, v)| format!("{}={}", urlencoding::encode(k.as_ref()), urlencoding::encode(v.as_ref()))).collect::<Vec<_>>().join("&")
}

async fn form(path: &str, params: &[(&str, &str)]) -> Result<(reqwest::StatusCode, Value)> {
    let response = api::client()
        .post(format!("{ID_URL}/{path}"))
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(encode(params))
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| AppError::new("twitch.error", json!({ "detail": e.to_string() })))?;
    let status = response.status();
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, body))
}

/// Début de la connexion : code à saisir sur https://www.twitch.tv/activate (téléphone, PC).
pub async fn login_start() -> Result<Value> {
    let id = client_id();
    if id.is_empty() {
        return Err(AppError::new("twitch.noClientId", json!({})));
    }
    let (status, body) = form("device", &[("client_id", &id), ("scopes", SCOPES)]).await?;
    if !status.is_success() {
        return Err(twitch_error(status, &body));
    }
    *DEVICE.lock().unwrap() = body["device_code"].as_str().map(String::from);
    let uri = body["verification_uri"].as_str().unwrap_or("https://www.twitch.tv/activate");
    Ok(json!({
        "userCode": body["user_code"],
        "uri": uri,
        // Lien scanné au téléphone : il contient déjà le code (device-code=…), il reste « Autoriser ».
        "qr": crate::account::qr_svg(uri),
        "interval": body["interval"].as_u64().unwrap_or(5),
        "expiresIn": body["expires_in"].as_u64().unwrap_or(1800),
    }))
}

/// Code validé ? { pending: true } tant que l'utilisateur ne l'a pas saisi, sinon l'état connecté.
pub async fn login_poll() -> Result<Value> {
    let Some(device) = DEVICE.lock().unwrap().clone() else {
        return Err(AppError::new("twitch.loginExpired", json!({})));
    };
    let id = client_id();
    let (status, body) = form(
        "token",
        &[("client_id", &id), ("scopes", SCOPES), ("device_code", &device), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")],
    )
    .await?;
    if !status.is_success() {
        let message = body["message"].as_str().unwrap_or("");
        if message == "authorization_pending" || message == "slow_down" {
            return Ok(json!({ "pending": true }));
        }
        *DEVICE.lock().unwrap() = None;
        if message == "expired_token" || message == "invalid device code" {
            return Err(AppError::new("twitch.loginExpired", json!({})));
        }
        return Err(twitch_error(status, &body));
    }
    *DEVICE.lock().unwrap() = None;
    save_tokens(&body, json!({}));
    // Compte connecté : identifiant (chaînes suivies) et nom affiché.
    let me = helix("users", &[]).await?;
    let user = &me["data"][0];
    save_tokens(&Value::Null, json!({ "userId": user["id"], "login": user["login"], "displayName": user["display_name"] }));
    Ok(crate::twitch::status())
}

/// Jetons reçus de Twitch ([tokens] : réponse de /token) et champs du compte ([extra]) enregistrés.
fn save_tokens(tokens: &Value, extra: Value) {
    let mut a = match auth() {
        Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    if let Some(t) = tokens.get("access_token") {
        a.remove("expired");
        a.insert("accessToken".into(), t.clone());
    }
    if let Some(t) = tokens.get("refresh_token") {
        a.insert("refreshToken".into(), t.clone());
    }
    if let Value::Object(extra) = extra {
        a.extend(extra);
    }
    settings::save(json!({ "twitchAuth": Value::Object(a) }));
}

pub async fn logout() -> Value {
    let token = auth()["accessToken"].as_str().unwrap_or("").to_string();
    if !token.is_empty() {
        let _ = form("revoke", &[("client_id", &client_id()), ("token", &token)]).await;
    }
    settings::save(json!({ "twitchAuth": null }));
    status()
}

/// Jeton expiré : renouvelé avec le jeton de renouvellement (client public : sans secret).
async fn refresh() -> Result<()> {
    let refresh = auth()["refreshToken"].as_str().unwrap_or("").to_string();
    if refresh.is_empty() {
        return Err(AppError::new("twitch.signedOut", json!({})));
    }
    let (status, body) = form("token", &[("client_id", &client_id()), ("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await?;
    if !status.is_success() {
        // Jeton révoqué (mot de passe changé, application retirée sur twitch.tv) : déconnecté,
        // « expired » gardé pour rouvrir tout de suite la fenêtre de connexion.
        settings::save(json!({ "twitchAuth": { "expired": true } }));
        return Err(AppError::new("twitch.signedOut", json!({})));
    }
    save_tokens(&body, json!({}));
    Ok(())
}

/// Appel de l'API Helix avec le jeton du compte (renouvelé une fois s'il a expiré).
async fn helix(path: &str, query: &[(&str, String)]) -> Result<Value> {
    let id = client_id();
    if id.is_empty() {
        return Err(AppError::new("twitch.noClientId", json!({})));
    }
    for attempt in 0..2 {
        let token = auth()["accessToken"].as_str().unwrap_or("").to_string();
        if token.is_empty() {
            return Err(AppError::new("twitch.signedOut", json!({})));
        }
        let response = api::client()
            .get(format!("{HELIX}/{path}?{}", encode(query)))
            .header("Client-Id", &id)
            .bearer_auth(&token)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| AppError::new("twitch.error", json!({ "detail": e.to_string() })))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            refresh().await?;
            continue;
        }
        let body = response.json::<Value>().await.unwrap_or(Value::Null);
        if !status.is_success() {
            return Err(twitch_error(status, &body));
        }
        return Ok(body);
    }
    Err(AppError::new("twitch.signedOut", json!({})))
}

fn data(v: Value) -> Value {
    v.get("data").cloned().unwrap_or_else(|| json!([]))
}

/// Chaînes suivies en direct.
pub async fn followed() -> Result<Value> {
    let user = auth()["userId"].as_str().unwrap_or("").to_string();
    Ok(data(helix("streams/followed", &[("user_id", user), ("first", "100".into())]).await?))
}

/// Directs les plus regardés, de tous les jeux ou d'un jeu ([game] : identifiant Twitch).
pub async fn streams(game: &str) -> Result<Value> {
    let mut query = vec![("first", "60".to_string())];
    if !game.is_empty() {
        query.push(("game_id", game.to_string()));
    }
    Ok(data(helix("streams", &query).await?))
}

pub async fn top_games() -> Result<Value> {
    Ok(data(helix("games/top", &[("first", "40".into())]).await?))
}

pub async fn search(query: &str) -> Result<Value> {
    Ok(data(helix("search/channels", &[("query", query.trim().to_string()), ("first", "40".into())]).await?))
}

/// Nom de chaîne valide (lettres, chiffres, « _ », 25 caractères au plus), en minuscules.
pub fn channel_name(input: &str) -> Option<String> {
    let name = input.trim().trim_start_matches("https://").trim_start_matches("www.").trim_start_matches("twitch.tv/").trim_matches('/').to_lowercase();
    let ok = !name.is_empty() && name.len() <= 25 && name.chars().all(|c| c.is_ascii_alphanumeric() || c == '_');
    ok.then_some(name)
}

/// Script vaft (TwitchAdSolutions), ajouté au script du lecteur si le blocage des pubs est activé.
const VAFT: &str = include_str!("../vendor/vaft/vaft.user.js");
/// Script injecté dans tous les cadres de la fenêtre ; n'agit que dans le lecteur (player.twitch.tv) :
/// meilleure qualité imposée, son activé.
const PLAYER: &str = include_str!("twitch_player.js");

pub fn player_script(adblock: bool) -> String {
    let script = PLAYER.replace("/*VAFT*/", if adblock { VAFT } else { "" });
    if adblock {
        script.replace("/*ADBLOCK*/false", "true")
    } else {
        script
    }
}

/// Arguments de Chromium de la fenêtre Twitch : ceux de Tauri par défaut et lecture sans clic.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

/// Ouvre la chaîne [channel] dans la fenêtre Twitch (recréée si le blocage des pubs a changé).
pub async fn watch(app: tauri::AppHandle, channel: &str, title: &str) -> Result<()> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let Some(channel) = channel_name(channel) else {
        return Err(AppError::new("twitch.badChannel", json!({})));
    };
    let adblock = adblock();
    let mut args = BROWSER_ARGS.to_string();
    // Développement : outils de débogage de cette fenêtre sur le port ROMCLOUD_DEBUG_PORT + 1.
    if cfg!(debug_assertions) {
        if let Some(port) = std::env::var("ROMCLOUD_DEBUG_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
            args.push_str(&format!(" --remote-debugging-port={}", port + 1));
        }
    }
    // Un dossier de données par jeu d'arguments : WebView2 refuse d'ouvrir un même dossier avec
    // d'autres arguments tant que son navigateur tourne encore. Les autres dossiers sont effacés
    // (s'ils ne sont plus utilisés).
    let root = paths::user_data().join("twitch-webview");
    let name = format!("{:08x}", crc32fast::hash(args.as_bytes()));
    if let Ok(entries) = std::fs::read_dir(&root) {
        for entry in entries.flatten() {
            if entry.file_name().to_string_lossy() != name {
                let _ = std::fs::remove_dir_all(entry.path());
            }
        }
    }
    let key = format!("{args}|adblock={adblock}");
    let config = json!({
        "channel": channel,
        "title": if title.trim().is_empty() { channel.clone() } else { title.trim().to_string() },
        "adblock": adblock,
        "enhance": enhance(),
        "language": settings::language(),
    });
    let window_title = format!("Twitch — {}", config["title"].as_str().unwrap_or(""));
    if let Some(old) = app.get_webview_window(WINDOW) {
        if OPEN_ARGS.lock().unwrap().as_deref() == Some(key.as_str()) {
            // Mêmes arguments : la page est rechargée avec la nouvelle chaîne (lue par twitch.js).
            let config = serde_json::to_string(&config.to_string())?;
            old.eval(format!("sessionStorage.setItem('twitch', {config}); location.reload();")).map_err(|e| AppError::msg(e.to_string()))?;
            let _ = old.set_title(&window_title);
            let _ = old.set_focus();
            return Ok(());
        }
        // Blocage des pubs changé (scripts injectés à la création) : fenêtre recréée, une fois
        // l'ancienne fermée.
        let _ = old.destroy();
        for _ in 0..30 {
            if app.get_webview_window(WINDOW).is_none() {
                break;
            }
            tokio::time::sleep(Duration::from_millis(100)).await;
        }
        tokio::time::sleep(Duration::from_millis(300)).await;
    }
    let console = shell_mode::active();
    let builder = WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::App("twitch.html".into()))
        .title(&window_title)
        .data_directory(root.join(name))
        .additional_browser_args(&args)
        // Lecteur intégré de Twitch : page en HTTPS (https://tauri.localhost), domaine donné en « parent ».
        .use_https_scheme(true)
        .initialization_script(&format!("window.__TWITCH__ = {config};"))
        .inner_size(1280.0, 760.0)
        .min_inner_size(640.0, 360.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .fullscreen(console)
        .maximized(!console)
        .initialization_script_for_all_frames(player_script(adblock));
    let window = builder
        .build()
        .map_err(|e| AppError::msg(e.to_string()))?;
    let _ = window.set_focus();
    *OPEN_ARGS.lock().unwrap() = Some(key);
    Ok(())
}

pub fn close(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window(WINDOW) {
        let _ = window.destroy();
    }
}

pub fn toggle_fullscreen(app: &tauri::AppHandle) {
    use tauri::Manager;
    if let Some(window) = app.get_webview_window(WINDOW) {
        // Mode console : toujours en plein écran (pas de bureau derrière).
        let full = shell_mode::active() || !window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(full);
    }
}

/// Fenêtre Twitch fermée : l'interface reprend la main.
pub fn on_closed(app: &tauri::AppHandle) {
    use tauri::Manager;
    events::emit("twitch:closed", ());
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.set_focus();
    }
}

pub fn is_window(label: &str) -> bool {
    label == WINDOW
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn noms_de_chaine() {
        assert_eq!(channel_name(" ZeratoR "), Some("zerator".into()));
        assert_eq!(channel_name("https://www.twitch.tv/Kameto/"), Some("kameto".into()));
        assert_eq!(channel_name("a b"), None);
        assert_eq!(channel_name(""), None);
        assert_eq!(channel_name("x\"y"), None);
    }

    #[test]
    fn script_lecteur() {
        let off = player_script(false);
        assert!(off.starts_with("// Injecté par twitch.rs"));
        assert!(off.contains("if (location.hostname === 'player.twitch.tv') {"));
        assert!(off.contains("'chunked'"));
        assert!(!off.contains("TwitchAdSolutions (vaft)"));
        let on = player_script(true);
        assert!(on.contains("TwitchAdSolutions (vaft)"));
        assert!(on.contains("hookWindowWorker();"));
        assert!(!on.contains("/*VAFT*/"));
        assert!(on.contains("if (true) {") && off.contains("if (/*ADBLOCK*/false) {"));
    }
}
