//! Tauri commands backing the renderer's `window.mdviewer`-compatible API.

use crate::files::{self, LoadedDocument, MARKDOWN_EXTENSIONS};
use crate::macos;
use crate::pdf;
use crate::state::{self, AppState, DARK_BACKGROUND, LIGHT_BACKGROUND};
use crate::updates;
use objc2_web_kit::WKWebView;
use percent_encoding::percent_decode_str;
use serde_json::Value;
use std::path::{Path, PathBuf};
use std::process::Command;
use std::sync::atomic::Ordering;
use tauri::{AppHandle, Manager, State, WebviewWindow};
use tauri_plugin_dialog::{
    DialogExt, MessageDialogButtons, MessageDialogKind, MessageDialogResult,
};
use tokio::sync::oneshot;

type CmdResult<T> = Result<T, String>;

fn err(e: impl std::fmt::Display) -> String {
    e.to_string()
}

/// Runs `f` with the window's `WKWebView` on the main thread and waits for
/// the value it eventually sends (possibly from a later AppKit callback).
pub async fn with_wkwebview<T: Send + 'static>(
    window: &WebviewWindow,
    f: impl FnOnce(&WKWebView, oneshot::Sender<T>) + Send + 'static,
) -> CmdResult<T> {
    let (tx, rx) = oneshot::channel();
    window
        .with_webview(move |platform| {
            // SAFETY: on macOS `inner()` is the live WKWebView, and this
            // closure runs on the main thread while the webview exists.
            let webview = unsafe { &*(platform.inner() as *const WKWebView) };
            f(webview, tx);
        })
        .map_err(err)?;
    rx.await
        .map_err(|_| "the window closed before the operation finished".to_owned())
}

// ---------------------------------------------------------------- lifecycle

#[tauri::command]
pub fn renderer_ready(app: AppHandle, state: State<'_, AppState>) -> Vec<PathBuf> {
    state.renderer_ready.store(true, Ordering::SeqCst);
    state::take_pending(&app)
}

#[tauri::command]
pub fn get_settings(state: State<'_, AppState>) -> Value {
    state.settings.lock().unwrap().snapshot()
}

#[tauri::command]
pub fn set_zoom(state: State<'_, AppState>, zoom: f64) -> CmdResult<Value> {
    state.settings.lock().unwrap().set_zoom(zoom).map_err(err)
}

#[tauri::command]
pub fn set_theme(
    window: WebviewWindow,
    state: State<'_, AppState>,
    theme: String,
) -> CmdResult<Value> {
    let (r, g, b) = if theme == "dark" {
        DARK_BACKGROUND
    } else {
        LIGHT_BACKGROUND
    };
    let _ = window.set_background_color(Some(tauri::window::Color(r, g, b, 255)));
    state
        .settings
        .lock()
        .unwrap()
        .set_theme(&theme)
        .map_err(err)
}

#[tauri::command]
pub fn set_accent(state: State<'_, AppState>, accent: String) -> CmdResult<Value> {
    state
        .settings
        .lock()
        .unwrap()
        .set_accent(&accent)
        .map_err(err)
}

#[tauri::command]
pub fn remove_recent_file(state: State<'_, AppState>, path: String) -> CmdResult<Value> {
    state
        .settings
        .lock()
        .unwrap()
        .remove_recent_file(&path)
        .map_err(err)
}

#[tauri::command]
pub fn load_user_css() -> String {
    std::fs::read_to_string(state::home_dir().join(".config/mdviewer/user.css")).unwrap_or_default()
}

// --------------------------------------------------------------------- files

#[tauri::command]
pub async fn read_file(state: State<'_, AppState>, path: String) -> CmdResult<LoadedDocument> {
    let path = files::resolve_from_cwd(Path::new(&path));
    let loaded = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || files::read_document(&path)
    })
    .await
    .map_err(err)?
    .map_err(err)?;
    let _ = state.settings.lock().unwrap().add_recent_file(&path);
    Ok(loaded)
}

#[tauri::command]
pub async fn write_file(
    state: State<'_, AppState>,
    path: String,
    content: String,
) -> CmdResult<LoadedDocument> {
    let path = files::resolve_from_cwd(Path::new(&path));
    let saved = tauri::async_runtime::spawn_blocking({
        let path = path.clone();
        move || files::write_document(&path, &content)
    })
    .await
    .map_err(err)?
    .map_err(err)?;
    let _ = state.settings.lock().unwrap().add_recent_file(&path);
    Ok(saved)
}

#[tauri::command]
pub async fn open_files_dialog(window: WebviewWindow) -> Vec<String> {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Open Markdown")
        .add_filter("Markdown", &MARKDOWN_EXTENSIONS)
        .add_filter("All Files", &["*"])
        .blocking_pick_files()
        .unwrap_or_default();
    picked
        .into_iter()
        .filter_map(|p| p.into_path().ok())
        .filter(|p| files::is_markdown_path(p))
        .map(|p| files::resolve_from_cwd(&p).to_string_lossy().into_owned())
        .collect()
}

#[tauri::command]
pub fn watch_files(state: State<'_, AppState>, paths: Vec<String>) -> bool {
    let paths: Vec<PathBuf> = paths
        .iter()
        .map(|p| files::resolve_from_cwd(Path::new(p)))
        .collect();
    state.watcher.lock().unwrap().set_paths(&paths);
    true
}

#[tauri::command]
pub fn reveal_file(path: String) {
    let path = files::resolve_from_cwd(Path::new(&path));
    let _ = Command::new("/usr/bin/open").arg("-R").arg(path).spawn();
}

#[tauri::command]
pub fn write_clipboard(app: AppHandle, text: String) {
    let _ = app.run_on_main_thread(move || {
        macos::copy_to_clipboard(&text);
    });
}

/// Files that would run code when "opened"; these are revealed in Finder
/// instead of being launched from a link in a Markdown document.
const LAUNCHABLE_EXTENSIONS: [&str; 12] = [
    "app", "command", "tool", "sh", "zsh", "bash", "terminal", "pkg", "mpkg", "workflow", "scpt",
    "jar",
];

fn is_launchable(path: &Path) -> bool {
    path.extension()
        .map(|e| e.to_string_lossy().to_ascii_lowercase())
        .is_some_and(|e| LAUNCHABLE_EXTENSIONS.contains(&e.as_str()))
}

pub fn open_target(_app: &AppHandle, target: &str) {
    let lower = target.to_ascii_lowercase();
    if lower.starts_with("http://") || lower.starts_with("https://") || lower.starts_with("mailto:")
    {
        let _ = Command::new("/usr/bin/open").arg(target).spawn();
        return;
    }
    let path = if lower.starts_with("file://") {
        let without_scheme = &target["file://".len()..];
        let without_host = without_scheme
            .strip_prefix("localhost")
            .unwrap_or(without_scheme);
        let path_part = without_host.split(['#', '?']).next().unwrap_or_default();
        PathBuf::from(
            percent_decode_str(path_part)
                .decode_utf8_lossy()
                .into_owned(),
        )
    } else {
        PathBuf::from(target)
    };
    if !path.is_absolute() {
        return;
    }
    let mut command = Command::new("/usr/bin/open");
    if is_launchable(&path) {
        command.arg("-R");
    }
    let _ = command.arg(&path).spawn();
}

#[tauri::command]
pub fn open_path_or_url(app: AppHandle, target: String) {
    open_target(&app, &target);
}

// ------------------------------------------------------------ print and PDF

/// The print job's title: what the system suggests as the name of a PDF saved
/// from the print panel, and what an exported PDF gets as its Title.
fn job_title(title: Option<String>) -> String {
    title
        .map(|t| t.trim().to_owned())
        .filter(|t| !t.is_empty())
        .unwrap_or_else(|| "MDView".into())
}

#[tauri::command]
pub async fn print(window: WebviewWindow, title: Option<String>) -> CmdResult<()> {
    let title = job_title(title);
    with_wkwebview(&window, move |webview, tx| {
        let _ = tx.send(macos::print(webview, &title));
    })
    .await?
}

async fn export_pdf_to(
    window: &WebviewWindow,
    path: PathBuf,
    title: Option<String>,
) -> CmdResult<()> {
    let title = job_title(title);
    let saved = path.clone();
    let rx = with_wkwebview(window, move |webview, tx| {
        let (done_tx, done_rx) = oneshot::channel();
        match macos::export_pdf(webview, &path, &title, move |result| {
            let _ = done_tx.send(result);
        }) {
            Ok(()) => {
                let _ = tx.send(Ok(done_rx));
            }
            Err(e) => {
                let _ = tx.send(Err(e));
            }
        }
    })
    .await??;
    rx.await.map_err(err)??;
    // The system's PDF writer can put the account's full name in the Author
    // field: leave it blank rather than hand it out in a shared file.
    pdf::blank_author_in_file(&saved).map_err(err)
}

#[tauri::command]
pub async fn print_pdf(
    window: WebviewWindow,
    default_path: Option<String>,
    title: Option<String>,
) -> CmdResult<bool> {
    let picked = window
        .dialog()
        .file()
        .set_parent(&window)
        .set_title("Export PDF")
        .set_file_name(files::pdf_file_name(default_path.as_deref()))
        .add_filter("PDF", &["pdf"])
        .blocking_save_file();
    let Some(path) = picked.and_then(|p| p.into_path().ok()) else {
        return Ok(false);
    };
    let path = PathBuf::from(files::ensure_pdf_extension(&path.to_string_lossy()));
    // Replace an existing file the user agreed to overwrite in the save panel.
    if path.exists() {
        std::fs::remove_file(&path).map_err(err)?;
    }
    export_pdf_to(&window, path, title).await?;
    Ok(true)
}

// ------------------------------------------------------------------ updates

#[tauri::command]
pub async fn check_for_updates(app: AppHandle) -> bool {
    run_update_check(app, true).await;
    true
}

fn can_check_for_updates(app: &AppHandle) -> bool {
    !cfg!(debug_assertions) && app.state::<AppState>().visual_test_dir.is_none()
}

fn message(
    app: &AppHandle,
    kind: MessageDialogKind,
    title: &str,
    text: &str,
    buttons: MessageDialogButtons,
) -> MessageDialogResult {
    let state = app.state::<AppState>();
    state.update_dialog_open.store(true, Ordering::SeqCst);
    let mut builder = app
        .dialog()
        .message(text)
        .title(title)
        .kind(kind)
        .buttons(buttons);
    if let Some(window) = state::main_window(app) {
        builder = builder.parent(&window);
    }
    let result = builder.blocking_show_with_result();
    state.update_dialog_open.store(false, Ordering::SeqCst);
    result
}

fn info(app: &AppHandle, title: &str, text: &str) {
    message(
        app,
        MessageDialogKind::Info,
        title,
        text,
        MessageDialogButtons::Ok,
    );
}

pub async fn run_update_check(app: AppHandle, manual: bool) {
    let state = app.state::<AppState>();
    let current = app.package_info().version.to_string();

    if !can_check_for_updates(&app) {
        if manual {
            info(
                &app,
                "Updates Unavailable",
                "Update checks are only available in release builds.\n\nBuild with `npm run build` or download a release from GitHub.",
            );
        }
        return;
    }
    if state.update_check_in_progress.swap(true, Ordering::SeqCst) {
        if manual && !state.update_dialog_open.load(Ordering::SeqCst) {
            info(
                &app,
                "Update Check In Progress",
                "MDView is already checking for updates.",
            );
        }
        return;
    }

    let fetched = tauri::async_runtime::spawn_blocking(updates::fetch_latest)
        .await
        .unwrap_or_else(|e| Err(e.to_string()));
    state
        .update_check_in_progress
        .store(false, Ordering::SeqCst);

    let latest = match fetched {
        Ok(latest) => latest,
        Err(error) => {
            eprintln!("Update check failed: {error}");
            if manual && !state.update_dialog_open.load(Ordering::SeqCst) {
                message(
                    &app,
                    MessageDialogKind::Error,
                    "Update Check Failed",
                    &format!("Could not check for updates.\n\n{error}"),
                    MessageDialogButtons::Ok,
                );
            }
            return;
        }
    };

    match updates::evaluate(&current, latest) {
        updates::CheckResult::UpToDate | updates::CheckResult::NoReleases => {
            if manual && !state.update_dialog_open.load(Ordering::SeqCst) {
                info(
                    &app,
                    "No Updates Available",
                    &format!("MDView is up to date.\n\nCurrent version: {current}"),
                );
            }
        }
        updates::CheckResult::Available { version, url } => {
            if state.update_dialog_open.load(Ordering::SeqCst) {
                return;
            }
            if !manual
                && state.settings.lock().unwrap().skipped_update_version() == Some(version.as_str())
            {
                return;
            }
            let text = format!(
                "MDView {version} is available.\n\nYou are currently using MDView {current}. Open the download page now?"
            );
            const DOWNLOAD: &str = "Download";
            const SKIP: &str = "Skip This Version";
            let buttons = if manual {
                MessageDialogButtons::OkCancelCustom(DOWNLOAD.into(), "Cancel".into())
            } else {
                MessageDialogButtons::YesNoCancelCustom(
                    DOWNLOAD.into(),
                    SKIP.into(),
                    "Later".into(),
                )
            };
            let choice = message(
                &app,
                MessageDialogKind::Info,
                "Update Available",
                &text,
                buttons,
            );
            let pressed = |label: &str, fallback: MessageDialogResult| match &choice {
                MessageDialogResult::Custom(l) => l == label,
                other => *other == fallback,
            };
            if pressed(
                DOWNLOAD,
                if manual {
                    MessageDialogResult::Ok
                } else {
                    MessageDialogResult::Yes
                },
            ) {
                let mut settings = state.settings.lock().unwrap();
                if settings.skipped_update_version() == Some(version.as_str()) {
                    let _ = settings.set_skipped_update_version(None);
                }
                drop(settings);
                open_target(&app, &url);
            } else if !manual && pressed(SKIP, MessageDialogResult::No) {
                let _ = state
                    .settings
                    .lock()
                    .unwrap()
                    .set_skipped_update_version(Some(&version));
            }
        }
    }
}

// -------------------------------------------------------------- visual test

#[tauri::command]
pub fn visual_test_config(state: State<'_, AppState>) -> Option<String> {
    state
        .visual_test_dir
        .as_ref()
        .map(|d| d.to_string_lossy().into_owned())
}

fn visual_test_path(state: &AppState, name: &str) -> CmdResult<PathBuf> {
    let dir = state
        .visual_test_dir
        .as_ref()
        .ok_or("not in visual test mode")?;
    let file = Path::new(name).file_name().ok_or("invalid artifact name")?;
    std::fs::create_dir_all(dir).map_err(err)?;
    Ok(dir.join(file))
}

#[tauri::command]
pub async fn visual_test_capture(
    window: WebviewWindow,
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<()> {
    let path = visual_test_path(&state, &name)?;
    let png = with_wkwebview(&window, |webview, tx| {
        macos::snapshot_png(webview, move |result| {
            let _ = tx.send(result);
        });
    })
    .await??;
    std::fs::write(path, png).map_err(err)
}

#[tauri::command]
pub async fn visual_test_pdf(
    window: WebviewWindow,
    state: State<'_, AppState>,
    name: String,
    title: Option<String>,
) -> CmdResult<()> {
    let path = visual_test_path(&state, &name)?;
    let _ = std::fs::remove_file(&path);
    export_pdf_to(&window, path, title).await
}

/// The Title and Author of a PDF the visual test exported.
#[tauri::command]
pub fn visual_test_pdf_info(
    state: State<'_, AppState>,
    name: String,
) -> CmdResult<serde_json::Value> {
    let bytes = std::fs::read(visual_test_path(&state, &name)?).map_err(err)?;
    Ok(serde_json::json!({
        "title": pdf::info_field(&bytes, "Title"),
        "author": pdf::info_field(&bytes, "Author"),
    }))
}

/// Simulates an editor's atomic save (temp file + rename) for the smoke test.
#[tauri::command]
pub fn visual_test_write_external(
    state: State<'_, AppState>,
    name: String,
    content: String,
) -> CmdResult<()> {
    let path = visual_test_path(&state, &name)?;
    let tmp = path.with_extension("md.tmp");
    std::fs::write(&tmp, content).map_err(err)?;
    std::fs::rename(&tmp, &path).map_err(err)
}

#[tauri::command]
pub fn visual_test_remove(state: State<'_, AppState>, name: String) -> CmdResult<()> {
    std::fs::remove_file(visual_test_path(&state, &name)?).map_err(err)
}

#[tauri::command]
pub fn visual_test_finish(
    app: AppHandle,
    state: State<'_, AppState>,
    ok: bool,
    message: Option<String>,
) {
    if state.visual_test_dir.is_none() {
        return;
    }
    if let Some(message) = message {
        eprintln!("{message}");
    }
    app.exit(if ok { 0 } else { 1 });
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn the_job_title_falls_back_to_the_app_name() {
        assert_eq!(job_title(Some("  Project plan ".into())), "Project plan");
        assert_eq!(job_title(Some("   ".into())), "MDView");
        assert_eq!(job_title(None), "MDView");
    }

    #[test]
    fn launchable_files_are_detected() {
        assert!(is_launchable(Path::new("/tmp/run.command")));
        assert!(is_launchable(Path::new("/Applications/Calculator.app")));
        assert!(!is_launchable(Path::new("/tmp/report.pdf")));
    }
}
