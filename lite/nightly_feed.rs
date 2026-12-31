//! Discover immutable releases of this fork. Never follow a URL supplied by a release.
use serde_json::Value;
use std::collections::BTreeSet;

pub const API: &str = "https://api.github.com/repos/ericvanlare/openidea-lite/releases";
const DOWNLOAD: &str = "https://github.com/ericvanlare/openidea-lite/releases/download";
const PREFIX: &str = "lite-nightly-1.0.";
pub const ARCHIVE: &str = "OpenIDEA-Lite.zip";
pub const TARGET: &str = "darwin-aarch64";

#[derive(Default)]
pub struct Nightlies(BTreeSet<u64>);

impl Nightlies {
    pub fn page(&mut self, data: &[u8]) -> Option<bool> {
        let items: Vec<Value> = serde_json::from_slice(data).ok()?;
        for item in &items {
            let tag = item["tag_name"].as_str()?;
            if item["draft"].as_bool()? || !tag.starts_with("lite-nightly-") {
                continue;
            }
            let build = tag.strip_prefix(PREFIX)?.parse::<u64>().ok()?;
            if build == 0
                || tag != format!("{PREFIX}{build}")
                || item["prerelease"] != true
                || item["immutable"] != true
                || !self.0.insert(build)
            {
                return None;
            }
        }
        Some(items.len() < 100)
    }

    pub fn latest(&self) -> Option<String> {
        self.0.last().map(|build| format!("1.0.{build}"))
    }
}

pub fn manifest(version: &str, bytes: &[u8]) -> Option<Value> {
    let data: Value = serde_json::from_slice(bytes).ok()?;
    let record = &data["platforms"][TARGET];
    let signature = record["signature"].as_str()?;
    let url = format!("{DOWNLOAD}/lite-nightly-{version}/{ARCHIVE}");
    let expected = serde_json::json!({"version": version, "platforms": {TARGET: {"signature":signature,"url":url}}});
    (data == expected && !signature.is_empty()).then_some(data)
}

pub fn endpoint(version: &str) -> String {
    format!("{DOWNLOAD}/lite-nightly-{version}/latest.json")
}

// For a pre-publication upgrade, Check Now can read a pair from the enrolled directory.
// A process selects the build number only. Neither a path, URL nor trust root is configurable.
#[cfg(target_os = "macos")]
pub fn local_asset(dir: &std::path::Path, build: u64, url: &str, limit: usize) -> Option<Vec<u8>> {
    use std::io::Read;
    use std::os::unix::fs::{MetadataExt, OpenOptionsExt};
    let version = format!("1.0.{build}");
    let name = if url == endpoint(&version) {
        "latest.json"
    } else if url == format!("{DOWNLOAD}/lite-nightly-{version}/{ARCHIVE}") {
        ARCHIVE
    } else {
        return None;
    };
    let file = std::fs::File::options()
        .read(true)
        .custom_flags(libc::O_NOFOLLOW_ANY | libc::O_NONBLOCK)
        .open(dir.join(name))
        .ok()?;
    let meta = file.metadata().ok()?;
    if build == 0
        || !meta.is_file()
        || meta.uid() != unsafe { libc::geteuid() }
        || meta.nlink() != 1
        || meta.mode() & 0o022 != 0
        || meta.len() > limit as u64
    {
        return None;
    }
    let mut bytes = Vec::with_capacity(meta.len() as usize);
    file.take(limit as u64 + 1).read_to_end(&mut bytes).ok()?;
    (bytes.len() == meta.len() as usize).then_some(bytes)
}

// The sealed app has exactly six files. Never restore arbitrary archive metadata or links.
pub fn extract(root: &std::path::Path, bytes: &[u8]) -> std::io::Result<()> {
    use std::fs;
    use std::io::{Cursor, Error, Read};
    use std::os::unix::fs::OpenOptionsExt;
    let invalid = || Error::other("Unexpected Lite ZIP");
    let mut files = BTreeSet::from([
        "Contents/CodeResources",
        "Contents/_CodeSignature/CodeResources",
        "Contents/Info.plist",
        "Contents/MacOS/openidea",
        "Contents/Resources/bin/openidea",
        "Contents/Resources/icon.icns",
    ]);
    let mut zip = zip::ZipArchive::new(Cursor::new(bytes))?;
    let mut remaining = 1 << 30;
    for index in 0..zip.len() {
        let item = zip.by_index(index)?;
        let name = item.name()?;
        let relative = name.strip_prefix("OpenIDEA Lite.app/").ok_or_else(invalid)?;
        if item.is_dir() && files.iter().any(|name| name.starts_with(relative)) {
            continue;
        }
        if !item.is_file() || !files.remove(relative) || item.size() > remaining {
            return Err(invalid());
        }
        let target = root.join(relative);
        let mode = if relative.ends_with("/openidea") { 0o755 } else { 0o644 };
        fs::create_dir_all(target.parent().ok_or_else(invalid)?)?;
        let mut file = fs::File::options().write(true).create_new(true).mode(mode).open(target)?;
        let size = item.size();
        if std::io::copy(&mut item.take(size + 1), &mut file)? != size {
            return Err(invalid());
        }
        remaining -= size;
    }
    if !files.is_empty() {
        return Err(invalid());
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;

    #[cfg(target_os = "macos")]
    #[test]
    fn offline_import_is_bound_to_the_requested_release() {
        let tmp = tempfile::tempdir().unwrap();
        let dir = tmp.path().canonicalize().unwrap();
        let url = endpoint("1.0.10");
        let file = dir.join("latest.json");
        std::fs::write(&file, b"one").unwrap();
        assert_eq!(local_asset(&dir, 10, &url, 3).unwrap(), b"one");
        assert!(local_asset(&dir, 10, &url, 2).is_none());
        assert!(local_asset(&dir, 11, &url, 3).is_none());
        assert!(local_asset(&dir, 10, "https://example.org/latest.json", 3).is_none());
        let zip = format!("{DOWNLOAD}/lite-nightly-1.0.10/{ARCHIVE}");
        std::os::unix::fs::symlink(&file, dir.join(ARCHIVE)).unwrap();
        assert!(local_asset(&dir, 10, &zip, 3).is_none());
        std::fs::hard_link(&file, dir.join("extra")).unwrap();
        assert!(local_asset(&dir, 10, &url, 3).is_none());
    }

    #[test]
    fn pinned_release_and_target() {
        let row = |name| json!({"tag_name":name,"prerelease":true,"immutable":true,"draft":false});
        let mut all = Nightlies::default();
        let rows = vec![row("lite-stable-1.0.33"); 100];
        assert_eq!(all.page(&serde_json::to_vec(&rows).unwrap()), Some(false));
        let mut draft = row("lite-nightly-1.0.99");
        draft["draft"] = true.into();
        let page = json!([draft, row("lite-nightly-1.0.9"), row("lite-nightly-1.0.10")]);
        assert_eq!(all.page(page.to_string().as_bytes()), Some(true));
        assert_eq!(all.latest().as_deref(), Some("1.0.10"));
        assert_eq!(all.page(page.to_string().as_bytes()), None);
        for bad in ["immutable", "prerelease"] {
            let mut page = page.clone();
            page[2][bad] = false.into();
            assert!(Nightlies::default().page(page.to_string().as_bytes()).is_none());
        }
        let raw = json!({"version":"1.0.10","platforms":{TARGET:{
            "url":format!("{DOWNLOAD}/lite-nightly-1.0.10/{ARCHIVE}"),"signature":"sig"}}})
        .to_string();
        assert!(manifest("1.0.10", raw.as_bytes()).is_some());
        assert!(manifest("1.0.11", raw.as_bytes()).is_none());
        for bad in [
            raw.replace("nightly", "stable"),
            raw.replace(TARGET, "darwin-x86_64"),
            raw.replace("github.com", "example.org"),
        ] {
            assert!(manifest("1.0.10", bad.as_bytes()).is_none());
        }
    }
}
