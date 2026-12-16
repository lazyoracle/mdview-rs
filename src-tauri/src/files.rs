//! File-system helpers: Markdown detection, path resolution, document I/O.

use serde::Serialize;
use std::fs;
use std::io;
use std::path::{Component, Path, PathBuf};
use std::time::UNIX_EPOCH;

pub const MARKDOWN_EXTENSIONS: [&str; 5] = ["md", "markdown", "mdown", "mkd", "mkdn"];

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct LoadedDocument {
    pub path: String,
    pub name: String,
    pub directory: String,
    pub content: String,
    pub mtime_ms: f64,
}

fn extension_lower(path: &Path) -> Option<String> {
    path.extension()
        .map(|ext| ext.to_string_lossy().to_ascii_lowercase())
}

pub fn is_markdown_path(path: &Path) -> bool {
    extension_lower(path).is_some_and(|ext| MARKDOWN_EXTENSIONS.contains(&ext.as_str()))
}

/// Resolves `path` against `base` and normalizes `.`/`..` lexically,
/// mirroring Node's `path.resolve`.
pub fn resolve(path: &Path, base: &Path) -> PathBuf {
    let joined = if path.is_absolute() {
        path.to_path_buf()
    } else {
        base.join(path)
    };
    let mut out = PathBuf::from("/");
    for component in joined.components() {
        match component {
            Component::Normal(part) => out.push(part),
            Component::ParentDir => {
                out.pop();
            }
            Component::RootDir | Component::CurDir | Component::Prefix(_) => {}
        }
    }
    out
}

pub fn resolve_from_cwd(path: &Path) -> PathBuf {
    let cwd = std::env::current_dir().unwrap_or_else(|_| PathBuf::from("/"));
    resolve(path, &cwd)
}

/// Picks existing Markdown files out of command-line arguments.
pub fn markdown_args<I, S>(args: I, cwd: &Path) -> Vec<PathBuf>
where
    I: IntoIterator<Item = S>,
    S: AsRef<str>,
{
    args.into_iter()
        .filter(|arg| !arg.as_ref().is_empty() && !arg.as_ref().starts_with('-'))
        .map(|arg| resolve(Path::new(arg.as_ref()), cwd))
        .filter(|path| path.is_file() && is_markdown_path(path))
        .collect()
}

fn describe(path: &Path, content: String) -> io::Result<LoadedDocument> {
    let metadata = fs::metadata(path)?;
    let mtime_ms = metadata
        .modified()
        .ok()
        .and_then(|time| time.duration_since(UNIX_EPOCH).ok())
        .map_or(0.0, |d| d.as_secs_f64() * 1000.0);
    Ok(LoadedDocument {
        path: path.to_string_lossy().into_owned(),
        name: path
            .file_name()
            .map(|n| n.to_string_lossy().into_owned())
            .unwrap_or_default(),
        directory: path
            .parent()
            .map(|p| p.to_string_lossy().into_owned())
            .unwrap_or_else(|| "/".into()),
        content,
        mtime_ms,
    })
}

pub fn read_document(path: &Path) -> io::Result<LoadedDocument> {
    let bytes = fs::read(path)?;
    let content = match String::from_utf8(bytes) {
        Ok(text) => text,
        Err(err) => String::from_utf8_lossy(err.as_bytes()).into_owned(),
    };
    describe(path, content)
}

pub fn write_document(path: &Path, content: &str) -> io::Result<LoadedDocument> {
    fs::write(path, content)?;
    describe(path, content.to_owned())
}

pub fn image_content_type(path: &Path) -> Option<&'static str> {
    Some(match extension_lower(path)?.as_str() {
        "apng" => "image/apng",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "gif" => "image/gif",
        "ico" => "image/x-icon",
        "jpeg" | "jpg" => "image/jpeg",
        "png" => "image/png",
        "svg" => "image/svg+xml",
        "webp" => "image/webp",
        _ => return None,
    })
}

/// Default file name for the PDF export dialog.
pub fn pdf_file_name(value: Option<&str>) -> String {
    let trimmed = value
        .map(str::trim)
        .filter(|v| !v.is_empty())
        .unwrap_or("markdown.pdf");
    let name = Path::new(trimmed)
        .file_name()
        .map(|n| n.to_string_lossy().into_owned())
        .unwrap_or_else(|| "markdown.pdf".into());
    ensure_pdf_extension(&name)
}

pub fn ensure_pdf_extension(value: &str) -> String {
    if extension_lower(Path::new(value)).as_deref() == Some("pdf") {
        value.to_owned()
    } else {
        format!("{value}.pdf")
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn detects_markdown_extensions_case_insensitively() {
        assert!(is_markdown_path(Path::new("/a/README.MD")));
        assert!(is_markdown_path(Path::new("notes.mkdn")));
        assert!(!is_markdown_path(Path::new("notes.txt")));
        assert!(!is_markdown_path(Path::new("md")));
    }

    #[test]
    fn resolves_like_node_path_resolve() {
        let base = Path::new("/home/user/docs");
        assert_eq!(
            resolve(Path::new("../a/./b.md"), base),
            PathBuf::from("/home/user/a/b.md")
        );
        assert_eq!(
            resolve(Path::new("/x/../../y.md"), base),
            PathBuf::from("/y.md")
        );
    }

    #[test]
    fn markdown_args_filters_flags_and_missing_files() {
        let dir = tempfile::tempdir().unwrap();
        fs::write(dir.path().join("a.md"), "# A").unwrap();
        fs::write(dir.path().join("b.txt"), "B").unwrap();
        let args = [
            "/Applications/MDView.app/Contents/MacOS/mdview-rs",
            "-psn_0_1",
            "a.md",
            "b.txt",
            "missing.md",
        ];
        let found = markdown_args(args, dir.path());
        assert_eq!(found, vec![resolve(Path::new("a.md"), dir.path())]);
    }

    #[test]
    fn reads_and_writes_documents() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("doc.md");
        let written = write_document(&path, "héllo").unwrap();
        assert_eq!(written.name, "doc.md");
        assert!(written.mtime_ms > 0.0);
        fs::write(&path, [0x66, 0xff, 0x6f]).unwrap();
        assert_eq!(read_document(&path).unwrap().content, "f\u{fffd}o");
    }

    #[test]
    fn image_types_and_pdf_names() {
        assert_eq!(image_content_type(Path::new("x.JPG")), Some("image/jpeg"));
        assert_eq!(image_content_type(Path::new("x.md")), None);
        assert_eq!(pdf_file_name(Some("notes.pdf")), "notes.pdf");
        assert_eq!(pdf_file_name(Some("../dir/report")), "report.pdf");
        assert_eq!(pdf_file_name(Some("   ")), "markdown.pdf");
        assert_eq!(pdf_file_name(None), "markdown.pdf");
        assert_eq!(ensure_pdf_extension("/tmp/out"), "/tmp/out.pdf");
        assert_eq!(ensure_pdf_extension("/tmp/out.PDF"), "/tmp/out.PDF");
    }
}
