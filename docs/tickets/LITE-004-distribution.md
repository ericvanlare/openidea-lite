# LITE-004 · Install Lite on macOS

**Status** Planned · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Updates](LITE-005-updates.md)

Someone with a clean Apple Silicon Mac should be able to open Lite from a Finder download or a Homebrew install without cloning the repository, installing developer tools or signing in to GitHub.

## First step

Rehearse packaging locally with a disposable app and a temporary destination. Build the DMG and ZIP from the same bundle, mount or extract each, and compare the app identity, version, architecture, icon, launcher and signature. Keep the rehearsal private. The [existing ZIP verification](../../lite/verify_macos.sh) is a starting point.

## Done when

- [ ] The README links to a signed, notarized Apple Silicon DMG with an Applications shortcut. Each release also offers a ZIP, checksums, source revisions, release notes and links to previous versions.
- [ ] A versioned Lite Homebrew cask installs the same Stable app and declares its self-update behavior. Adapt the [upstream cask generator](../../scripts/homebrew-cask.ts) without touching the upstream tap.
- [ ] A user can replace a local Lite build and keep settings and sessions. Detect an existing copy in either Applications folder and explain how to avoid duplicates. Leave upstream OpenIDEA and existing shell commands alone.
- [ ] A user can opt into the [command-line launcher](../../src/features/app/cliCommand.ts) and open a project from the terminal. Handle an existing `openidea` command without silently replacing it.

## Verification

Automate bundle and checksum checks for both archives. On a clean Mac, test a browser download with Gatekeeper enabled, first launch, opening a folder and launching again from Spotlight. Repeat with Homebrew. Verify one installed Lite app and the expected update channel. Test a Homebrew upgrade after an in-app update and confirm it preserves the newer version and profile.

Record the release, macOS version and results here. Publish install instructions only for paths that have passed.
