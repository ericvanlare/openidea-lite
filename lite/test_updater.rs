// Run through test_updater.sh in a disposable directory. No network or install.
use base64::{Engine, engine::general_purpose::STANDARD};
use serde_json::json;
use std::{fs, process::Command};
use tauri::test::{mock_builder, mock_context, noop_assets};
use tauri_plugin_updater::UpdaterExt;

#[cfg(all(test, target_os = "macos"))]
mod macos_update;
mod nightly_feed;

fn main() {
    let mut ctx = mock_context(noop_assets());
    ctx.package_info_mut().version = "1.0.9".parse().unwrap();
    ctx.config_mut().plugins.0.insert(
        "updater".into(),
        json!({"pubkey": "", "requireSignedVersion": true, "endpoints": ["https://example.invalid/latest.json"]}),
    );
    let app = mock_builder().plugin(tauri_plugin_updater::Builder::new().build()).build(ctx).unwrap();
    #[cfg(target_os = "macos")]
    if let Some(path) = std::env::var_os("LITE_TEST_ZIP") {
        let path = std::path::Path::new(&path);
        let version = std::env::var("LITE_TEST_VERSION").unwrap();
        let build = version.strip_prefix("1.0.").unwrap().parse().unwrap();
        let raw = nightly_feed::local_asset(path, build, &nightly_feed::endpoint(&version), 65536).unwrap();
        let offer = nightly_feed::manifest(&version, &raw).unwrap();
        let updater = app
            .updater_builder()
            .target(nightly_feed::TARGET)
            .pubkey(std::env::var("LITE_TEST_PUBLIC").unwrap())
            .build()
            .unwrap();
        let update = updater.restore_update(offer).unwrap().unwrap();
        let archive = nightly_feed::local_asset(path, build, update.download_url.as_str(), 768 << 20).unwrap();
        update.verify(&archive).unwrap();
        let proof = STANDARD.decode(&update.signature).unwrap();
        let signature = minisign_verify::Signature::decode(std::str::from_utf8(&proof).unwrap()).unwrap();
        assert_eq!(signature.trusted_comment(), format!("version:{version}\tchannel:nightly\ttarget:darwin-aarch64"));
        let dir = tempfile::tempdir().unwrap();
        let app = dir.path().join("OpenIDEA Lite.app");
        nightly_feed::extract(&app, &archive).unwrap();
        assert!(
            Command::new("/usr/bin/codesign")
                .args(["--verify", "--deep", "--strict"])
                .arg(&app)
                .status()
                .unwrap()
                .success()
        );
        println!("Verified signed Nightly ZIP and extracted app");
    }
    let bytes = fs::read("archive").unwrap();
    for (channel, other) in [("stable", "nightly"), ("nightly", "stable")] {
        let updater = app
            .updater_builder()
            .target("darwin-aarch64")
            .pubkey(STANDARD.encode(fs::read(format!("{channel}.pub")).unwrap()))
            .build()
            .unwrap();
        let verify = |signer: &str, comment: &str, payload: &[u8]| {
            let status = Command::new("minisign")
                .args(["-S", "-W", "-s", &format!("{signer}.key")])
                .args(["-m", "archive", "-x", "proof.sig", "-t", comment])
                .status()
                .unwrap();
            assert!(status.success());
            let signature = STANDARD.encode(fs::read("proof.sig").unwrap());
            let update = updater
                .restore_update(json!({
                    "version": "1.0.10", "platforms": {"darwin-aarch64": {
                        "url": "https://example.invalid/app.tar.gz", "signature": signature
                    }}
                }))
                .unwrap()
                .unwrap();
            if update.verify(payload).is_err() {
                return false;
            }
            let decoded = STANDARD.decode(&update.signature).unwrap();
            let sig = minisign_verify::Signature::decode(std::str::from_utf8(&decoded).unwrap()).unwrap();
            let unique = |prefix: &str, expected: &str| {
                sig.trusted_comment().split('\t').filter_map(|f| f.strip_prefix(prefix)).eq([expected])
            };
            unique("version:", &update.version) && unique("channel:", channel)
        };
        let valid = format!("version:1.0.10\tchannel:{channel}");
        assert!(verify(channel, &valid, &bytes));
        assert!(!verify(other, &valid, &bytes));
        assert!(!verify(channel, &valid, b"changed"));
        for invalid in [
            format!("version:1.0.10\tchannel:{other}"),
            format!("version:1.0.11\tchannel:{channel}"),
            format!("channel:{channel}"),
            "version:1.0.10".into(),
            format!("{valid}\tchannel:{other}"),
            format!("{valid}\tchannel:{channel}"),
            format!("{valid}\tversion:1.0.10"),
        ] {
            assert!(!verify(channel, &invalid, &bytes));
        }
    }
    println!("Both channels passed signature and signed field checks.");
}
