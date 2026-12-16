//! Watches open documents for external changes.
//!
//! Each file's parent directory is watched (non-recursively) instead of the
//! file itself, so atomic saves (write temp file + rename) made by editors are
//! detected reliably. Events are debounced per file.

use notify::{Event, RecommendedWatcher, RecursiveMode, Watcher};
use std::collections::{HashMap, HashSet};
use std::path::{Path, PathBuf};
use std::sync::mpsc::{self, RecvTimeoutError, Sender};
use std::sync::{Arc, Mutex};
use std::time::{Duration, Instant};

pub const DEBOUNCE: Duration = Duration::from_millis(160);

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ChangeKind {
    Change,
    Unlink,
}

impl ChangeKind {
    pub fn as_str(self) -> &'static str {
        match self {
            Self::Change => "change",
            Self::Unlink => "unlink",
        }
    }
}

type Callback = Arc<dyn Fn(PathBuf, ChangeKind) + Send + Sync>;

#[derive(Default)]
struct Registry {
    /// Event key (canonical path) -> paths as the renderer knows them.
    keys: HashMap<PathBuf, HashSet<PathBuf>>,
    /// Watched directories -> number of registrations.
    dirs: HashMap<PathBuf, usize>,
    /// Renderer path -> (event keys, watched dirs) registered for it.
    files: HashMap<PathBuf, (Vec<PathBuf>, Vec<PathBuf>)>,
}

pub struct FileWatcher {
    watcher: Option<RecommendedWatcher>,
    registry: Arc<Mutex<Registry>>,
    callback: Callback,
}

fn canonical_keys(path: &Path) -> (Vec<PathBuf>, Vec<PathBuf>) {
    let mut keys = vec![path.to_path_buf()];
    let mut dirs = Vec::new();
    if let (Some(parent), Some(name)) = (path.parent(), path.file_name()) {
        let parent = parent
            .canonicalize()
            .unwrap_or_else(|_| parent.to_path_buf());
        keys.push(parent.join(name));
        dirs.push(parent);
    }
    // Follow a symlinked document to the file that actually changes.
    if let Ok(target) = path.canonicalize() {
        if let Some(parent) = target.parent() {
            dirs.push(parent.to_path_buf());
        }
        keys.push(target);
    }
    keys.sort();
    keys.dedup();
    dirs.sort();
    dirs.dedup();
    (keys, dirs)
}

impl FileWatcher {
    pub fn new(callback: impl Fn(PathBuf, ChangeKind) + Send + Sync + 'static) -> Self {
        let registry = Arc::new(Mutex::new(Registry::default()));
        let callback: Callback = Arc::new(callback);
        let (tx, rx) = mpsc::channel::<PathBuf>();
        spawn_debouncer(rx, callback.clone());

        let event_registry = registry.clone();
        let watcher = notify::recommended_watcher(move |result: notify::Result<Event>| {
            let Ok(event) = result else { return };
            dispatch(&event_registry, &tx, &event.paths);
        })
        .map_err(|err| eprintln!("file watcher unavailable: {err}"))
        .ok();

        Self {
            watcher,
            registry,
            callback,
        }
    }

    /// Replaces the watched set with `paths`.
    pub fn set_paths(&mut self, paths: &[PathBuf]) {
        let next: HashSet<PathBuf> = paths.iter().cloned().collect();
        let mut registry = self.registry.lock().unwrap();

        let stale: Vec<PathBuf> = registry
            .files
            .keys()
            .filter(|p| !next.contains(*p))
            .cloned()
            .collect();
        for path in stale {
            let (keys, dirs) = registry.files.remove(&path).unwrap_or_default();
            for key in keys {
                if let Some(set) = registry.keys.get_mut(&key) {
                    set.remove(&path);
                    if set.is_empty() {
                        registry.keys.remove(&key);
                    }
                }
            }
            for dir in dirs {
                let remaining = registry.dirs.get(&dir).copied().unwrap_or(1) - 1;
                if remaining == 0 {
                    registry.dirs.remove(&dir);
                    if let Some(watcher) = self.watcher.as_mut() {
                        let _ = watcher.unwatch(&dir);
                    }
                } else {
                    registry.dirs.insert(dir, remaining);
                }
            }
        }

        for path in next {
            if registry.files.contains_key(&path) {
                continue;
            }
            if !path.exists() {
                (self.callback)(path, ChangeKind::Unlink);
                continue;
            }
            let (keys, dirs) = canonical_keys(&path);
            let mut watched_dirs = Vec::new();
            for dir in dirs {
                let count = registry.dirs.get(&dir).copied().unwrap_or(0);
                if count == 0 {
                    let ok = self
                        .watcher
                        .as_mut()
                        .is_some_and(|w| w.watch(&dir, RecursiveMode::NonRecursive).is_ok());
                    if !ok {
                        continue;
                    }
                }
                registry.dirs.insert(dir.clone(), count + 1);
                watched_dirs.push(dir);
            }
            if watched_dirs.is_empty() {
                (self.callback)(path, ChangeKind::Unlink);
                continue;
            }
            for key in &keys {
                registry
                    .keys
                    .entry(key.clone())
                    .or_default()
                    .insert(path.clone());
            }
            registry.files.insert(path, (keys, watched_dirs));
        }
    }
}

fn dispatch(registry: &Mutex<Registry>, tx: &Sender<PathBuf>, paths: &[PathBuf]) {
    let registry = registry.lock().unwrap();
    for event_path in paths {
        let mut candidates = vec![event_path.clone()];
        if let (Some(parent), Some(name)) = (event_path.parent(), event_path.file_name())
            && let Ok(parent) = parent.canonicalize()
        {
            candidates.push(parent.join(name));
        }
        for candidate in candidates {
            if let Some(targets) = registry.keys.get(&candidate) {
                for target in targets {
                    let _ = tx.send(target.clone());
                }
            }
        }
    }
}

fn spawn_debouncer(rx: mpsc::Receiver<PathBuf>, callback: Callback) {
    std::thread::Builder::new()
        .name("mdview-watch-debounce".into())
        .spawn(move || {
            let mut pending: HashMap<PathBuf, Instant> = HashMap::new();
            loop {
                let timeout = pending
                    .values()
                    .min()
                    .map_or(Duration::from_secs(3600), |d| {
                        d.saturating_duration_since(Instant::now())
                    });
                match rx.recv_timeout(timeout) {
                    Ok(path) => {
                        pending.insert(path, Instant::now() + DEBOUNCE);
                    }
                    Err(RecvTimeoutError::Timeout) => {}
                    Err(RecvTimeoutError::Disconnected) => return,
                }
                let now = Instant::now();
                let due: Vec<PathBuf> = pending
                    .iter()
                    .filter(|(_, d)| **d <= now)
                    .map(|(p, _)| p.clone())
                    .collect();
                for path in due {
                    pending.remove(&path);
                    let kind = if path.exists() {
                        ChangeKind::Change
                    } else {
                        ChangeKind::Unlink
                    };
                    callback(path, kind);
                }
            }
        })
        .expect("spawn debounce thread");
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::fs;

    fn wait_for(rx: &mpsc::Receiver<(PathBuf, ChangeKind)>, path: &Path, kind: ChangeKind) -> bool {
        let deadline = Instant::now() + Duration::from_secs(8);
        while Instant::now() < deadline {
            if let Ok((p, k)) = rx.recv_timeout(Duration::from_millis(200))
                && p == path
                && k == kind
            {
                return true;
            }
        }
        false
    }

    #[test]
    fn reports_changes_atomic_saves_and_deletes() {
        let dir = tempfile::tempdir().unwrap();
        // Use the non-canonical temp path (e.g. /var/... rather than /private/var/...).
        let file = dir.path().join("doc.md");
        fs::write(&file, "one").unwrap();

        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let mut watcher = FileWatcher::new(move |p, k| {
            let _ = tx.lock().unwrap().send((p, k));
        });
        watcher.set_paths(std::slice::from_ref(&file));
        std::thread::sleep(Duration::from_millis(300));

        fs::write(&file, "two").unwrap();
        assert!(wait_for(&rx, &file, ChangeKind::Change), "direct write");

        let tmp = dir.path().join(".doc.md.tmp");
        fs::write(&tmp, "three").unwrap();
        fs::rename(&tmp, &file).unwrap();
        assert!(wait_for(&rx, &file, ChangeKind::Change), "atomic save");

        fs::remove_file(&file).unwrap();
        assert!(wait_for(&rx, &file, ChangeKind::Unlink), "delete");
    }

    #[test]
    fn missing_files_report_unlink_immediately() {
        let (tx, rx) = mpsc::channel();
        let tx = Mutex::new(tx);
        let mut watcher = FileWatcher::new(move |p, k| {
            let _ = tx.lock().unwrap().send((p, k));
        });
        let missing = PathBuf::from("/definitely/not/here.md");
        watcher.set_paths(std::slice::from_ref(&missing));
        assert_eq!(
            rx.recv_timeout(Duration::from_secs(1)).unwrap(),
            (missing, ChangeKind::Unlink)
        );
    }
}
