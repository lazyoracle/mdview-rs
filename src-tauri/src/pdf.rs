//! Just enough PDF reading and editing for the document information
//! dictionary (`/Title`, `/Author`) of the files the system writes.

/// Where the value that follows `key` (like `/Author`) starts and ends, for a
/// literal `( ... )` or hexadecimal `< ... >` string.
fn value_span(bytes: &[u8], key: &[u8], from: usize) -> Option<(usize, usize)> {
    let mut at = from;
    while let Some(found) = find(bytes, key, at) {
        let mut start = found + key.len();
        at = start;
        // `/Authors` or `/AuthorX` are other keys.
        if bytes
            .get(start)
            .is_some_and(|b| !b.is_ascii_whitespace() && !matches!(b, b'(' | b'<' | b'/' | b'['))
        {
            continue;
        }
        while bytes.get(start).is_some_and(u8::is_ascii_whitespace) {
            start += 1;
        }
        match bytes.get(start) {
            Some(b'(') => {
                let mut depth = 0usize;
                let mut i = start;
                while i < bytes.len() {
                    match bytes[i] {
                        b'\\' => i += 1,
                        b'(' => depth += 1,
                        b')' => {
                            depth -= 1;
                            if depth == 0 {
                                return Some((start, i + 1));
                            }
                        }
                        _ => {}
                    }
                    i += 1;
                }
                return None;
            }
            Some(b'<') if bytes.get(start + 1) != Some(&b'<') => {
                let end = bytes[start..].iter().position(|&b| b == b'>')? + start + 1;
                return Some((start, end));
            }
            _ => {}
        }
    }
    None
}

fn find(haystack: &[u8], needle: &[u8], from: usize) -> Option<usize> {
    haystack
        .get(from..)?
        .windows(needle.len())
        .position(|w| w == needle)
        .map(|i| i + from)
}

fn decode_text(raw: &[u8]) -> String {
    if let Some(units) = raw.strip_prefix(&[0xFE, 0xFF]) {
        let (pairs, _) = units.as_chunks::<2>();
        let units: Vec<u16> = pairs.iter().map(|&pair| u16::from_be_bytes(pair)).collect();
        String::from_utf16_lossy(&units)
    } else if let Some(utf8) = raw.strip_prefix(&[0xEF, 0xBB, 0xBF]) {
        String::from_utf8_lossy(utf8).into_owned()
    } else {
        // PDFDocEncoding is Latin-1 for everything printable.
        raw.iter().map(|&b| b as char).collect()
    }
}

fn decode_literal(inner: &[u8]) -> Vec<u8> {
    let mut out = Vec::new();
    let mut i = 0;
    while i < inner.len() {
        if inner[i] != b'\\' {
            out.push(inner[i]);
            i += 1;
            continue;
        }
        i += 1;
        match inner.get(i) {
            Some(b'n') => out.push(b'\n'),
            Some(b'r') => out.push(b'\r'),
            Some(b't') => out.push(b'\t'),
            Some(b'b') => out.push(8),
            Some(b'f') => out.push(12),
            Some(b'\r') => {
                // A backslash before a line break continues the line.
                if inner.get(i + 1) == Some(&b'\n') {
                    i += 1;
                }
            }
            Some(b'\n') => {}
            Some(d @ b'0'..=b'7') => {
                let mut value = u32::from(d - b'0');
                for _ in 0..2 {
                    match inner.get(i + 1) {
                        Some(d @ b'0'..=b'7') => {
                            value = value * 8 + u32::from(d - b'0');
                            i += 1;
                        }
                        _ => break,
                    }
                }
                out.push(value as u8);
            }
            Some(&other) => out.push(other),
            None => {}
        }
        i += 1;
    }
    out
}

fn decode_hex(inner: &[u8]) -> Vec<u8> {
    let digits: Vec<u8> = inner
        .iter()
        .filter_map(|&b| (b as char).to_digit(16).map(|d| d as u8))
        .collect();
    digits
        .chunks(2)
        .map(|pair| (pair[0] << 4) | pair.get(1).copied().unwrap_or(0))
        .collect()
}

/// The text of an information dictionary field such as `/Title`. When a name
/// is written more than once (an outline entry has a `/Title` too), the last
/// one is the document's: the information dictionary is the last object.
pub fn info_field(bytes: &[u8], key: &str) -> Option<String> {
    let key = format!("/{key}");
    let mut found = None;
    let mut from = 0;
    while let Some((start, end)) = value_span(bytes, key.as_bytes(), from) {
        found = Some((start, end));
        from = end;
    }
    let (start, end) = found?;
    let inner = &bytes[start + 1..end - 1];
    let raw = if bytes[start] == b'(' {
        decode_literal(inner)
    } else {
        decode_hex(inner)
    };
    Some(decode_text(&raw))
}

/// Empties every `/Author` string in place. The empty string is padded with
/// spaces to the old length, so no byte offset in the file moves and its
/// cross-reference table stays valid. Returns whether anything changed.
pub fn blank_author(bytes: &mut [u8]) -> bool {
    let mut changed = false;
    let mut from = 0;
    while let Some((start, end)) = value_span(bytes, b"/Author", from) {
        from = end;
        let empty: &[u8] = if bytes[start] == b'(' { b"()" } else { b"<>" };
        if &bytes[start..start + 2] == empty && bytes[start + 2..end].iter().all(|&b| b == b' ') {
            continue;
        }
        bytes[start..start + 2].copy_from_slice(empty);
        bytes[start + 2..end].fill(b' ');
        changed = true;
    }
    changed
}

/// Applies [`blank_author`] to a file the system just wrote.
pub fn blank_author_in_file(path: &std::path::Path) -> std::io::Result<()> {
    let mut bytes = std::fs::read(path)?;
    if blank_author(&mut bytes) {
        std::fs::write(path, bytes)?;
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    const INFO: &[u8] =
        b"<< /Title (Project plan) /Author (Some Person) /Producer (Quartz) >>\nxref\n0 1\n";

    #[test]
    fn reads_literal_fields() {
        assert_eq!(info_field(INFO, "Title").as_deref(), Some("Project plan"));
        assert_eq!(info_field(INFO, "Author").as_deref(), Some("Some Person"));
        assert_eq!(info_field(INFO, "Subject"), None);
    }

    #[test]
    fn reads_escapes_nesting_and_the_last_occurrence() {
        assert_eq!(
            info_field(b"/Title (a \\(b\\) (c) \\\\ \\101\\n)", "Title").as_deref(),
            Some("a (b) (c) \\ A\n")
        );
        assert_eq!(
            info_field(b"/Title (Outline) ... /Title (Real)", "Title").as_deref(),
            Some("Real")
        );
        assert_eq!(info_field(b"/Titles (x)", "Title"), None);
    }

    #[test]
    fn reads_utf16_and_hex_strings() {
        // "Hé" as UTF-16BE with a byte order mark, hexadecimal and literal.
        assert_eq!(
            info_field(b"/Title <FEFF004800E9>", "Title").as_deref(),
            Some("Hé")
        );
        assert_eq!(
            info_field(b"/Title <48 69>", "Title").as_deref(),
            Some("Hi")
        );
        assert_eq!(
            info_field(b"/Title (\xFE\xFF\x00H\x00\xE9)", "Title").as_deref(),
            Some("Hé")
        );
        assert_eq!(info_field(b"/Title ()", "Title").as_deref(), Some(""));
    }

    #[test]
    fn blanks_the_author_without_moving_anything() {
        let mut bytes = INFO.to_vec();
        assert!(blank_author(&mut bytes));
        assert_eq!(bytes.len(), INFO.len());
        assert_eq!(info_field(&bytes, "Author").as_deref(), Some(""));
        assert_eq!(info_field(&bytes, "Title").as_deref(), Some("Project plan"));
        assert!(bytes.ends_with(b"xref\n0 1\n"));
        // Nothing left to change the second time.
        assert!(!blank_author(&mut bytes));
    }

    #[test]
    fn blanks_hex_and_escaped_authors() {
        let mut hex = b"/Author <FEFF004100420043> /Title (T)".to_vec();
        assert!(blank_author(&mut hex));
        assert_eq!(info_field(&hex, "Author").as_deref(), Some(""));
        assert_eq!(info_field(&hex, "Title").as_deref(), Some("T"));

        let mut escaped = b"/Author (A \\) B) /Title (T)".to_vec();
        assert!(blank_author(&mut escaped));
        assert_eq!(info_field(&escaped, "Author").as_deref(), Some(""));
        assert_eq!(info_field(&escaped, "Title").as_deref(), Some("T"));
    }

    #[test]
    fn a_file_without_an_author_is_left_alone() {
        let mut bytes = b"<< /Title (T) >>".to_vec();
        assert!(!blank_author(&mut bytes));
        assert_eq!(bytes, b"<< /Title (T) >>");
    }

    #[test]
    fn blanks_a_file_on_disk() {
        let dir = tempfile::tempdir().unwrap();
        let path = dir.path().join("a.pdf");
        std::fs::write(&path, INFO).unwrap();
        blank_author_in_file(&path).unwrap();
        let bytes = std::fs::read(&path).unwrap();
        assert_eq!(info_field(&bytes, "Author").as_deref(), Some(""));
        assert_eq!(bytes.len(), INFO.len());
    }
}
