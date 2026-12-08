// RomCloud pour Windows (Tauri) : interface de desktop/src/renderer affichée par WebView2,
// processus principal en Rust, moteur d'émulation intégré desktop/native/player
// (romcloud-player.exe), données dans %APPDATA%\RomCloud.
#![cfg_attr(not(debug_assertions), windows_subsystem = "windows")]

mod account;
mod api;
mod autologon;
mod bluetooth;
mod builtin;
mod cast;
mod catalog;
mod connectivity;
mod console;
mod cores;
mod display;
mod downloads;
mod emulator_config;
mod emulator_files;
mod emulator_updates;
mod error;
mod folders;
mod events;
mod files;
mod ipc;
mod keyboard;
mod launcher;
mod library;
mod lobby;
mod mirror;
mod managed;
mod netplay;
mod pads;
mod paths;
mod relay;
mod screencast;
mod settings;
mod shell_mode;
mod shortcuts;
mod sound;
mod states;
mod storage;
mod title_bar;
mod twitch;
mod twitch_warm;
mod youtube;
mod updater;
mod vita3k;
mod wifi;
mod win_update;

use tauri::webview::NewWindowResponse;
use tauri::{Manager, WebviewUrl, WebviewWindowBuilder};

fn main() {
    // Relance en administrateur pour l'ouverture de session automatique : quelques écritures, puis fin
    // (avant Tauri, dont l'instance unique renverrait sinon vers la fenêtre déjà ouverte).
    if let Some(code) = autologon::helper_main(&std::env::args().collect::<Vec<_>>()) {
        std::process::exit(code);
    }
    tauri::Builder::default()
        // Une seule fenêtre : un second lancement ramène la première au premier plan (raccourci d'un
        // jeu sur le bureau : le jeu est lancé).
        .plugin(tauri_plugin_single_instance::init(|app, args, _cwd| {
            if let Some(window) = app.get_webview_window("main") {
                let _ = window.unminimize();
                let _ = window.set_focus();
            }
            shortcuts::forward(&args);
        }))
        .plugin(tauri_plugin_dialog::init())
        .plugin(tauri_plugin_opener::init())
        // Mises à jour signées (latest.json des Releases GitHub, voir updater.rs).
        .plugin(tauri_plugin_updater::Builder::new().build())
        .invoke_handler(tauri::generate_handler![ipc::ipc, ipc::cast_chunk])
        // Mode console : fermer la fenêtre (Alt+F4) laisserait un écran noir sans bureau ; le menu
        // d'alimentation de l'interface s'ouvre à la place.
        .on_window_event(|window, event| {
            // Fenêtre Twitch fermée : retour à l'interface.
            if twitch::is_window(window.label()) {
                if let tauri::WindowEvent::Destroyed = event {
                    twitch::on_closed(window.app_handle());
                }
                return;
            }
            // Fenêtre YouTube fermée : retour à l'interface.
            if youtube::is_window(window.label()) {
                if let tauri::WindowEvent::Destroyed = event {
                    youtube::on_closed(window.app_handle());
                }
                return;
            }
            if let tauri::WindowEvent::CloseRequested { api, .. } = event {
                if shell_mode::active() {
                    api.prevent_close();
                    events::emit("shellMode:menu", ());
                }
            }
        })
        .setup(|app| {
            events::init(app.handle().clone());
            // Dossier RomCloud (roms, bios, system, saves, states) : ancienne organisation déplacée une fois.
            folders::migrate();
            // Ouvert par le raccourci d'un jeu : lancé une fois l'interface prête.
            shortcuts::remember_launch(&std::env::args().collect::<Vec<_>>());
            // Plantage de l'application : signalé au serveur (au lancement suivant).
            account::install_panic_hook();
            // Jeu à plusieurs : annonce de ce PC et appareils RomCloud du réseau local.
            netplay::start();
            // Manettes lues pendant les jeux (menu du jeu), fenêtres des autres programmes.
            console::start();
            console::restore_performance();
            // Arguments par défaut de Tauri conservés, et son permis sans clic : bruits de navigation
            // à la manette (elle ne compte pas comme une action de l'utilisateur pour WebView2).
            let mut args = String::from("--disable-features=msWebOOUI,msPdfOOUI,msSmartScreenProtection --autoplay-policy=no-user-gesture-required");
            // Développement : outils de débogage de WebView2 sur le port ROMCLOUD_DEBUG_PORT.
            if cfg!(debug_assertions) {
                if let Ok(port) = std::env::var("ROMCLOUD_DEBUG_PORT") {
                    args.push_str(&format!(" --remote-debugging-port={port}"));
                }
            }
            let mut window = WebviewWindowBuilder::new(app, "main", WebviewUrl::App("index.html".into())).additional_browser_args(&args);
            // Mode console (RomCloud bureau de la session) : plein écran, sans bordure ni barre de titre.
            let console = shell_mode::active();
            window = window.fullscreen(console);
            window
                .title("RomCloud")
                .inner_size(1400.0, 880.0)
                .min_inner_size(900.0, 600.0)
                .background_color(tauri::window::Color(17, 19, 24, 255))
                .initialization_script(include_str!("bridge.js"))
                // Liens externes (ex. site d'un émulateur) : navigateur par défaut.
                .on_new_window(|url, _features| {
                    if url.scheme() == "http" || url.scheme() == "https" {
                        let _ = tauri_plugin_opener::open_url(url.as_str(), None::<&str>);
                    }
                    NewWindowResponse::Deny
                })
                .build()?;
            if console {
                if let Some(main) = app.get_webview_window("main") {
                    shell_mode::apply_zoom(&main, true);
                }
            }
            // Barre de titre du fond de l'écran des systèmes (puis celui de l'écran affiché).
            if let Some(main) = app.get_webview_window("main") {
                let _ = title_bar::set_color(&main, "#000000");
            }
            // Travail laissé en attente à la dernière fermeture.
            tauri::async_runtime::spawn(async {
                account::flush().await;
            });
            Ok(())
        })
        .build(tauri::generate_context!())
        .expect("RomCloud")
        .run(|_app, event| {
            if let tauri::RunEvent::ExitRequested { .. } = event {
                tauri::async_runtime::block_on(screencast::stop());
            }
        });
}
