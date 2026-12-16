//! `mdasset://` URI scheme serving local images referenced by Markdown files.
//!
//! The renderer rewrites local image references to
//! `mdasset://localhost/<percent-encoded absolute path>?v=<asset version>`.
//! Responses are never cached, so refreshing a document always shows the
//! current image on disk. Only image files are served.

use crate::files::image_content_type;
use percent_encoding::percent_decode_str;
use std::path::{Path, PathBuf};
use tauri::http::{Request, Response, StatusCode, header};

pub const SCHEME: &str = "mdasset";

pub fn path_from_uri_path(uri_path: &str) -> Option<PathBuf> {
    let decoded = percent_decode_str(uri_path).decode_utf8().ok()?;
    let path = Path::new(decoded.as_ref());
    if !path.is_absolute() {
        return None;
    }
    Some(crate::files::resolve(path, Path::new("/")))
}

pub fn respond(request: &Request<Vec<u8>>) -> Response<Vec<u8>> {
    let error = |status: StatusCode| {
        Response::builder()
            .status(status)
            .header(header::CACHE_CONTROL, "no-store")
            .body(Vec::new())
            .expect("static response is valid")
    };

    let Some(path) = path_from_uri_path(request.uri().path()) else {
        return error(StatusCode::BAD_REQUEST);
    };
    let Some(content_type) = image_content_type(&path) else {
        return error(StatusCode::FORBIDDEN);
    };
    match std::fs::read(&path) {
        Ok(bytes) => Response::builder()
            .status(StatusCode::OK)
            .header(header::CONTENT_TYPE, content_type)
            .header(header::CACHE_CONTROL, "no-store")
            .body(bytes)
            .unwrap_or_else(|_| error(StatusCode::INTERNAL_SERVER_ERROR)),
        Err(err) if err.kind() == std::io::ErrorKind::NotFound => error(StatusCode::NOT_FOUND),
        Err(_) => error(StatusCode::FORBIDDEN),
    }
}

#[cfg(test)]
mod tests {
    use super::*;

    fn get(uri: &str) -> Response<Vec<u8>> {
        respond(&Request::builder().uri(uri).body(Vec::new()).unwrap())
    }

    #[test]
    fn decodes_paths() {
        assert_eq!(
            path_from_uri_path("/Users/a%20b/img%23.png"),
            Some(PathBuf::from("/Users/a b/img#.png"))
        );
        assert_eq!(
            path_from_uri_path("/a/../b.png"),
            Some(PathBuf::from("/b.png"))
        );
    }

    #[test]
    fn serves_images_only() {
        let dir = tempfile::tempdir().unwrap();
        let image = dir.path().join("pic one.png");
        std::fs::write(&image, b"png-bytes").unwrap();
        std::fs::write(dir.path().join("secret.txt"), b"nope").unwrap();
        let base = dir.path().to_string_lossy().replace(' ', "%20");

        let ok = get(&format!("mdasset://localhost{base}/pic%20one.png?v=1"));
        assert_eq!(ok.status(), StatusCode::OK);
        assert_eq!(ok.headers()[header::CONTENT_TYPE], "image/png");
        assert_eq!(ok.body(), b"png-bytes");

        assert_eq!(
            get(&format!("mdasset://localhost{base}/secret.txt")).status(),
            StatusCode::FORBIDDEN
        );
        assert_eq!(
            get(&format!("mdasset://localhost{base}/missing.png")).status(),
            StatusCode::NOT_FOUND
        );
    }
}
