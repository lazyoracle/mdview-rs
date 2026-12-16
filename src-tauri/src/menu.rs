//! Application menu bar.

use crate::state::{self, emit_menu};
use tauri::menu::{AboutMetadata, Menu, MenuEvent, MenuItem, PredefinedMenuItem, Submenu};
use tauri::{AppHandle, Wry};

pub fn build(app: &AppHandle) -> tauri::Result<Menu<Wry>> {
    let item =
        |id: &str, text: &str, accel: Option<&str>| MenuItem::with_id(app, id, text, true, accel);
    let sep = || PredefinedMenuItem::separator(app);

    let about = AboutMetadata {
        name: Some("MDView".into()),
        version: Some(app.package_info().version.to_string()),
        copyright: Some("A Rust + Tauri port of mdviewer by dainakai. MIT License.".into()),
        website: Some(
            crate::updates::RELEASES_PAGE
                .trim_end_matches("/releases")
                .into(),
        ),
        ..Default::default()
    };

    let app_menu = Submenu::with_items(
        app,
        "MDView",
        true,
        &[
            &PredefinedMenuItem::about(app, Some("About MDView"), Some(about))?,
            &item("check-updates-app", "Check for Updates...", None)?,
            &sep()?,
            &PredefinedMenuItem::services(app, None)?,
            &sep()?,
            &PredefinedMenuItem::hide(app, None)?,
            &PredefinedMenuItem::hide_others(app, None)?,
            &PredefinedMenuItem::show_all(app, None)?,
            &sep()?,
            &item("quit", "Quit MDView", Some("CmdOrCtrl+Q"))?,
        ],
    )?;

    let file = Submenu::with_items(
        app,
        "File",
        true,
        &[
            &item("open", "Open...", Some("CmdOrCtrl+O"))?,
            &item("save", "Save", Some("CmdOrCtrl+S"))?,
            &item("close-tab", "Close Tab", Some("CmdOrCtrl+W"))?,
            &item("close-window", "Close Window", Some("CmdOrCtrl+Shift+W"))?,
            &sep()?,
            &item("export-pdf", "Export PDF...", Some("CmdOrCtrl+Shift+E"))?,
            &item("print", "Print...", Some("CmdOrCtrl+P"))?,
        ],
    )?;

    let edit = Submenu::with_items(
        app,
        "Edit",
        true,
        &[
            &PredefinedMenuItem::undo(app, None)?,
            &PredefinedMenuItem::redo(app, None)?,
            &sep()?,
            &PredefinedMenuItem::cut(app, None)?,
            &PredefinedMenuItem::copy(app, None)?,
            &PredefinedMenuItem::paste(app, None)?,
            &PredefinedMenuItem::select_all(app, None)?,
            &sep()?,
            &item("find", "Find", Some("CmdOrCtrl+F"))?,
        ],
    )?;

    let view = Submenu::with_items(
        app,
        "View",
        true,
        &[
            &item("reload", "Reload", Some("CmdOrCtrl+R"))?,
            &item(
                "devtools",
                "Toggle Developer Tools",
                Some("Alt+CmdOrCtrl+I"),
            )?,
            &sep()?,
            &item("zoom-reset", "Actual Size", Some("CmdOrCtrl+0"))?,
            &item("zoom-in", "Zoom In", Some("CmdOrCtrl+="))?,
            &item("zoom-out", "Zoom Out", Some("CmdOrCtrl+-"))?,
            &sep()?,
            &PredefinedMenuItem::fullscreen(app, None)?,
        ],
    )?;

    let window = Submenu::with_items(
        app,
        "Window",
        true,
        &[
            &PredefinedMenuItem::minimize(app, None)?,
            &PredefinedMenuItem::maximize(app, None)?,
        ],
    )?;

    let help = Submenu::with_items(
        app,
        "Help",
        true,
        &[&item("check-updates", "Check for Updates...", None)?],
    )?;

    Menu::with_items(app, &[&app_menu, &file, &edit, &view, &window, &help])
}

pub fn handle(app: &AppHandle, event: MenuEvent) {
    match event.id().as_ref() {
        "quit" => app.exit(0),
        "open" => {
            if state::ensure_window(app).is_ok() {
                emit_menu(app, "menu:open-dialog", ());
            }
        }
        "save" => emit_menu(app, "menu:save", ()),
        "close-tab" => emit_menu(app, "menu:close-tab", ()),
        "close-window" => {
            if let Some(window) = state::main_window(app) {
                let _ = window.close();
            }
        }
        "export-pdf" => emit_menu(app, "menu:export-pdf", ()),
        "print" => emit_menu(app, "menu:print", ()),
        "find" => emit_menu(app, "menu:find", ()),
        "zoom-in" => emit_menu(app, "menu:zoom", "in"),
        "zoom-out" => emit_menu(app, "menu:zoom", "out"),
        "zoom-reset" => emit_menu(app, "menu:zoom", "reset"),
        "reload" => {
            if let Some(window) = state::main_window(app) {
                let _ = window.reload();
            }
        }
        "devtools" => {
            if let Some(window) = state::main_window(app) {
                if window.is_devtools_open() {
                    window.close_devtools();
                } else {
                    window.open_devtools();
                }
            }
        }
        "check-updates" | "check-updates-app" => {
            let app = app.clone();
            tauri::async_runtime::spawn(crate::commands::run_update_check(app, true));
        }
        _ => {}
    }
}
