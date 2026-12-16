//! Update checks against GitHub Releases.
//!
//! mdviewer's Electron build used electron-updater for in-place installs on
//! Linux/Windows. MDView is distributed as an ad-hoc signed macOS bundle, so
//! instead of replacing itself it checks the latest GitHub release and offers
//! to open the download page. Startup checks honour "Skip This Version".

use serde::Deserialize;
use std::cmp::Ordering;
use std::process::Command;

pub const RELEASES_API: &str = "https://api.github.com/repos/lazyoracle/mdview-rs/releases/latest";
pub const RELEASES_PAGE: &str = "https://github.com/lazyoracle/mdview-rs/releases";

#[derive(Debug, Deserialize)]
pub struct Release {
    pub tag_name: String,
    pub html_url: Option<String>,
    #[serde(default)]
    pub draft: bool,
    #[serde(default)]
    pub prerelease: bool,
}

impl Release {
    pub fn version(&self) -> &str {
        self.tag_name.trim_start_matches(['v', 'V'])
    }
}

#[derive(Debug, PartialEq, Eq)]
pub enum CheckResult {
    UpToDate,
    Available {
        version: String,
        url: String,
    },
    /// No release has been published yet.
    NoReleases,
}

/// Fetches the latest release using the system `curl` (always present on
/// macOS), which keeps an HTTP/TLS stack out of the binary.
pub fn fetch_latest() -> Result<Option<Release>, String> {
    let output = Command::new("/usr/bin/curl")
        .args([
            "--silent",
            "--show-error",
            "--location",
            "--max-time",
            "15",
            "--header",
            "Accept: application/vnd.github+json",
            "--header",
            "User-Agent: mdview-rs-update-check",
            "--write-out",
            "\n%{http_code}",
            RELEASES_API,
        ])
        .output()
        .map_err(|err| format!("Could not run curl: {err}"))?;
    if !output.status.success() {
        return Err(String::from_utf8_lossy(&output.stderr).trim().to_owned());
    }
    let text = String::from_utf8_lossy(&output.stdout);
    let (body, status) = text.rsplit_once('\n').unwrap_or((&text, ""));
    match status.trim() {
        "200" => serde_json::from_str(body)
            .map(Some)
            .map_err(|err| format!("Unexpected response: {err}")),
        "404" => Ok(None),
        other => Err(format!("GitHub returned HTTP {other}")),
    }
}

pub fn evaluate(current: &str, latest: Option<Release>) -> CheckResult {
    match latest {
        None => CheckResult::NoReleases,
        Some(release) if release.draft || release.prerelease => CheckResult::UpToDate,
        Some(release) if compare_versions(release.version(), current) == Ordering::Greater => {
            CheckResult::Available {
                version: release.version().to_owned(),
                url: release
                    .html_url
                    .clone()
                    .unwrap_or_else(|| RELEASES_PAGE.to_owned()),
            }
        }
        Some(_) => CheckResult::UpToDate,
    }
}

/// Compares dotted numeric versions; a pre-release suffix sorts before the
/// plain version (`1.2.0-beta < 1.2.0`).
pub fn compare_versions(a: &str, b: &str) -> Ordering {
    fn split(v: &str) -> (Vec<u64>, bool) {
        let (core, pre) = match v.split_once(['-', '+']) {
            Some((core, _)) => (core, v.contains('-')),
            None => (v, false),
        };
        (
            core.split('.').map(|p| p.parse().unwrap_or(0)).collect(),
            pre,
        )
    }
    let (mut a_parts, a_pre) = split(a);
    let (mut b_parts, b_pre) = split(b);
    let len = a_parts.len().max(b_parts.len());
    a_parts.resize(len, 0);
    b_parts.resize(len, 0);
    a_parts.cmp(&b_parts).then(b_pre.cmp(&a_pre))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn release(tag: &str) -> Release {
        Release {
            tag_name: tag.into(),
            html_url: Some("https://example.test/r".into()),
            draft: false,
            prerelease: false,
        }
    }

    #[test]
    fn compares_versions() {
        assert_eq!(compare_versions("0.10.0", "0.9.9"), Ordering::Greater);
        assert_eq!(compare_versions("1.2", "1.2.0"), Ordering::Equal);
        assert_eq!(compare_versions("1.2.0-beta.1", "1.2.0"), Ordering::Less);
        assert_eq!(compare_versions("1.2.1", "1.2.1-rc"), Ordering::Greater);
    }

    #[test]
    fn evaluates_release() {
        assert_eq!(evaluate("0.2.0", None), CheckResult::NoReleases);
        assert_eq!(
            evaluate("0.2.0", Some(release("v0.2.0"))),
            CheckResult::UpToDate
        );
        assert_eq!(
            evaluate("0.2.0", Some(release("v0.3.0"))),
            CheckResult::Available {
                version: "0.3.0".into(),
                url: "https://example.test/r".into()
            }
        );
        let mut pre = release("v9.0.0");
        pre.prerelease = true;
        assert_eq!(evaluate("0.2.0", Some(pre)), CheckResult::UpToDate);
    }
}
