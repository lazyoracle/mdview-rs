//! Shared application state and window/event plumbing.

use crate::files::{self, is_markdown_path};
use crate::settings::Settings;
use crate::watcher::FileWatcher;
use std::path::PathBuf;
use std::sync::Mutex;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::webview::PageLoadEvent;
use tauri::{
    AppHandle, Emitter, Manager, Url, WebviewUrl, WebviewWindow, WebviewWindowBuilder, WindowEvent,
};

pub const MAIN_WINDOW: &str = "main";
// 16 bytes naming the webview data store used by the visual test (macOS 14+).
const VISUAL_TEST_DATA_STORE: [u8; 16] = *b"mdview-vtest-001";
pub const LIGHT_BACKGROUND: (u8, u8, u8) = (0xf4, 0xf5, 0xf2);
pub const DARK_BACKGROUND: (u8, u8, u8) = (0x17, 0x1a, 0x18);

pub struct AppState {
    pub settings: Mutex<Settings>,
    pub pending_open: Mutex<Vec<PathBuf>>,
    pub renderer_ready: AtomicBool,
    pub watcher: Mutex<FileWatcher>,
    pub update_check_in_progress: AtomicBool,
    pub update_dialog_open: AtomicBool,
    pub visual_test_dir: Option<PathBuf>,
}

impl AppState {
    pub fn new(app: &AppHandle, visual_test_dir: Option<PathBuf>) -> Self {
        let config_dir = match &visual_test_dir {
            Some(dir) => dir.join(".user-data"),
            None => app
                .path()
                .app_config_dir()
                .unwrap_or_else(|_| home_dir().join(".config/mdview-rs")),
        };
        // Import settings from mdviewer's Electron build on first launch.
        let legacy = if visual_test_dir.is_some() {
            Vec::new()
        } else {
            let support = home_dir().join("Library/Application Support");
            vec![
                support.join("Markdown Viewer/settings.json"),
                support.join("mdviewer/settings.json"),
            ]
        };
        let handle = app.clone();
        Self {
            settings: Mutex::new(Settings::load(config_dir.join("settings.json"), &legacy)),
            pending_open: Mutex::new(Vec::new()),
            renderer_ready: AtomicBool::new(false),
            watcher: Mutex::new(FileWatcher::new(move |path, kind| {
                let payload = serde_json::json!({ "path": path, "type": kind.as_str() });
                let _ = handle.emit_to(MAIN_WINDOW, "file:changed", payload);
            })),
            update_check_in_progress: AtomicBool::new(false),
            update_dialog_open: AtomicBool::new(false),
            visual_test_dir,
        }
    }

    pub fn background(&self) -> (u8, u8, u8) {
        match self.settings.lock().unwrap().theme() {
            Some("dark") => DARK_BACKGROUND,
            _ => LIGHT_BACKGROUND,
        }
    }
}

pub fn home_dir() -> PathBuf {
    std::env::var_os("HOME").map_or_else(|| PathBuf::from("/"), PathBuf::from)
}

pub fn main_window(app: &AppHandle) -> Option<WebviewWindow> {
    app.get_webview_window(MAIN_WINDOW)
}

fn is_internal_url(url: &Url) -> bool {
    match url.scheme() {
        "tauri" | "about" | "blob" | "data" => true,
        "http" | "https" => {
            matches!(url.host_str(), Some("tauri.localhost" | "ipc.localhost"))
                || (cfg!(debug_assertions)
                    && url.host_str() == Some("127.0.0.1")
                    && url.port() == Some(5173))
        }
        _ => false,
    }
}

/// Returns the main window, creating it if needed (macOS apps stay alive
/// with no windows open).
pub fn ensure_window(app: &AppHandle) -> tauri::Result<WebviewWindow> {
    if let Some(window) = main_window(app) {
        return Ok(window);
    }
    let state = app.state::<AppState>();
    state.renderer_ready.store(false, Ordering::SeqCst);
    let (r, g, b) = state.background();

    let nav_app = app.clone();
    let mut builder =
        WebviewWindowBuilder::new(app, MAIN_WINDOW, WebviewUrl::App("index.html".into()));
    if state.visual_test_dir.is_some() {
        // Keep the test's saved layout (localStorage) apart from the installed app's.
        builder = builder.profile_identifier(VISUAL_TEST_DATA_STORE);
    }
    let window = builder
        .title("MDView")
        .inner_size(1320.0, 880.0)
        .min_inner_size(860.0, 560.0)
        .background_color(tauri::window::Color(r, g, b, 255))
        .on_navigation(move |url| {
            if is_internal_url(url) {
                return true;
            }
            // Never navigate the app away from itself; hand links to macOS.
            crate::commands::open_target(&nav_app, url.as_str());
            false
        })
        .on_new_window({
            let app = app.clone();
            move |url, _features| {
                // Popups (window.open, target=_blank) open in the default browser.
                crate::commands::open_target(&app, url.as_str());
                tauri::webview::NewWindowResponse::Deny
            }
        })
        .on_page_load(|webview, payload| {
            // A reload starts a fresh renderer that must announce itself again.
            if payload.event() == PageLoadEvent::Started {
                webview
                    .state::<AppState>()
                    .renderer_ready
                    .store(false, Ordering::SeqCst);
            }
        })
        .build()?;

    let event_app = app.clone();
    window.on_window_event(move |event| match event {
        WindowEvent::DragDrop(tauri::DragDropEvent::Drop { paths, .. }) => {
            let markdown: Vec<PathBuf> = paths
                .iter()
                .filter(|p| is_markdown_path(p))
                .cloned()
                .collect();
            open_files(&event_app, markdown);
        }
        WindowEvent::Destroyed => {
            let state = event_app.state::<AppState>();
            state.renderer_ready.store(false, Ordering::SeqCst);
            state.watcher.lock().unwrap().set_paths(&[]);
        }
        _ => {}
    });
    Ok(window)
}

/// Opens files in the renderer, queueing them until it is ready.
pub fn open_files(app: &AppHandle, paths: Vec<PathBuf>) {
    let mut unique: Vec<PathBuf> = Vec::new();
    for path in paths.into_iter().map(|p| files::resolve_from_cwd(&p)) {
        if !unique.contains(&path) {
            unique.push(path);
        }
    }
    if unique.is_empty() {
        return;
    }
    // Finder can deliver "open documents" before setup has created the state.
    let Some(state) = app.try_state::<AppState>() else {
        EARLY_OPEN.lock().unwrap().extend(unique);
        return;
    };
    match ensure_window(app) {
        Ok(window) => {
            let _ = window.unminimize();
            let _ = window.set_focus();
            if state.renderer_ready.load(Ordering::SeqCst) {
                let _ = window.emit("files:open", &unique);
                return;
            }
        }
        Err(err) => eprintln!("could not create window: {err}"),
    }
    state.pending_open.lock().unwrap().extend(unique);
}

/// Files requested before the app state existed (see `open_files`).
static EARLY_OPEN: Mutex<Vec<PathBuf>> = Mutex::new(Vec::new());

pub fn take_early_open() -> Vec<PathBuf> {
    std::mem::take(&mut *EARLY_OPEN.lock().unwrap())
}

pub fn take_pending(app: &AppHandle) -> Vec<PathBuf> {
    let state = app.state::<AppState>();
    let mut pending = state.pending_open.lock().unwrap();
    let mut unique: Vec<PathBuf> = Vec::new();
    for path in pending.drain(..) {
        if !unique.contains(&path) {
            unique.push(path);
        }
    }
    unique
}

pub fn emit_menu(app: &AppHandle, event: &str, payload: impl serde::Serialize + Clone) {
    if let Some(window) = main_window(app) {
        let _ = window.emit(event, payload);
    }
}
