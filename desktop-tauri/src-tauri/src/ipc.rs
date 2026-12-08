// Opérations demandées par l'interface : canaux « settings:get », « launcher:play »…, reçus par
// une seule commande et répartis ici. Le pont
// (bridge.js) renvoie à l'interface { ok, data } ou { ok: false, error }.
use crate::error::{AppError, Result};
use crate::{account, api, builtin, connectivity, downloads, keyboard, launcher, library, netplay, screencast, settings, shortcuts, updater};
use serde_json::{json, Value};
use tauri_plugin_dialog::DialogExt;

fn str_arg(args: &[Value], i: usize) -> String {
    args.get(i).and_then(Value::as_str).unwrap_or("").to_string()
}

fn arg(args: &[Value], i: usize) -> Value {
    args.get(i).cloned().unwrap_or(Value::Null)
}

fn list(args: &[Value], i: usize) -> Vec<Value> {
    args.get(i).and_then(Value::as_array).cloned().unwrap_or_default()
}

/// Boîte de dialogue de choix d'un fichier ([filters] : [{ name, extensions }]) ou d'un dossier.
async fn pick(app: tauri::AppHandle, filters: Value, folder: bool) -> Result<Value> {
    tokio::task::spawn_blocking(move || {
        let mut dialog = app.dialog().file();
        for f in filters.as_array().cloned().unwrap_or_default() {
            let extensions: Vec<String> = f["extensions"].as_array().cloned().unwrap_or_default().iter().filter_map(|e| e.as_str().map(String::from)).collect();
            let refs: Vec<&str> = extensions.iter().map(String::as_str).collect();
            dialog = dialog.add_filter(f["name"].as_str().unwrap_or(""), &refs);
        }
        let path = if folder { dialog.blocking_pick_folder() } else { dialog.blocking_pick_file() };
        path.and_then(|p| p.into_path().ok()).map(|p| json!(p.to_string_lossy())).unwrap_or(Value::Null)
    })
    .await
    .map_err(|e| AppError::msg(e.to_string()))
}

#[tauri::command]
pub async fn ipc(app: tauri::AppHandle, channel: String, args: Vec<Value>) -> std::result::Result<Value, AppError> {
    let a = &args;
    Ok(match channel.as_str() {
        // Barre de titre de la couleur du fond de l'écran affiché.
        "window:titleColor" => {
            use tauri::Manager;
            if let Some(window) = app.get_webview_window("main") {
                crate::title_bar::set_color(&window, &str_arg(a, 0))?;
            }
            Value::Null
        }
        "settings:get" => settings::view(),
        // Twitch : connexion, listes de l'API Helix, fenêtre du lecteur (voir twitch.rs).
        "twitch:status" => crate::twitch::status(),
        "twitch:loginStart" => crate::twitch::login_start().await?,
        "twitch:loginPoll" => crate::twitch::login_poll().await?,
        "twitch:logout" => crate::twitch::logout().await,
        "twitch:followed" => crate::twitch::followed().await?,
        "twitch:streams" => crate::twitch::streams(&str_arg(a, 0)).await?,
        "twitch:topGames" => crate::twitch::top_games().await?,
        "twitch:search" => crate::twitch::search(&str_arg(a, 0)).await?,
        // Pub d'entrée écoulée d'avance (voir twitch_warm.rs).
        "twitch:warm" => {
            let channels: Vec<String> = list(a, 0).iter().filter_map(Value::as_str).map(String::from).collect();
            crate::twitch_warm::warm(&channels)
        }
        "twitch:enhance" => {
            crate::twitch::set_enhance(&str_arg(a, 0));
            Value::Null
        }
        "twitch:warmed" => crate::twitch_warm::warmed(&str_arg(a, 0)),
        "twitch:watch" => {
            crate::twitch::watch(app.clone(), &str_arg(a, 0), &str_arg(a, 1)).await?;
            Value::Null
        }
        "twitch:close" => {
            crate::twitch::close(&app);
            Value::Null
        }
        "twitch:fullscreen" => {
            crate::twitch::toggle_fullscreen(&app);
            Value::Null
        }
        // YouTube : connexion Google, listes (API Data, flux RSS, recherche InnerTube), fenêtre du
        // lecteur (voir youtube.rs).
        "youtube:status" => crate::youtube::status(),
        "youtube:loginStart" => crate::youtube::login_start().await?,
        "youtube:loginPoll" => crate::youtube::login_poll().await?,
        "youtube:logout" => crate::youtube::logout().await,
        "youtube:feed" => crate::youtube::feed(arg(a, 0).as_bool().unwrap_or(false)).await?,
        "youtube:liked" => crate::youtube::liked().await?,
        "youtube:popular" => crate::youtube::popular(&str_arg(a, 0)).await?,
        "youtube:search" => crate::youtube::search(&str_arg(a, 0)).await?,
        "youtube:watch" => {
            crate::youtube::watch(app.clone(), &str_arg(a, 0), list(a, 1), arg(a, 2).as_u64().unwrap_or(0) as usize).await?;
            Value::Null
        }
        "youtube:enhance" => {
            crate::youtube::set_enhance(&str_arg(a, 0));
            Value::Null
        }
        "youtube:close" => {
            crate::youtube::close(&app);
            Value::Null
        }
        "youtube:fullscreen" => {
            crate::youtube::toggle_fullscreen(&app);
            Value::Null
        }
        "settings:save" => {
            settings::save(arg(a, 0));
            settings::view()
        }
        "api:test" => api::test(&str_arg(a, 0), &str_arg(a, 1)).await?,
        "api:systems" => api::systems().await?,
        "api:games" => api::games(&str_arg(a, 0)).await?,
        "api:cachedSystems" => api::cached_systems(),
        "api:cachedGames" => api::cached_games(&str_arg(a, 0)),
        "api:search" => api::search(&str_arg(a, 0)).await?,
        "library:downloadedGames" => json!(api::downloaded_games()),
        "library:refreshDownloaded" => json!(api::refresh_downloaded().await),
        "library:downloaded" => json!(library::downloaded_ids(&list(a, 0), &list(a, 1))),
        "library:folderStatus" => library::folder_status(&arg(a, 0), &arg(a, 1)),
        "library:path" => json!(library::file_for(&arg(a, 0), &arg(a, 1)).to_string_lossy()),
        // Jeu PC avec un désinstalleur : lancé, dossier effacé à la fin ; sinon fichiers supprimés.
        "library:remove" => {
            let uninstalling = launcher::uninstall(&arg(a, 0), &arg(a, 1))?;
            // Jeu plus sur le PC : son raccourci sur le bureau est retiré.
            shortcuts::remove(arg(a, 1)["id"].as_i64().unwrap_or(0));
            downloads::forget_finished(&arg(a, 1)["id"]);
            if !uninstalling {
                library::remove(&arg(a, 0), &arg(a, 1));
            }
            json!({ "uninstalling": uninstalling })
        }
        // Jeu PC : autre exécutable (prérequis : DirectX, Visual C++…).
        "library:runExtra" => {
            launcher::run_extra(&arg(a, 0), &arg(a, 1), &str_arg(a, 2))?;
            Value::Null
        }
        "library:systemsWithGames" => json!(library::systems_with_games(&list(a, 0))),
        "library:usage" => library::usage(&list(a, 0)),
        // Page du stockage : place par système et par catégorie, suppression des données d'un système.
        "storage:details" => {
            let systems = list(a, 0);
            tokio::task::spawn_blocking(move || crate::storage::details(&systems)).await.map_err(|e| AppError::msg(e.to_string()))?
        }
        "storage:clear" => {
            let (system, kinds, systems) = (arg(a, 0), list(a, 1), list(a, 2));
            json!(tokio::task::spawn_blocking(move || crate::storage::clear(&system, &kinds, &systems)).await.map_err(|e| AppError::msg(e.to_string()))?)
        }
        "connectivity:state" => connectivity::state(),
        "connectivity:check" => {
            connectivity::ping().await;
            connectivity::state()
        }
        // BIOS du système absents du PC (téléchargés avec le jeu si l'utilisateur le demande).
        "bios:missing" => json!(library::missing_bios(&arg(a, 0), api::bios(&arg(a, 0)).await)),
        "downloads:start" => {
            downloads::start(arg(a, 0), arg(a, 1), arg(a, 2)); // la progression arrive par « downloads:update »
            Value::Null
        }
        "downloads:cancel" => {
            downloads::cancel(&arg(a, 0));
            Value::Null
        }
        "downloads:pause" => {
            downloads::pause(&arg(a, 0));
            Value::Null
        }
        "downloads:resume" => {
            downloads::resume(&arg(a, 0));
            Value::Null
        }
        // Fichiers reçus supprimés : appelé hors du fil principal (gros dossier d'un jeu PC).
        "downloads:abandon" => {
            let id = arg(a, 0);
            tauri::async_runtime::spawn_blocking(move || downloads::abandon(&id));
            Value::Null
        }
        "downloads:dismiss" => {
            downloads::dismiss_error(&arg(a, 0));
            Value::Null
        }
        "downloads:states" => downloads::states(),
        "launcher:options" => launcher::options(&arg(a, 0)),
        "launcher:choose" => {
            launcher::choose(&str_arg(a, 0), &arg(a, 1), &arg(a, 2));
            Value::Null
        }
        "launcher:play" => {
            let result = launcher::play(&arg(a, 0), &arg(a, 1), &arg(a, 2)).await?;
            if let Err(e) = api::remember_played(&arg(a, 1)) {
                eprintln!("{e}"); // rangée des jeux téléchargés
            }
            result
        }
        "launcher:resumable" => json!(launcher::resumable(&arg(a, 0), &arg(a, 1))),
        "launcher:resumeCore" => json!(launcher::resume_core(&arg(a, 0), &arg(a, 1))),
        "launcher:resumeDiscs" => launcher::resume_discs(&arg(a, 0), &arg(a, 1)),
        "launcher:resumableIds" => json!(launcher::resumable_ids(&arg(a, 0), &list(a, 1))),
        "launcher:resumableOnline" => launcher::resumable_online(&arg(a, 0), &arg(a, 1)).await,
        "launcher:describe" => launcher::describe(&arg(a, 0), &arg(a, 1)),
        // Vita3K : procédure de la fiche du jeu, licence (zRIF) d'un .pkg.
        // Problèmes qui empêchent de jouer avec l'émulateur externe choisi (liste et fiche des jeux).
        "launcher:issues" => launcher::issues(&arg(a, 0), &arg(a, 1)),
        "launcher:vitaStatus" => launcher::vita_status(&arg(a, 0), &arg(a, 1)),
        "launcher:setVitaLicense" => crate::vita3k::set_license(&arg(a, 0), &str_arg(a, 1)),
        // Historique des états du moteur intégré (fiche du jeu).
        "states:list" => launcher::states(&arg(a, 0), &arg(a, 1)).await,
        "states:action" => launcher::state_action(&arg(a, 0), &arg(a, 1), &str_arg(a, 2), &arg(a, 3)).await?,
        // Moteur intégré arrêté sur une erreur : l'interface propose de réinitialiser le cœur.
        "player:resetCore" => {
            builtin::reset_core(&str_arg(a, 0), &str_arg(a, 1))?;
            Value::Null
        }
        "account:state" => account::state().await,
        "account:register" => account::register(&str_arg(a, 0), &str_arg(a, 1)).await?,
        "account:login" => account::login(&str_arg(a, 0), &str_arg(a, 1)).await?,
        "account:pairCreate" => account::pair_create().await?,
        "account:pairPoll" => account::pair_poll(&str_arg(a, 0), &str_arg(a, 1)).await?,
        "account:logout" => account::logout().await?,
        "account:setAvatar" => account::set_avatar(arg(a, 0)).await?,
        "account:playtime" => account::playtime().await,
        "account:stats" => account::stats().await,
        "account:favorites" => account::favorites().await,
        "account:setFavorite" => account::set_favorite(arg(a, 0), arg(a, 1).as_bool().unwrap_or(true)).await?,
        "account:uploadPending" => account::upload_pending().await,
        // Rapport d'erreur envoyé depuis les paramètres (description, journal du moteur).
        "account:sendReport" => account::send_report(&str_arg(a, 0), arg(a, 1).as_bool().unwrap_or(true)).await,
        "account:reportError" => {
            let report = arg(a, 0);
            let details = report.get("details").map(|d| d.as_str().map(String::from).unwrap_or_else(|| d.to_string()));
            account::report_error(report["context"].as_str().unwrap_or(""), report["message"].as_str().unwrap_or(""), details);
            Value::Null
        }
        "emulators:list" => launcher::list_emulators(),
        "netplay:peers" => netplay::peers(),
        "netplay:own" => netplay::own_state(),
        "netplay:capabilities" => json!(netplay::capable_systems(&list(a, 0))),
        "launcher:running" => json!(launcher::games_running()),
        "presence:activity" => {
            netplay::touch_activity();
            Value::Null
        }
        "lobby:list" => crate::lobby::list().await?,
        "lobby:create" => crate::lobby::create(&arg(a, 0)).await?,
        "lobby:join" => crate::lobby::join(&str_arg(a, 0), &arg(a, 1)).await?,
        "lobby:leave" => crate::lobby::leave(&str_arg(a, 0)).await?,
        "lobby:update" => crate::lobby::update(&str_arg(a, 0), &arg(a, 1)).await?,
        "lobby:status" => crate::lobby::status(&str_arg(a, 0), &str_arg(a, 1)).await?,
        "lobby:dissolve" => crate::lobby::dissolve(&str_arg(a, 0)).await?,
        "netplay:systemAllows" => json!(netplay::system_allows(&arg(a, 0))),
        "netplay:systemTogether" => netplay::system_together(&arg(a, 0)),
        "emulators:detect" => tokio::task::spawn_blocking(launcher::detect_emulators).await.map_err(|e| AppError::msg(e.to_string()))?,
        "emulators:setPath" => launcher::set_emulator_path(&str_arg(a, 0), &str_arg(a, 1))?,
        "emulators:setArgs" => launcher::set_emulator_args(&str_arg(a, 0), &str_arg(a, 1))?,
        "emulators:config" => crate::emulator_config::read(&str_arg(a, 0))?,
        "emulators:saveConfig" => crate::emulator_config::write(&str_arg(a, 0), &arg(a, 1))?,
        // Dernière version d'un émulateur (Eden) : vérifiée puis installée à la place de l'actuelle.
        "emulators:checkUpdate" => crate::emulator_updates::check(&str_arg(a, 0)).await?,
        // Dossier d'installation choisi (première installation), sinon celui de l'actuelle.
        "emulators:update" => crate::emulator_updates::install(&str_arg(a, 0), arg(a, 1).as_str()).await?,
        "emulators:launch" => {
            launcher::launch_emulator(&str_arg(a, 0))?;
            Value::Null
        }
        "dialog:pickFile" => pick(app, arg(a, 0), false).await?,
        "dialog:pickFolder" => pick(app, Value::Null, true).await?,
        "shell:showItem" => {
            let _ = tauri_plugin_opener::reveal_item_in_dir(str_arg(a, 0));
            Value::Null
        }
        "shell:openExternal" => {
            let _ = tauri_plugin_opener::open_url(str_arg(a, 0), None::<&str>);
            Value::Null
        }
        // Manettes du moteur intégré (fiche du jeu) : service du système, commandes, arrêt.
        "pads:start" => {
            crate::pads::start(&arg(a, 0), &str_arg(a, 1), &str_arg(a, 2))?;
            Value::Null
        }
        "pads:command" => {
            crate::pads::command(&str_arg(a, 0))?;
            Value::Null
        }
        // Profil de manettes propre à un jeu : (système, fichier du jeu) ; activé ou retiré.
        "pads:gameProfile" => json!(builtin::game_pads(&str_arg(a, 0), &str_arg(a, 1))),
        "pads:setGameProfile" => json!(builtin::set_game_pads(&str_arg(a, 0), &str_arg(a, 1), arg(a, 2).as_bool().unwrap_or(false))?),
        "pads:stop" => {
            crate::pads::stop();
            Value::Null
        }
        "keyboard:layout" => keyboard::layout(builtin::load_keys()),
        "keyboard:save" => builtin::save_keys(&arg(a, 0))?,
        // Mode console : RomCloud à la place du bureau Windows (voir shell_mode.rs).
        "shellMode:state" => crate::shell_mode::state(),
        "shellMode:setEnabled" => crate::shell_mode::set_enabled(arg(a, 0).as_bool().unwrap_or(false))?,
        "shellMode:status" => crate::shell_mode::status(),
        "shellMode:applyZoom" => {
            crate::shell_mode::reapply_zoom();
            Value::Null
        }
        "shellMode:power" => {
            crate::shell_mode::power(&str_arg(a, 0))?;
            Value::Null
        }
        // Son, Wi-Fi et Bluetooth du PC, depuis les paramètres du mode console.
        "sound:state" => crate::sound::state().await?,
        "sound:setVolume" => crate::sound::set_volume(arg(a, 0).as_f64().unwrap_or(0.0)).await?,
        "sound:setMute" => crate::sound::set_mute(arg(a, 0).as_bool().unwrap_or(false)).await?,
        "sound:setOutput" => crate::sound::set_output(str_arg(a, 0)).await?,
        "wifi:state" => crate::wifi::state(arg(a, 0).as_bool().unwrap_or(false)).await?,
        "wifi:connect" => crate::wifi::connect(str_arg(a, 0), arg(a, 1).as_str().map(String::from)).await?,
        "wifi:disconnect" => crate::wifi::disconnect().await?,
        "wifi:forget" => crate::wifi::forget(str_arg(a, 0)).await?,
        "bluetooth:state" => crate::bluetooth::state().await?,
        "bluetooth:setRadio" => crate::bluetooth::set_radio(arg(a, 0).as_bool().unwrap_or(true)).await?,
        "bluetooth:scan" => crate::bluetooth::scan().await?,
        "bluetooth:pair" => crate::bluetooth::pair(str_arg(a, 0)).await?,
        "bluetooth:unpair" => crate::bluetooth::unpair(str_arg(a, 0)).await?,
        // Mise à jour de Windows, depuis les paramètres du mode console (voir win_update.rs).
        // Écrans, ouverture de session automatique, fenêtres et menu du jeu (mode console).
        "display:state" => crate::display::state().await?,
        "display:setMode" => crate::display::set_mode(arg(a, 0)).await?,
        "display:revert" => crate::display::revert(str_arg(a, 0)).await?,
        "display:setPrimary" => crate::display::set_primary(str_arg(a, 0)).await?,
        "display:setScale" => crate::display::set_scale(str_arg(a, 0), arg(a, 1).as_u64().unwrap_or(100) as u32).await?,
        "display:setTopology" => crate::display::set_topology(str_arg(a, 0)).await?,
        "autologon:state" => crate::autologon::state(),
        "autologon:enable" => crate::autologon::enable(str_arg(a, 0)).await?,
        "autologon:disable" => crate::autologon::disable().await?,
        "console:windows" => crate::console::windows(),
        "console:focusWindow" => crate::console::focus_window(arg(a, 0).as_i64().unwrap_or(0))?,
        "console:closeWindow" => {
            let id = arg(a, 0).as_i64().unwrap_or(0);
            tokio::task::spawn_blocking(move || crate::console::close_window(id)).await.map_err(|e| AppError::msg(e.to_string()))??
        }
        "console:resumeGame" => crate::console::resume_game()?,
        "console:quitGame" => crate::console::quit_game()?,
        "console:gameBar" => json!(crate::console::guide_opens_game_bar()),
        "console:padVendors" => crate::console::xinput_vendors(),
        "console:setGameBar" => crate::console::set_guide_opens_game_bar(arg(a, 0).as_bool().unwrap_or(true))?,
        "files:list" => {
            let path = str_arg(a, 0);
            tokio::task::spawn_blocking(move || crate::files::list(&path)).await.map_err(|e| AppError::msg(e.to_string()))??
        }
        "winUpdate:status" => crate::win_update::status(arg(a, 0).as_bool().unwrap_or(true)).await?,
        "winUpdate:install" => crate::win_update::install().await?,
        "app:version" => json!(account::version()),
        "shortcut:create" => shortcuts::create(&arg(a, 0)).await?,
        "shortcut:pending" => shortcuts::take_pending(),
        "shortcut:exists" => json!(shortcuts::exists(arg(a, 0).as_i64().unwrap_or(0))),
        "shortcut:remove" => {
            shortcuts::remove(arg(a, 0).as_i64().unwrap_or(0));
            Value::Null
        }
        // Diffusion de l'écran sur un Chromecast.
        "cast:discover" => crate::cast::discover().await,
        "cast:start" => screencast::start(arg(a, 0)).await?,
        "cast:stop" => {
            screencast::stop().await;
            Value::Null
        }
        "cast:state" => screencast::state().await,
        "cast:captureError" => {
            screencast::capture_error(&str_arg(a, 0)).await;
            Value::Null
        }
        // Mise à jour : vérifiée au chargement de l'interface ; installation sur confirmation.
        "update:check" => updater::check().await,
        "update:status" => updater::status().await,
        "update:install" => {
            updater::install().await?;
            Value::Null
        }
        other => return Err(AppError::msg(format!("canal inconnu : {other}"))),
    })
}

/// Morceau du flux WebM de la diffusion sur un Chromecast (corps binaire de la requête).
#[tauri::command]
pub async fn cast_chunk(request: tauri::ipc::Request<'_>) -> std::result::Result<(), AppError> {
    if let tauri::ipc::InvokeBody::Raw(bytes) = request.body() {
        screencast::chunk(bytes.clone()).await;
    }
    Ok(())
}
