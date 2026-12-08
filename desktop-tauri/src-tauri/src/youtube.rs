// YouTube : parcourir (API officielle pour le compte, InnerTube pour la recherche) et regarder une
// vidéo dans une fenêtre à part (lecteur intégré officiel, liste en carrousel, page youtube.html).
//
// - Compte Google (abonnements, vidéos aimées, tendances) : API YouTube Data v3, connexion par code
//   d'appareil (projet Google Cloud de l'utilisateur : Client ID et secret d'un client OAuth « TV et
//   appareils à saisie limitée »). Ces appels coûtent 1 unité du quota (10 000 par jour).
// - Nouvelles vidéos des abonnements : flux RSS des chaînes (youtube.com/feeds), sans quota.
// - Recherche : InnerTube (API interne de youtube.com, sans compte ni clé), sans quota ; non
//   officielle, elle peut cesser de marcher si YouTube change son format.
// - Bloqueur (réglages « youtubeAdblock », « youtubeHideShorts », « youtubeSponsorBlock ») : pubs
//   retirées dans le cadre du lecteur (youtube_player.js), Shorts retirés des listes, passages
//   sponsorisés sautés (SponsorBlock, dans youtube.js).
use crate::error::{AppError, Result};
use crate::{api, events, paths, settings, shell_mode};
use serde_json::{json, Value};
use std::sync::Mutex;
use std::time::{Duration, Instant};

const DEVICE_URL: &str = "https://oauth2.googleapis.com/device/code";
const TOKEN_URL: &str = "https://oauth2.googleapis.com/token";
const REVOKE_URL: &str = "https://oauth2.googleapis.com/revoke";
const DATA_API: &str = "https://www.googleapis.com/youtube/v3";
const INNERTUBE: &str = "https://www.youtube.com/youtubei/v1";
/// Lecture seule du compte YouTube (abonnements, vidéos aimées).
const SCOPE: &str = "https://www.googleapis.com/auth/youtube.readonly";
const WINDOW: &str = "youtube";
/// Navigateur annoncé à youtube.com (flux RSS, InnerTube).
const USER_AGENT: &str = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36";
/// Version du client web annoncée à InnerTube.
const WEB_VERSION: &str = "2.20251201.01.00";

/// Client OAuth de RomCloud intégré (vide : celui des réglages).
pub const DEFAULT_CLIENT_ID: &str = "";
const DEFAULT_CLIENT_SECRET: &str = "";

/// Connexion en cours (device_code), échangé contre le jeton.
static DEVICE: Mutex<Option<String>> = Mutex::new(None);
/// Arguments de la fenêtre ouverte (mêmes : fenêtre réutilisée).
static OPEN_ARGS: Mutex<Option<String>> = Mutex::new(None);
/// Chaînes suivies (abonnements) et nouvelles vidéos, gardées quelques minutes.
static SUBSCRIPTIONS: Mutex<Option<(Instant, Value)>> = Mutex::new(None);
static FEED: Mutex<Option<(Instant, Value)>> = Mutex::new(None);

fn client_id() -> String {
    let id = settings::get_str("youtubeClientId").trim().to_string();
    if id.is_empty() { DEFAULT_CLIENT_ID.to_string() } else { id }
}

fn client_secret() -> String {
    let secret = settings::get_str("youtubeClientSecret").trim().to_string();
    if secret.is_empty() && settings::get_str("youtubeClientId").trim().is_empty() { DEFAULT_CLIENT_SECRET.to_string() } else { secret }
}

fn configured() -> bool {
    !client_id().is_empty() && !client_secret().is_empty()
}

fn auth() -> Value {
    settings::load().get("youtubeAuth").cloned().unwrap_or(Value::Null)
}

fn flag(key: &str, default: bool) -> bool {
    settings::load().get(key).and_then(Value::as_bool).unwrap_or(default)
}

fn adblock() -> bool {
    flag("youtubeAdblock", true)
}

fn hide_shorts() -> bool {
    flag("youtubeHideShorts", true)
}

/// Amélioration de l'image du lecteur (youtube_player.js) : « off », « light » ou « strong ».
fn enhance() -> &'static str {
    match settings::get_str("youtubeEnhance").as_str() {
        "off" => "off",
        "strong" => "strong",
        _ => "light",
    }
}

/// Niveau d'amélioration de l'image choisi dans la fenêtre YouTube (gardé pour les prochaines vidéos).
pub fn set_enhance(level: &str) {
    if matches!(level, "off" | "light" | "strong") {
        settings::save(serde_json::json!({ "youtubeEnhance": level }));
    }
}

/// Catégories SponsorBlock à sauter (vide : SponsorBlock coupé).
fn sponsor_categories() -> Vec<String> {
    if !flag("youtubeSponsorBlock", false) {
        return Vec::new();
    }
    let s = settings::load();
    match s.get("youtubeSponsorCategories").and_then(Value::as_array) {
        Some(list) => list.iter().filter_map(Value::as_str).map(String::from).collect(),
        None => ["sponsor", "selfpromo", "interaction"].iter().map(|c| c.to_string()).collect(),
    }
}

/// Langue et pays des listes (tendances, recherche) : ceux de l'interface.
fn locale() -> (&'static str, &'static str) {
    if settings::language() == "fr" { ("fr", "FR") } else { ("en", "US") }
}

/// État pour l'interface : client OAuth réglé, compte connecté, bloqueur.
pub fn status() -> Value {
    let a = auth();
    json!({
        "configured": configured(),
        "builtIn": !DEFAULT_CLIENT_ID.is_empty(),
        "signedIn": a.get("refreshToken").and_then(Value::as_str).is_some_and(|t| !t.is_empty()),
        "name": a.get("name").cloned().unwrap_or(Value::Null),
        "expired": a.get("expired").and_then(Value::as_bool).unwrap_or(false),
        "adblock": adblock(),
        "hideShorts": hide_shorts(),
        "sponsorBlock": !sponsor_categories().is_empty(),
    })
}

fn error(detail: impl Into<String>) -> AppError {
    let detail = detail.into();
    AppError::with_message("youtube.error", json!({ "detail": detail.clone() }), detail)
}

fn encode<K: AsRef<str>, V: AsRef<str>>(params: &[(K, V)]) -> String {
    params.iter().map(|(k, v)| format!("{}={}", urlencoding::encode(k.as_ref()), urlencoding::encode(v.as_ref()))).collect::<Vec<_>>().join("&")
}

async fn form(url: &str, params: &[(&str, &str)]) -> Result<(reqwest::StatusCode, Value)> {
    let response = api::client()
        .post(url)
        .header(reqwest::header::CONTENT_TYPE, "application/x-www-form-urlencoded")
        .body(encode(params))
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| error(e.to_string()))?;
    let status = response.status();
    let body = response.json::<Value>().await.unwrap_or(Value::Null);
    Ok((status, body))
}

// ---------------------------------------------------------------------------
// Connexion (code d'appareil de Google)
// ---------------------------------------------------------------------------

/// Début de la connexion : code à saisir sur google.com/device (téléphone, PC).
pub async fn login_start() -> Result<Value> {
    if !configured() {
        return Err(AppError::new("youtube.noClient", json!({})));
    }
    let (status, body) = form(DEVICE_URL, &[("client_id", &client_id()), ("scope", SCOPE)]).await?;
    if !status.is_success() {
        return Err(error(format!("{} {}", status.as_u16(), body["error"].as_str().unwrap_or(""))));
    }
    *DEVICE.lock().unwrap() = body["device_code"].as_str().map(String::from);
    let uri = body["verification_url"].as_str().or(body["verification_uri"].as_str()).unwrap_or("https://www.google.com/device");
    Ok(json!({
        "userCode": body["user_code"],
        "uri": uri,
        "qr": crate::account::qr_svg(uri),
        "interval": body["interval"].as_u64().unwrap_or(5),
        "expiresIn": body["expires_in"].as_u64().unwrap_or(1800),
    }))
}

/// Code validé ? { pending: true } tant que l'utilisateur ne l'a pas saisi, sinon l'état connecté.
pub async fn login_poll() -> Result<Value> {
    let Some(device) = DEVICE.lock().unwrap().clone() else {
        return Err(AppError::new("youtube.loginExpired", json!({})));
    };
    let (status, body) = form(
        TOKEN_URL,
        &[("client_id", &client_id()), ("client_secret", &client_secret()), ("device_code", &device), ("grant_type", "urn:ietf:params:oauth:grant-type:device_code")],
    )
    .await?;
    if !status.is_success() {
        let code = body["error"].as_str().unwrap_or("");
        if code == "authorization_pending" || code == "slow_down" {
            return Ok(json!({ "pending": true }));
        }
        *DEVICE.lock().unwrap() = None;
        if code == "expired_token" {
            return Err(AppError::new("youtube.loginExpired", json!({})));
        }
        if code == "access_denied" {
            return Err(AppError::new("youtube.loginDenied", json!({})));
        }
        return Err(error(format!("{} {code}", status.as_u16())));
    }
    *DEVICE.lock().unwrap() = None;
    save_tokens(&body, json!({}));
    // Nom de la chaîne du compte, affiché dans l'interface.
    let me = data_api("channels", &[("part", "snippet".into()), ("mine", "true".into())]).await.unwrap_or(Value::Null);
    let name = me["items"][0]["snippet"]["title"].clone();
    save_tokens(&Value::Null, json!({ "name": name }));
    *SUBSCRIPTIONS.lock().unwrap() = None;
    *FEED.lock().unwrap() = None;
    Ok(crate::youtube::status())
}

fn now() -> u64 {
    std::time::SystemTime::now().duration_since(std::time::UNIX_EPOCH).map(|d| d.as_secs()).unwrap_or(0)
}

/// Jetons reçus de Google ([tokens] : réponse de /token) et champs du compte ([extra]) enregistrés.
fn save_tokens(tokens: &Value, extra: Value) {
    let mut a = match auth() {
        Value::Object(map) => map,
        _ => serde_json::Map::new(),
    };
    if let Some(t) = tokens.get("access_token") {
        a.remove("expired");
        a.insert("accessToken".into(), t.clone());
        a.insert("expiresAt".into(), json!(now() + tokens["expires_in"].as_u64().unwrap_or(3600)));
    }
    if let Some(t) = tokens.get("refresh_token") {
        a.insert("refreshToken".into(), t.clone());
    }
    if let Value::Object(extra) = extra {
        a.extend(extra);
    }
    settings::save(json!({ "youtubeAuth": Value::Object(a) }));
}

pub async fn logout() -> Value {
    let token = auth()["refreshToken"].as_str().unwrap_or("").to_string();
    if !token.is_empty() {
        let _ = form(REVOKE_URL, &[("token", &token)]).await;
    }
    settings::save(json!({ "youtubeAuth": null }));
    *SUBSCRIPTIONS.lock().unwrap() = None;
    *FEED.lock().unwrap() = None;
    status()
}

/// Jeton d'accès valide (renouvelé s'il expire dans moins d'une minute).
async fn access_token(force_refresh: bool) -> Result<String> {
    let a = auth();
    let token = a["accessToken"].as_str().unwrap_or("").to_string();
    if !force_refresh && !token.is_empty() && a["expiresAt"].as_u64().unwrap_or(0) > now() + 60 {
        return Ok(token);
    }
    let refresh = a["refreshToken"].as_str().unwrap_or("").to_string();
    if refresh.is_empty() {
        return Err(AppError::new("youtube.signedOut", json!({})));
    }
    let (status, body) = form(TOKEN_URL, &[("client_id", &client_id()), ("client_secret", &client_secret()), ("grant_type", "refresh_token"), ("refresh_token", &refresh)]).await?;
    if !status.is_success() {
        // Accès retiré, ou jeton d'une application Google en mode « test » (valable 7 jours) :
        // déconnecté, « expired » gardé pour rouvrir tout de suite la fenêtre de connexion.
        if body["error"].as_str() == Some("invalid_grant") {
            settings::save(json!({ "youtubeAuth": { "expired": true } }));
            return Err(AppError::new("youtube.signedOut", json!({})));
        }
        return Err(error(format!("{} {}", status.as_u16(), body["error"].as_str().unwrap_or(""))));
    }
    save_tokens(&body, json!({}));
    Ok(body["access_token"].as_str().unwrap_or("").to_string())
}

/// Appel de l'API YouTube Data avec le jeton du compte (renouvelé une fois s'il est refusé).
async fn data_api(path: &str, query: &[(&str, String)]) -> Result<Value> {
    for attempt in 0..2 {
        let token = access_token(attempt == 1).await?;
        let response = api::client()
            .get(format!("{DATA_API}/{path}?{}", encode(query)))
            .bearer_auth(&token)
            .timeout(Duration::from_secs(15))
            .send()
            .await
            .map_err(|e| error(e.to_string()))?;
        let status = response.status();
        if status == reqwest::StatusCode::UNAUTHORIZED && attempt == 0 {
            continue;
        }
        let body = response.json::<Value>().await.unwrap_or(Value::Null);
        if !status.is_success() {
            let reason = body["error"]["errors"][0]["reason"].as_str().unwrap_or("");
            if reason == "quotaExceeded" {
                return Err(AppError::new("youtube.quota", json!({})));
            }
            return Err(error(format!("{} {}", status.as_u16(), body["error"]["message"].as_str().unwrap_or(reason))));
        }
        return Ok(body);
    }
    Err(AppError::new("youtube.signedOut", json!({})))
}

// ---------------------------------------------------------------------------
// Listes de vidéos : { id, title, channel, channelId, thumb, duration, seconds, views, published, live, short }
// ---------------------------------------------------------------------------

/// « PT1H2M3S » -> secondes.
fn iso_seconds(text: &str) -> Option<u64> {
    let rest = text.strip_prefix('P')?;
    let (days, time) = match rest.split_once('T') {
        Some((d, t)) => (d, t),
        None => (rest, ""),
    };
    let mut total = 0u64;
    let mut number = String::new();
    for (part, units) in [(days, [('D', 86400u64), ('W', 604800), ('Y', 0)]), (time, [('H', 3600), ('M', 60), ('S', 1)])] {
        for c in part.chars() {
            if c.is_ascii_digit() {
                number.push(c);
            } else {
                let unit = units.iter().find(|(u, _)| *u == c).map(|(_, s)| *s).unwrap_or(0);
                total += number.parse::<u64>().unwrap_or(0) * unit;
                number.clear();
            }
        }
    }
    Some(total)
}

/// Secondes -> « 1:02:03 » ou « 2:03 ».
fn clock(seconds: u64) -> String {
    let (h, m, s) = (seconds / 3600, seconds / 60 % 60, seconds % 60);
    if h > 0 { format!("{h}:{m:02}:{s:02}") } else { format!("{m}:{s:02}") }
}

/// « 1:02:03 » -> secondes.
fn clock_seconds(text: &str) -> Option<u64> {
    let mut total = 0u64;
    for part in text.trim().split(':') {
        total = total * 60 + part.parse::<u64>().ok()?;
    }
    Some(total)
}

/// Meilleure miniature d'une liste { url, width } (la plus grande).
fn best_thumb(list: &Value) -> String {
    let mut best = ("", 0u64);
    for t in list.as_array().into_iter().flatten() {
        let w = t["width"].as_u64().unwrap_or(1);
        if let Some(url) = t["url"].as_str() {
            if w >= best.1 {
                best = (url, w);
            }
        }
    }
    let url = best.0;
    if url.starts_with("//") { format!("https:{url}") } else { url.to_string() }
}

/// Vidéo de l'API Data (videos.list : snippet, contentDetails, statistics).
fn from_data_api(v: &Value) -> Value {
    let id = v["id"].as_str().map(String::from).or_else(|| v["id"]["videoId"].as_str().map(String::from)).unwrap_or_default();
    let sn = &v["snippet"];
    let seconds = v["contentDetails"]["duration"].as_str().and_then(iso_seconds);
    let thumbs = &sn["thumbnails"];
    let thumb = ["maxres", "standard", "high", "medium", "default"].iter().find_map(|k| thumbs[*k]["url"].as_str()).unwrap_or("").to_string();
    let live = sn["liveBroadcastContent"].as_str() == Some("live");
    json!({
        "id": id,
        "title": sn["title"],
        "channel": sn["channelTitle"],
        "channelId": sn["channelId"],
        "thumb": thumb,
        "seconds": seconds,
        "duration": seconds.filter(|s| *s > 0).map(clock),
        "views": v["statistics"]["viewCount"].as_str().and_then(|n| n.parse::<u64>().ok()),
        "published": sn["publishedAt"],
        "live": live,
        "short": !live && seconds.is_some_and(|s| s > 0 && s <= 60),
    })
}

/// Shorts retirés si le réglage le demande.
fn filter_shorts(list: Vec<Value>) -> Value {
    let hide = hide_shorts();
    Value::Array(list.into_iter().filter(|v| !(hide && v["short"].as_bool() == Some(true)) && v["id"].as_str().is_some_and(|i| !i.is_empty())).collect())
}

/// Vidéos les plus regardées du pays ([category] : « 20 » pour les jeux vidéo, vide : toutes).
pub async fn popular(category: &str) -> Result<Value> {
    let (_, region) = locale();
    let mut query = vec![("part", "snippet,contentDetails,statistics".to_string()), ("chart", "mostPopular".into()), ("regionCode", region.into()), ("maxResults", "40".into())];
    if !category.is_empty() {
        query.push(("videoCategoryId", category.to_string()));
    }
    let body = match data_api("videos", &query).await {
        Ok(body) => body,
        // Catégorie sans classement dans ce pays : liste vide.
        Err(e) if !category.is_empty() && !e.is("youtube.signedOut") && !e.is("youtube.quota") => return Ok(json!([])),
        Err(e) => return Err(e),
    };
    Ok(filter_shorts(body["items"].as_array().into_iter().flatten().map(from_data_api).collect()))
}

/// Vidéos aimées du compte.
pub async fn liked() -> Result<Value> {
    let body = data_api("videos", &[("part", "snippet,contentDetails,statistics".into()), ("myRating", "like".into()), ("maxResults", "40".into())]).await?;
    Ok(filter_shorts(body["items"].as_array().into_iter().flatten().map(from_data_api).collect()))
}

/// Chaînes suivies (abonnements du compte, 1 unité par page de 50), gardées 1 h.
pub async fn subscriptions() -> Result<Value> {
    if let Some((at, list)) = SUBSCRIPTIONS.lock().unwrap().as_ref() {
        if at.elapsed() < Duration::from_secs(3600) {
            return Ok(list.clone());
        }
    }
    let mut channels = Vec::new();
    let mut page = String::new();
    for _ in 0..10 {
        let mut query = vec![("part", "snippet".to_string()), ("mine", "true".into()), ("maxResults", "50".into()), ("order", "relevance".into())];
        if !page.is_empty() {
            query.push(("pageToken", page.clone()));
        }
        let body = data_api("subscriptions", &query).await?;
        for item in body["items"].as_array().into_iter().flatten() {
            let sn = &item["snippet"];
            channels.push(json!({
                "id": sn["resourceId"]["channelId"],
                "title": sn["title"],
                "thumb": sn["thumbnails"]["medium"]["url"].as_str().or(sn["thumbnails"]["default"]["url"].as_str()).unwrap_or(""),
            }));
        }
        match body["nextPageToken"].as_str() {
            Some(next) => page = next.to_string(),
            None => break,
        }
    }
    let list = Value::Array(channels);
    *SUBSCRIPTIONS.lock().unwrap() = Some((Instant::now(), list.clone()));
    Ok(list)
}

/// Texte entre [open] et [close] dans [text] (premier trouvé).
fn between<'a>(text: &'a str, open: &str, close: &str) -> Option<&'a str> {
    let start = text.find(open)? + open.len();
    let end = text[start..].find(close)? + start;
    Some(&text[start..end])
}

fn attr<'a>(tag: &'a str, name: &str) -> Option<&'a str> {
    between(tag, &format!("{name}=\""), "\"")
}

fn unescape(text: &str) -> String {
    text.replace("&lt;", "<").replace("&gt;", ">").replace("&quot;", "\"").replace("&#39;", "'").replace("&apos;", "'").replace("&amp;", "&")
}

/// Vidéos du flux RSS d'une chaîne (15 dernières).
fn parse_feed(xml: &str) -> Vec<Value> {
    let mut list = Vec::new();
    for entry in xml.split("<entry>").skip(1) {
        let Some(id) = between(entry, "<yt:videoId>", "</yt:videoId>") else { continue };
        let link = between(entry, "<link ", ">").and_then(|l| attr(l, "href")).unwrap_or("");
        let thumb = between(entry, "<media:thumbnail ", ">").and_then(|t| attr(t, "url")).unwrap_or("").replace("hqdefault", "mqdefault");
        let views = between(entry, "<media:statistics ", ">").and_then(|s| attr(s, "views")).and_then(|n| n.parse::<u64>().ok());
        list.push(json!({
            "id": id,
            "title": unescape(between(entry, "<title>", "</title>").unwrap_or("")),
            "channel": unescape(between(entry, "<name>", "</name>").unwrap_or("")),
            "channelId": between(entry, "<yt:channelId>", "</yt:channelId>").unwrap_or(""),
            "thumb": thumb,
            "views": views,
            "published": between(entry, "<published>", "</published>").unwrap_or(""),
            "live": false,
            "short": link.contains("/shorts/"),
        }));
    }
    list
}

async fn get_text(url: &str) -> Option<String> {
    let response = api::client().get(url).header(reqwest::header::USER_AGENT, USER_AGENT).timeout(Duration::from_secs(10)).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.text().await.ok()
}

/// Nouvelles vidéos des chaînes suivies (flux RSS, sans quota), les plus récentes d'abord ; gardées
/// 10 minutes sauf [force].
pub async fn feed(force: bool) -> Result<Value> {
    use futures_util::StreamExt;
    if !force {
        if let Some((at, list)) = FEED.lock().unwrap().as_ref() {
            if at.elapsed() < Duration::from_secs(600) {
                return Ok(list.clone());
            }
        }
    }
    let channels = subscriptions().await?;
    let ids: Vec<String> = channels.as_array().into_iter().flatten().filter_map(|c| c["id"].as_str().map(String::from)).collect();
    let mut videos: Vec<Value> = futures_util::stream::iter(ids)
        .map(|id| async move { get_text(&format!("https://www.youtube.com/feeds/videos.xml?channel_id={id}")).await.map(|xml| parse_feed(&xml)).unwrap_or_default() })
        .buffer_unordered(8)
        .collect::<Vec<_>>()
        .await
        .into_iter()
        .flatten()
        .collect();
    videos.sort_by(|a, b| b["published"].as_str().unwrap_or("").cmp(a["published"].as_str().unwrap_or("")));
    let list = match filter_shorts(videos) {
        Value::Array(mut list) => {
            list.truncate(80);
            Value::Array(list)
        }
        other => other,
    };
    *FEED.lock().unwrap() = Some((Instant::now(), list.clone()));
    Ok(list)
}

// ---------------------------------------------------------------------------
// Recherche (InnerTube, sans compte ni quota)
// ---------------------------------------------------------------------------

fn text_of(v: &Value) -> String {
    if let Some(s) = v["simpleText"].as_str() {
        return s.to_string();
    }
    if let Some(s) = v["content"].as_str() {
        return s.to_string();
    }
    v["runs"].as_array().into_iter().flatten().filter_map(|r| r["text"].as_str()).collect::<String>()
}

/// « 1 234 567 vues » -> 1234567 (nombre complet de « viewCountText »).
fn view_count(text: &str) -> Option<u64> {
    let digits: String = text.chars().filter(char::is_ascii_digit).collect();
    digits.parse().ok()
}

/// Vidéo d'un « videoRenderer » d'InnerTube.
fn from_renderer(r: &Value) -> Value {
    let url = r["navigationEndpoint"]["commandMetadata"]["webCommandMetadata"]["url"].as_str().unwrap_or("");
    let duration = text_of(&r["lengthText"]);
    let live = r["badges"].as_array().into_iter().flatten().any(|b| b["metadataBadgeRenderer"]["style"].as_str() == Some("BADGE_STYLE_TYPE_LIVE_NOW"));
    let views_text = text_of(&r["viewCountText"]);
    json!({
        "id": r["videoId"],
        "title": text_of(&r["title"]),
        "channel": text_of(&r["ownerText"]),
        "channelId": r["ownerText"]["runs"][0]["navigationEndpoint"]["browseEndpoint"]["browseId"],
        "thumb": best_thumb(&r["thumbnail"]["thumbnails"]),
        "seconds": clock_seconds(&duration),
        "duration": if duration.is_empty() { Value::Null } else { json!(duration) },
        "views": view_count(&views_text),
        "viewsText": text_of(&r["shortViewCountText"]),
        "publishedText": text_of(&r["publishedTimeText"]),
        "live": live,
        "short": url.contains("/shorts/"),
    })
}

/// « videoRenderer » de la réponse, dans l'ordre ; les étagères de Shorts sont passées.
fn collect_videos(v: &Value, out: &mut Vec<Value>) {
    match v {
        Value::Object(map) => {
            for (key, child) in map {
                match key.as_str() {
                    "videoRenderer" => out.push(from_renderer(child)),
                    "reelShelfRenderer" | "shortsLockupViewModel" | "adSlotRenderer" | "promotedSparklesWebRenderer" => {}
                    _ => collect_videos(child, out),
                }
            }
        }
        Value::Array(list) => {
            for child in list {
                collect_videos(child, out);
            }
        }
        _ => {}
    }
}

async fn innertube(endpoint: &str, body: Value) -> Result<Value> {
    let (hl, gl) = locale();
    let mut body = body;
    body["context"] = json!({ "client": { "clientName": "WEB", "clientVersion": WEB_VERSION, "hl": hl, "gl": gl } });
    let response = api::client()
        .post(format!("{INNERTUBE}/{endpoint}?prettyPrint=false"))
        .header(reqwest::header::USER_AGENT, USER_AGENT)
        .header("X-YouTube-Client-Name", "1")
        .header("X-YouTube-Client-Version", WEB_VERSION)
        .header(reqwest::header::ORIGIN, "https://www.youtube.com")
        .json(&body)
        .timeout(Duration::from_secs(15))
        .send()
        .await
        .map_err(|e| error(e.to_string()))?;
    let status = response.status();
    if !status.is_success() {
        return Err(error(format!("InnerTube {}", status.as_u16())));
    }
    response.json::<Value>().await.map_err(|e| error(e.to_string()))
}

/// Vidéos trouvées pour [query].
pub async fn search(query: &str) -> Result<Value> {
    let query = query.trim();
    if query.is_empty() {
        return Ok(json!([]));
    }
    // « EgIQAQ » : filtre « Vidéos » de la recherche.
    let body = innertube("search", json!({ "query": query, "params": "EgIQAQ==" })).await?;
    let mut out = Vec::new();
    collect_videos(&body["contents"], &mut out);
    Ok(filter_shorts(out))
}

/// Identifiant de vidéo (11 caractères) d'une adresse YouTube ou d'un identifiant seul.
pub fn video_id(input: &str) -> Option<String> {
    let text = input.trim();
    let valid = |id: &str| id.len() == 11 && id.chars().all(|c| c.is_ascii_alphanumeric() || c == '-' || c == '_');
    if valid(text) {
        return Some(text.to_string());
    }
    let after = |marker: &str| text.split_once(marker).map(|(_, rest)| rest.chars().take_while(|c| c.is_ascii_alphanumeric() || *c == '-' || *c == '_').collect::<String>());
    for marker in ["v=", "youtu.be/", "/shorts/", "/embed/", "/live/"] {
        if let Some(id) = after(marker) {
            if valid(&id) {
                return Some(id);
            }
        }
    }
    None
}

// ---------------------------------------------------------------------------
// Fenêtre du lecteur
// ---------------------------------------------------------------------------

/// Script injecté dans tous les cadres de la fenêtre ; n'agit que dans le lecteur intégré
/// (youtube.com/embed) : commandes de la page, pubs retirées si le bloqueur est actif.
const PLAYER: &str = include_str!("youtube_player.js");

pub fn player_script(adblock: bool) -> String {
    if adblock { PLAYER.replace("/*ADBLOCK*/false", "true") } else { PLAYER.to_string() }
}

/// Arguments de Chromium de la fenêtre : ceux de Tauri par défaut et lecture sans clic.
const BROWSER_ARGS: &str = "--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required";

/// Ouvre la vidéo [index] de [list] (vidéos de la rangée choisie, en carrousel) dans la fenêtre
/// YouTube ; une adresse ou un identifiant seul ([list] vide, [input]) est accepté.
pub async fn watch(app: tauri::AppHandle, input: &str, list: Vec<Value>, index: usize) -> Result<()> {
    use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};
    let (list, index) = if list.is_empty() {
        let Some(id) = video_id(input) else {
            return Err(AppError::new("youtube.badVideo", json!({})));
        };
        (vec![json!({ "id": id, "title": "" })], 0)
    } else {
        let index = index.min(list.len() - 1);
        (list, index)
    };
    let adblock = adblock();
    let mut args = BROWSER_ARGS.to_string();
    // Développement : outils de débogage de cette fenêtre sur le port ROMCLOUD_DEBUG_PORT + 2.
    if cfg!(debug_assertions) {
        if let Some(port) = std::env::var("ROMCLOUD_DEBUG_PORT").ok().and_then(|p| p.parse::<u16>().ok()) {
            args.push_str(&format!(" --remote-debugging-port={}", port + 2));
        }
    }
    let root = paths::user_data().join("youtube-webview");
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
        "list": list,
        "index": index,
        "adblock": adblock,
        "sponsor": sponsor_categories(),
        "enhance": enhance(),
        "language": settings::language(),
    });
    let title = list[index]["title"].as_str().filter(|t| !t.is_empty()).map(|t| format!("YouTube — {t}")).unwrap_or_else(|| "YouTube".into());
    if let Some(old) = app.get_webview_window(WINDOW) {
        if OPEN_ARGS.lock().unwrap().as_deref() == Some(key.as_str()) {
            // Mêmes arguments : la page est rechargée avec la nouvelle liste (lue par youtube.js).
            let config = serde_json::to_string(&config.to_string())?;
            old.eval(format!("sessionStorage.setItem('youtube', {config}); location.reload();")).map_err(|e| AppError::msg(e.to_string()))?;
            let _ = old.set_title(&title);
            let _ = old.set_focus();
            return Ok(());
        }
        // Bloqueur changé (script injecté à la création) : fenêtre recréée, une fois l'ancienne fermée.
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
    let window = WebviewWindowBuilder::new(&app, WINDOW, WebviewUrl::App("youtube.html".into()))
        .title(&title)
        .data_directory(root.join(name))
        .additional_browser_args(&args)
        // Lecteur intégré : page en HTTPS (https://tauri.localhost), donnée comme origine au lecteur.
        .use_https_scheme(true)
        .initialization_script(&format!("window.__YOUTUBE__ = {config};"))
        .inner_size(1280.0, 760.0)
        .min_inner_size(640.0, 360.0)
        .background_color(tauri::window::Color(0, 0, 0, 255))
        .fullscreen(console)
        .maximized(!console)
        .initialization_script_for_all_frames(player_script(adblock))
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
        let full = shell_mode::active() || !window.is_fullscreen().unwrap_or(false);
        let _ = window.set_fullscreen(full);
    }
}

/// Fenêtre YouTube fermée : l'interface reprend la main.
pub fn on_closed(app: &tauri::AppHandle) {
    use tauri::Manager;
    events::emit("youtube:closed", ());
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
    fn identifiants_de_video() {
        assert_eq!(video_id("dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(video_id("https://www.youtube.com/watch?v=dQw4w9WgXcQ&t=42").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(video_id("https://youtu.be/dQw4w9WgXcQ?si=x").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(video_id("https://youtube.com/shorts/dQw4w9WgXcQ").as_deref(), Some("dQw4w9WgXcQ"));
        assert_eq!(video_id("bonjour"), None);
    }

    #[test]
    fn durees() {
        assert_eq!(iso_seconds("PT1H2M3S"), Some(3723));
        assert_eq!(iso_seconds("PT45S"), Some(45));
        assert_eq!(iso_seconds("P1DT1M"), Some(86460));
        assert_eq!(clock(3723), "1:02:03");
        assert_eq!(clock(125), "2:05");
        assert_eq!(clock_seconds("1:02:03"), Some(3723));
    }

    #[test]
    fn flux_rss() {
        let xml = r#"<feed><entry><id>yt:video:abc</id><yt:videoId>abcdefghijk</yt:videoId><yt:channelId>UC1</yt:channelId>
            <title>Titre &amp; test</title><link rel="alternate" href="https://www.youtube.com/shorts/abcdefghijk"/>
            <author><name>Chaîne</name></author><published>2026-12-01T10:00:00+00:00</published>
            <media:group><media:thumbnail url="https://i1.ytimg.com/vi/abcdefghijk/hqdefault.jpg" width="480" height="360"/>
            <media:community><media:statistics views="1234"/></media:community></media:group></entry></feed>"#;
        let list = parse_feed(xml);
        assert_eq!(list.len(), 1);
        assert_eq!(list[0]["id"], "abcdefghijk");
        assert_eq!(list[0]["title"], "Titre & test");
        assert_eq!(list[0]["channel"], "Chaîne");
        assert_eq!(list[0]["short"], true);
        assert_eq!(list[0]["views"], 1234);
        assert_eq!(list[0]["thumb"], "https://i1.ytimg.com/vi/abcdefghijk/mqdefault.jpg");
    }

    #[test]
    fn script_lecteur() {
        assert!(player_script(true).contains("if (true) {"));
        assert!(player_script(false).contains("if (/*ADBLOCK*/false) {"));
    }
}
