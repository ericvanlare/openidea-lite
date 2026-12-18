#!/usr/bin/env bash
# Check the app from the actual updater archive and zip that same copy for first installs.
set -euo pipefail
out="$PWD/target/lite-release"
mkdir "$out"
archive="$PWD/target/release/bundle/macos/OpenIDEA Lite.app.tar.gz"
cp "$archive" "$out/OpenIDEA-Lite.app.tar.gz"
cp "$archive.sig" "$out/OpenIDEA-Lite.app.tar.gz.sig"
mkdir "$out/check"
cd "$out/check"
tar -xzf "$archive"
app="OpenIDEA Lite.app"
plist="$app/Contents/Info.plist"
test "$(plutil -extract CFBundleIdentifier raw "$plist")" = local.openidea.lite
test "$(plutil -extract CFBundleShortVersionString raw "$plist")" = "1.0.$GITHUB_RUN_NUMBER"
test "$(plutil -extract CFBundleExecutable raw "$plist")" = openidea
test "$(lipo -archs "$app/Contents/MacOS/openidea")" = arm64
test -x "$app/Contents/Resources/bin/openidea"
codesign --verify --deep --strict "$app"
identity=$(codesign -dv --verbose=4 "$app" 2>&1)
grep -q '^Authority=Developer ID Application:' <<<"$identity"
grep -Fxq "TeamIdentifier=${APPLE_TEAM_ID:?}" <<<"$identity"
xcrun stapler validate "$app"
spctl --assess --type execute "$app"
ditto -c -k --norsrc --keepParent "$app" "$out/OpenIDEA-Lite.zip"
