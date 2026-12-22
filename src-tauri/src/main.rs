//! MDView: a macOS Markdown viewer.
//!
//! Rust + Tauri port of mdviewer (https://github.com/dainakai/mdviewer,
//! MIT License, Copyright (c) 2026 dainakai). The renderer (React,
//! markdown-it, KaTeX, Mermaid, highlight.js) runs in WKWebView; this crate
//! replaces Electron's main process.

#[cfg(not(target_os = "macos"))]
compile_error!("mdview-rs targets macOS only.");

mod asset_protocol;
mod commands;
mod files;
mod macos;
mod menu;
mod pdf;
mod settings;
mod state;
mod updates;
mod watcher;

use state::AppState;
use std::path::PathBuf;
use std::time::Duration;
use tauri::{Manager, RunEvent};

const STARTUP_UPDATE_CHECK_DELAY: Duration = Duration::from_millis(3500);

fn main() {
    let visual_test_dir = std::env::var_os("MDVIEWER_VISUAL_TEST_DIR")
        .filter(|v| !v.is_empty())
        .map(|v| files::resolve_from_cwd(&PathBuf::from(v)));
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    let initial_files = files::markdown_args(std::env::args().skip(1), &cwd);

    let mut builder = tauri::Builder::default();
    if visual_test_dir.is_none() {
        // A second launch (e.g. `mdview-rs file.md` from a terminal) hands its
        // files to the running instance instead of opening another app.
        builder = builder.plugin(tauri_plugin_single_instance::init(|app, argv, cwd| {
            let files = files::markdown_args(argv.into_iter().skip(1), &PathBuf::from(cwd));
            match state::ensure_window(app) {
                Ok(window) => {
                    let _ = window.unminimize();
                    let _ = window.set_focus();
                }
                Err(err) => eprintln!("could not create window: {err}"),
            }
            state::open_files(app, files);
        }));
    }

    let app = builder
        .plugin(tauri_plugin_dialog::init())
        .register_asynchronous_uri_scheme_protocol(
            asset_protocol::SCHEME,
            |_ctx, request, responder| {
                std::thread::spawn(move || responder.respond(asset_protocol::respond(&request)));
            },
        )
        .menu(menu::build)
        .on_menu_event(menu::handle)
        .setup(move |app| {
            let handle = app.handle().clone();
            app.manage(AppState::new(&handle, visual_test_dir.clone()));
            app.state::<AppState>()
                .pending_open
                .lock()
                .unwrap()
                .extend(initial_files.into_iter().chain(state::take_early_open()));
            state::ensure_window(&handle)?;

            if visual_test_dir.is_none() && !cfg!(debug_assertions) {
                tauri::async_runtime::spawn(async move {
                    tokio::time::sleep(STARTUP_UPDATE_CHECK_DELAY).await;
                    commands::run_update_check(handle, false).await;
                });
            }
            Ok(())
        })
        .invoke_handler(tauri::generate_handler![
            commands::renderer_ready,
            commands::get_settings,
            commands::set_zoom,
            commands::set_theme,
            commands::set_accent,
            commands::remove_recent_file,
            commands::load_user_css,
            commands::read_file,
            commands::write_file,
            commands::open_files_dialog,
            commands::watch_files,
            commands::reveal_file,
            commands::write_clipboard,
            commands::open_path_or_url,
            commands::print,
            commands::print_pdf,
            commands::check_for_updates,
            commands::visual_test_config,
            commands::visual_test_capture,
            commands::visual_test_pdf,
            commands::visual_test_pdf_info,
            commands::visual_test_write_external,
            commands::visual_test_remove,
            commands::visual_test_finish,
        ])
        .build(tauri::generate_context!())
        .expect("failed to build MDView");

    app.run(|app, event| match event {
        // Finder "Open With", double-clicked documents and `open -a MDView`.
        RunEvent::Opened { urls } => {
            let files = urls
                .into_iter()
                .filter_map(|url| url.to_file_path().ok())
                .filter(|path| files::is_markdown_path(path))
                .collect();
            state::open_files(app, files);
        }
        RunEvent::Reopen {
            has_visible_windows: false,
            ..
        } => {
            let _ = state::ensure_window(app);
        }
        // Like other document apps on macOS, stay running when the window
        // closes; Quit (Cmd+Q) exits with an explicit code.
        RunEvent::ExitRequested {
            code: None, api, ..
        } if app
            .try_state::<AppState>()
            .is_none_or(|s| s.visual_test_dir.is_none()) =>
        {
            api.prevent_exit();
        }
        _ => {}
    });
}
