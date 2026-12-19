//! Persistent user settings (`settings.json` in the app config directory).
//!
//! The on-disk format matches mdviewer's Electron build so that a settings file
//! can be imported unchanged. Unknown keys are preserved on write.

use serde_json::{Map, Value, json};
use std::fs;
use std::io;
use std::path::{Path, PathBuf};

// Must match the presets in src/accents.js.
const ACCENTS: [&str; 6] = ["green", "blue", "purple", "rose", "orange", "graphite"];

pub const MAX_RECENT_FILES: usize = 20;
pub const MIN_ZOOM: f64 = 0.55;
pub const MAX_ZOOM: f64 = 2.4;

#[derive(Debug)]
pub struct Settings {
    path: PathBuf,
    data: Map<String, Value>,
}

impl Settings {
    /// Loads settings from `path`. If that file does not exist, the first
    /// readable file in `legacy_paths` is used as the initial content.
    pub fn load(path: PathBuf, legacy_paths: &[PathBuf]) -> Self {
        let data = read_object(&path)
            .or_else(|| legacy_paths.iter().find_map(|legacy| read_object(legacy)))
            .unwrap_or_default();
        let mut settings = Self { path, data };
        settings.normalize();
        settings
    }

    fn normalize(&mut self) {
        let zoom = self
            .data
            .get("zoom")
            .and_then(Value::as_f64)
            .filter(|z| z.is_finite());
        self.data
            .insert("zoom".into(), json!(zoom.map_or(1.0, clamp_zoom)));

        let recent: Vec<Value> = self
            .data
            .get("recentFiles")
            .and_then(Value::as_array)
            .map(|items| items.iter().filter(|v| v.is_string()).cloned().collect())
            .unwrap_or_default();
        self.data.insert("recentFiles".into(), Value::Array(recent));

        if !self
            .data
            .get("skippedUpdateVersion")
            .is_some_and(Value::is_string)
        {
            self.data.insert("skippedUpdateVersion".into(), Value::Null);
        }
        if self
            .data
            .get("theme")
            .is_some_and(|theme| theme != "dark" && theme != "light")
        {
            self.data.remove("theme");
        }
        if self
            .data
            .get("accent")
            .is_some_and(|accent| !accent.as_str().is_some_and(|a| ACCENTS.contains(&a)))
        {
            self.data.remove("accent");
        }
    }

    pub fn snapshot(&self) -> Value {
        Value::Object(self.data.clone())
    }

    pub fn set_zoom(&mut self, zoom: f64) -> io::Result<Value> {
        let zoom = if zoom.is_finite() && zoom != 0.0 {
            clamp_zoom(zoom)
        } else {
            1.0
        };
        self.data.insert("zoom".into(), json!(zoom));
        self.save()
    }

    pub fn set_theme(&mut self, theme: &str) -> io::Result<Value> {
        let theme = if theme == "dark" { "dark" } else { "light" };
        self.data.insert("theme".into(), json!(theme));
        self.save()
    }

    pub fn set_accent(&mut self, accent: &str) -> io::Result<Value> {
        let accent = if ACCENTS.contains(&accent) {
            accent
        } else {
            "green"
        };
        self.data.insert("accent".into(), json!(accent));
        self.save()
    }

    pub fn theme(&self) -> Option<&str> {
        self.data.get("theme").and_then(Value::as_str)
    }

    pub fn skipped_update_version(&self) -> Option<&str> {
        self.data
            .get("skippedUpdateVersion")
            .and_then(Value::as_str)
    }

    pub fn set_skipped_update_version(&mut self, version: Option<&str>) -> io::Result<Value> {
        self.data.insert(
            "skippedUpdateVersion".into(),
            version.map_or(Value::Null, |v| json!(v)),
        );
        self.save()
    }

    pub fn add_recent_file(&mut self, file: &Path) -> io::Result<Value> {
        let file = file.to_string_lossy().into_owned();
        let mut recent = vec![Value::String(file.clone())];
        if let Some(existing) = self.data.get("recentFiles").and_then(Value::as_array) {
            recent.extend(
                existing
                    .iter()
                    .filter(|v| v.as_str() != Some(&file))
                    .cloned(),
            );
        }
        recent.truncate(MAX_RECENT_FILES);
        self.data.insert("recentFiles".into(), Value::Array(recent));
        self.save()
    }

    pub fn remove_recent_file(&mut self, file: &str) -> io::Result<Value> {
        let recent: Vec<Value> = self
            .data
            .get("recentFiles")
            .and_then(Value::as_array)
            .map(|items| {
                items
                    .iter()
                    .filter(|v| v.as_str() != Some(file))
                    .cloned()
                    .collect()
            })
            .unwrap_or_default();
        self.data.insert("recentFiles".into(), Value::Array(recent));
        self.save()
    }

    fn save(&self) -> io::Result<Value> {
        if let Some(parent) = self.path.parent() {
            fs::create_dir_all(parent)?;
        }
        let body = serde_json::to_string_pretty(&self.data).map_err(io::Error::other)?;
        // Write atomically so a crash never leaves a truncated settings file.
        let tmp = self.path.with_extension("json.tmp");
        fs::write(&tmp, body)?;
        fs::rename(&tmp, &self.path)?;
        Ok(self.snapshot())
    }
}

pub fn clamp_zoom(zoom: f64) -> f64 {
    zoom.clamp(MIN_ZOOM, MAX_ZOOM)
}

fn read_object(path: &Path) -> Option<Map<String, Value>> {
    let raw = fs::read_to_string(path).ok()?;
    match serde_json::from_str(&raw).ok()? {
        Value::Object(map) => Some(map),
        _ => None,
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn temp_settings() -> (tempfile::TempDir, Settings) {
        let dir = tempfile::tempdir().unwrap();
        let settings = Settings::load(dir.path().join("settings.json"), &[]);
        (dir, settings)
    }

    #[test]
    fn defaults_when_missing() {
        let (_dir, settings) = temp_settings();
        let snap = settings.snapshot();
        assert_eq!(snap["zoom"], json!(1.0));
        assert_eq!(snap["recentFiles"], json!([]));
        assert_eq!(snap["skippedUpdateVersion"], Value::Null);
        assert!(snap.get("theme").is_none());
    }

    #[test]
    fn recent_files_are_deduplicated_and_capped() {
        let (_dir, mut settings) = temp_settings();
        for i in 0..25 {
            settings
                .add_recent_file(Path::new(&format!("/tmp/{i}.md")))
                .unwrap();
        }
        let snap = settings.add_recent_file(Path::new("/tmp/10.md")).unwrap();
        let recent = snap["recentFiles"].as_array().unwrap();
        assert_eq!(recent.len(), MAX_RECENT_FILES);
        assert_eq!(recent[0], json!("/tmp/10.md"));
        assert_eq!(recent.iter().filter(|v| *v == "/tmp/10.md").count(), 1);
    }

    #[test]
    fn removes_one_recent_file_and_keeps_the_rest_in_order() {
        let (dir, mut settings) = temp_settings();
        for name in ["a", "b", "c"] {
            settings
                .add_recent_file(Path::new(&format!("/tmp/{name}.md")))
                .unwrap();
        }
        let snap = settings.remove_recent_file("/tmp/b.md").unwrap();
        assert_eq!(snap["recentFiles"], json!(["/tmp/c.md", "/tmp/a.md"]));

        let reloaded = Settings::load(dir.path().join("settings.json"), &[]);
        assert_eq!(
            reloaded.snapshot()["recentFiles"],
            json!(["/tmp/c.md", "/tmp/a.md"])
        );
    }

    #[test]
    fn removing_an_unknown_recent_file_changes_nothing() {
        let (_dir, mut settings) = temp_settings();
        settings.add_recent_file(Path::new("/tmp/a.md")).unwrap();
        let snap = settings.remove_recent_file("/tmp/never-opened.md").unwrap();
        assert_eq!(snap["recentFiles"], json!(["/tmp/a.md"]));
    }

    #[test]
    fn zoom_and_theme_are_validated_and_persisted() {
        let (dir, mut settings) = temp_settings();
        settings.set_zoom(10.0).unwrap();
        settings.set_theme("purple").unwrap();
        let reloaded = Settings::load(dir.path().join("settings.json"), &[]);
        assert_eq!(reloaded.snapshot()["zoom"], json!(MAX_ZOOM));
        assert_eq!(reloaded.theme(), Some("light"));
    }

    #[test]
    fn accent_is_validated_and_persisted() {
        let (dir, mut settings) = temp_settings();
        settings.set_accent("blue").unwrap();
        let reloaded = Settings::load(dir.path().join("settings.json"), &[]);
        assert_eq!(reloaded.snapshot()["accent"], json!("blue"));

        settings.set_accent("plaid").unwrap();
        assert_eq!(settings.snapshot()["accent"], json!("green"));
    }

    #[test]
    fn unknown_stored_accent_is_dropped() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, r#"{"accent":"plaid"}"#).unwrap();
        assert!(Settings::load(path, &[]).snapshot().get("accent").is_none());
    }

    #[test]
    fn imports_legacy_file_and_keeps_unknown_keys() {
        let dir = tempfile::tempdir().unwrap();
        let legacy = dir.path().join("legacy.json");
        fs::write(
            &legacy,
            r#"{"zoom":1.5,"theme":"dark","recentFiles":["/a.md",3],"custom":true}"#,
        )
        .unwrap();
        let mut settings = Settings::load(dir.path().join("new/settings.json"), &[legacy]);
        assert_eq!(settings.theme(), Some("dark"));
        assert_eq!(settings.snapshot()["recentFiles"], json!(["/a.md"]));
        let snap = settings.set_skipped_update_version(Some("1.2.3")).unwrap();
        assert_eq!(snap["custom"], json!(true));
        assert_eq!(settings.skipped_update_version(), Some("1.2.3"));
    }

    #[test]
    fn corrupt_file_falls_back_to_defaults() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("settings.json");
        fs::write(&path, "{not json").unwrap();
        let settings = Settings::load(path, &[]);
        assert_eq!(settings.snapshot()["zoom"], json!(1.0));
    }
}
