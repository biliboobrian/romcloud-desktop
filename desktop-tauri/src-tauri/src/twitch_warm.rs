// Directs « préchauffés » : pub d'entrée écoulée avant le clic (blocage des pubs activé).
//
// Twitch insère une pub d'entrée (PREROLL, 20 à 45 s) au début de chaque nouvelle session de
// lecture, quel que soit le type de lecteur ; elle démarre à la première lecture de la liste de
// lecture de la session et s'écoule en temps réel, même si personne ne la regarde. Ce module ouvre
// en avance une session pour les directs proposés (chaînes suivies, directs populaires, carrousel) :
// jeton de lecture, liste des qualités (usher), une lecture de la liste la plus légère pour lancer
// la pub, puis une relecture régulière jusqu'au direct. Au clic, vaft (vendor/vaft, modifié) donne
// au lecteur la liste des qualités de cette session au lieu d'en ouvrir une neuve : le direct
// commence sans pub d'entrée. Une session est renouvelée (en recouvrement) avant l'expiration de
// son jeton, et oubliée quand le direct n'est plus proposé.
use crate::api;
use serde_json::{json, Value};
use std::collections::HashMap;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;
use std::time::{Duration, Instant};

/// Identifiant client du site de Twitch (celui du lecteur intégré, comme vaft).
const WEB_CLIENT_ID: &str = "kimne78kx3ncx6brgo4mv6wki5h1ko";
const PLAYBACK_HASH: &str = "ed230aa1e33e07eebb8928504583da78a5173989fadfb1ac94be06a04f3cdbe9";
/// Directs préchauffés au plus.
const MAX: usize = 24;
/// Session renouvelée après ce délai (jeton de Twitch valable une vingtaine de minutes).
const RENEW_AFTER: Duration = Duration::from_secs(10 * 60);
/// Direct oublié s'il n'est plus proposé depuis ce délai.
const FORGET_AFTER: Duration = Duration::from_secs(5 * 60);
/// Relecture des listes (pub en cours, session gardée active).
const TICK: Duration = Duration::from_secs(8);

struct Session {
    /// Liste des qualités (usher), donnée telle quelle au lecteur.
    encodings: String,
    /// Liste de lecture de la qualité la plus légère, relue pour suivre la pub.
    probe: String,
    created: Instant,
    /// Plus de pub dans la liste : le direct commence aussitôt.
    ready: bool,
}

struct Entry {
    current: Option<Session>,
    /// Session de remplacement préparée avant l'expiration de [current].
    next: Option<Session>,
    wanted: Instant,
}

static WARM: Mutex<Option<HashMap<String, Entry>>> = Mutex::new(None);
static RUNNING: AtomicBool = AtomicBool::new(false);

fn with<R>(f: impl FnOnce(&mut HashMap<String, Entry>) -> R) -> R {
    let mut guard = WARM.lock().unwrap();
    f(guard.get_or_insert_with(HashMap::new))
}

/// Directs proposés à l'écran : préchauffés (les premiers d'abord, [MAX] au plus).
pub fn warm(channels: &[String]) -> Value {
    let now = Instant::now();
    let added = with(|map| {
        let mut added = 0;
        for name in channels.iter().filter_map(|c| crate::twitch::channel_name(c)) {
            if let Some(entry) = map.get_mut(&name) {
                entry.wanted = now;
            } else if map.len() < MAX {
                map.insert(name, Entry { current: None, next: None, wanted: now });
                added += 1;
            }
        }
        added
    });
    if !RUNNING.swap(true, Ordering::SeqCst) {
        tauri::async_runtime::spawn(run());
    }
    json!({ "added": added })
}

/// Liste des qualités d'une session préchauffée sans pub d'entrée en cours, sinon null.
pub fn warmed(channel: &str) -> Value {
    let Some(name) = crate::twitch::channel_name(channel) else { return Value::Null };
    with(|map| {
        let entry = map.get(&name)?;
        [&entry.next, &entry.current]
            .into_iter()
            .flatten()
            .find(|s| s.ready && s.created.elapsed() < RENEW_AFTER + Duration::from_secs(5 * 60))
            .map(|s| Value::String(s.encodings.clone()))
    })
    .unwrap_or(Value::Null)
}

/// Pub (segment hors direct ou marque de pub) dans une liste de lecture ?
fn has_ad(playlist: &str) -> bool {
    playlist.contains("stitched") || playlist.lines().any(|l| l.starts_with("#EXTINF") && !l.contains(",live"))
}

async fn get_text(request: reqwest::RequestBuilder) -> Option<String> {
    let response = request.timeout(Duration::from_secs(10)).send().await.ok()?;
    if !response.status().is_success() {
        return None;
    }
    response.text().await.ok()
}

/// Nouvelle session pour [channel] : jeton, liste des qualités, première lecture (pub lancée).
async fn open(channel: &str) -> Option<Session> {
    let device = hex::encode(rand::random::<[u8; 16]>());
    let body = json!({
        "operationName": "PlaybackAccessToken",
        "variables": { "isLive": true, "login": channel, "isVod": false, "vodID": "", "playerType": "embed", "platform": "web" },
        "extensions": { "persistedQuery": { "version": 1, "sha256Hash": PLAYBACK_HASH } },
    });
    let text = get_text(
        api::client()
            .post("https://gql.twitch.tv/gql")
            .header("Client-ID", WEB_CLIENT_ID)
            .header("X-Device-Id", &device)
            .json(&body),
    )
    .await?;
    let token: Value = serde_json::from_str(&text).ok()?;
    let token = &token["data"]["streamPlaybackAccessToken"];
    let (value, signature) = (token["value"].as_str()?, token["signature"].as_str()?);
    let query = [
        ("allow_source", "true"),
        ("fast_bread", "true"),
        ("platform", "web"),
        ("player_backend", "mediaplayer"),
        ("playlist_include_framerate", "true"),
        ("supported_codecs", "av1,h264"),
        ("sig", signature),
        ("token", value),
    ]
    .iter()
    .map(|(k, v)| format!("{k}={}", urlencoding::encode(v)))
    .collect::<Vec<_>>()
    .join("&");
    let encodings = get_text(api::client().get(format!("https://usher.ttvnw.net/api/channel/hls/{channel}.m3u8?{query}"))).await?;
    let probe = encodings.lines().filter(|l| l.starts_with("https://") && l.trim_end().ends_with(".m3u8")).last()?.trim().to_string();
    let first = get_text(api::client().get(&probe)).await?;
    Some(Session { encodings, probe, created: Instant::now(), ready: !has_ad(&first) })
}

/// Pub terminée ? (relecture de la liste la plus légère ; None si la session ne répond plus).
async fn check(probe: &str) -> Option<bool> {
    get_text(api::client().get(probe)).await.map(|p| !has_ad(&p))
}

/// Boucle de fond : ouvre, suit, renouvelle et oublie les sessions ; s'arrête sans direct proposé.
async fn run() {
    loop {
        // Travail de ce tour, décidé sous le verrou, fait sans lui (requêtes réseau).
        let mut to_open: Vec<(String, bool)> = Vec::new(); // (chaîne, remplacement)
        let mut to_check: Vec<(String, bool, String)> = Vec::new(); // (chaîne, remplacement, liste)
        let empty = with(|map| {
            map.retain(|_, e| e.wanted.elapsed() < FORGET_AFTER);
            for (name, e) in map.iter() {
                match &e.current {
                    None => to_open.push((name.clone(), false)),
                    Some(s) => {
                        if !s.ready || s.created.elapsed() < RENEW_AFTER {
                            to_check.push((name.clone(), false, s.probe.clone()));
                        }
                        if s.created.elapsed() >= RENEW_AFTER {
                            match &e.next {
                                None => to_open.push((name.clone(), true)),
                                Some(n) => to_check.push((name.clone(), true, n.probe.clone())),
                            }
                        }
                    }
                }
            }
            map.is_empty()
        });
        if empty {
            RUNNING.store(false, Ordering::SeqCst);
            // Direct proposé entre-temps : la boucle reprend.
            if with(|map| map.is_empty()) || RUNNING.swap(true, Ordering::SeqCst) {
                return;
            }
            continue;
        }
        for (name, replacement) in to_open {
            let session = open(&name).await;
            with(|map| {
                if let Some(e) = map.get_mut(&name) {
                    if replacement { e.next = session } else { e.current = session }
                }
            });
        }
        for (name, replacement, probe) in to_check {
            let state = check(&probe).await;
            with(|map| {
                let Some(e) = map.get_mut(&name) else { return };
                let slot = if replacement { &mut e.next } else { &mut e.current };
                match state {
                    // Session expirée ou direct terminé : rouverte au prochain tour.
                    None => *slot = None,
                    Some(ready) => {
                        if let Some(s) = slot.as_mut() {
                            s.ready = ready;
                        }
                    }
                }
                // Remplaçante prête : elle devient la session du direct.
                if e.next.as_ref().is_some_and(|n| n.ready) {
                    e.current = e.next.take();
                }
            });
        }
        tokio::time::sleep(TICK).await;
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn pub_dans_la_liste() {
        let live = "#EXTM3U\n#EXTINF:2.000,live\nhttps://a/1.ts\n#EXTINF:2.000,live\nhttps://a/2.ts\n";
        let ad = "#EXTM3U\n#EXT-X-DATERANGE:CLASS=\"twitch-stitched-ad\"\n#EXTINF:2.000,Amazon\nhttps://a/ad.ts\n";
        let mixed = "#EXTM3U\n#EXTINF:2.000,Amazon\nhttps://a/ad.ts\n#EXTINF:2.000,live\nhttps://a/1.ts\n";
        assert!(!has_ad(live));
        assert!(has_ad(ad));
        assert!(has_ad(mixed));
    }
}
