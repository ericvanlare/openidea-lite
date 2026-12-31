#!/usr/bin/env bash
# Offline LITE-005 proof. Requires the workspace Cargo cache and Minisign 2.
set -euo pipefail
umask 077
cd "$(dirname "$0")/.."
export CARGO_PROFILE_DEV_DEBUG=0
export CARGO_TARGET_DIR="$PWD/target/lite-updater-proof"
work=$(mktemp -d)
trap 'rm -rf "$work"' EXIT
cp Cargo.lock "$work"
cp lite/test_updater.rs "$work/main.rs"
cp lite/{macos_update,test_macos_update,nightly_feed}.rs "$work/"
cd "$work"
cat > Cargo.toml <<'TOML'
[package]
name = "lite-updater-proof"
version = "1.0.9"
edition = "2024"
[workspace]
[[bin]]
name = "proof"
path = "main.rs"
[dependencies]
tauri = { version = "2", default-features = false, features = ["test"] }
tauri-plugin-updater = "2"
minisign-verify = "0.3"
base64 = "0.23"
serde_json = "1"
serde = {version = "1", features = ["derive"]}
tempfile = "3"
libc = "0.2"
zip = { version = "9", default-features = false, features = ["deflate"] }
TOML

printf 'one approved archive' > archive
for channel in stable nightly; do
    minisign -G -E -W -s "$channel.key" -p "$channel.pub" >/dev/null
done
cargo run --offline --quiet -j 2
if [[ $(uname) == Darwin ]]; then cargo test --offline --quiet -j 2; fi
