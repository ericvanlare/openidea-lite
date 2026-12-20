# Engineering design · Install OpenIDEA Lite on macOS

**Private rehearsal approved** · [LITE-004](../docs/tickets/LITE-004-distribution.md) · [Release pipeline](RELEASES.md) · [Updates](../docs/tickets/LITE-005-updates.md)

## Decision

One Apple Silicon app should reach users through a drag-to-Applications DMG, a ZIP or a versioned Homebrew cask. People should be able to verify the download, open a project and keep one Lite installation. The upstream app, shell commands and profile can coexist with Lite.

Start with a private packaging rehearsal on a Mac. Keep the installer, GitHub workflows, release credentials, tap and updater untouched. The [current verification build](../.github/workflows/lite-nightly.yml) ends at compilation. It produces no download. The [protected release job](verify_macos.sh) already verifies a signed app from the updater archive and makes a ZIP. Retain that gate until public distribution is tested.

## One input, two archives

1. Accept a trusted local copy of `OpenIDEA Lite.app` and a new output directory outside the app. Refuse an existing destination, a symlink in place of the app or an invalid identity. Check the name, bundle ID, numeric version, arm64 executable, icon, executable launcher and strict code signature. Never run the input or resign it. Ad hoc signatures are acceptable for this private test.
2. In a private temporary directory, use `ditto` to preserve the bundle. Create a ZIP with the app at its root. Use `hdiutil` to create a compressed read-only disk image containing the app and a symbolic link named Applications pointing to `/Applications`. Avoid Finder automation, a second build and new package dependencies.
3. Extract the ZIP and mount the DMG read-only without opening Finder. Check the root layout, compare the restored app files and executable permissions to the input, and repeat signature checks. Detach our mount on every exit path. If detach fails, report the mount point and preserve it for recovery. Never recursively clean a mounted directory.
4. Only after both checks pass, deliver both archives and `SHA256SUMS` together in the new directory. Never overwrite an earlier result. Avoid indexing staging bundles. A rehearsal runs locally, uses no credentials and has no path to the publisher. Keep the outputs private since developer binaries can include local build paths.

## Homebrew and migration

Prepare a Lite-only cask using the [upstream generator](../scripts/homebrew-cask.ts) as a reference. For rehearsal pin the ZIP checksum and use a local file URL. Homebrew can mount a DMG without first assessing its ticket. The ZIP carries the app’s own stapled ticket for offline assessment. Parse it locally without installing into the user's Applications folder or writing to an existing tap. For publication use a version-specific URL and the final approved Stable checksum. Restrict it to Apple Silicon macOS and install only the app. Homebrew owns upgrades of cask installations. Omit `auto_updates` and require [positive direct enrollment](UPDATES.md#one-owner-per-installation) for in-app replacement. A Nightly run cannot advance the cask.

Use the [bundled launcher](../src-tauri/cli/openidea) by absolute path. Lite [declines PATH changes](../src-tauri/src/cli.rs) so a separate `openidea` command remains intact. Avoid destructive uninstall rules and profile removal.

For the public install guide, check both `/Applications` and `~/Applications` for Lite. Quit before replacement, keep one copy, preserve its bundle ID and settings, and leave OpenIDEA alone. Explain switching installation methods and moving from a local build. A DMG alone cannot resolve duplicates. Test this manually and evaluate a first-launch check before advertising migration support.

## Public release boundary

In a later reviewed change, feed the protected job's verified app into packaging. Preserve the [Apple checks](verify_macos.sh) and updater signature verification. Sign, notarize and staple the final disk image and verify it before hashing. Keep the notarized, stapled app in the ZIP. Follow [Apple's distribution guidance](https://developer.apple.com/documentation/xcode/packaging-mac-software-for-distribution). Recheck the shipped bytes after stapling. Include release notes, source revisions and checksums. Validate the GitHub draft assets before promotion and retain the previous release on failure.

The current publisher reserves GitHub's latest release for a single feed. Resolve Stable promotion, version ordering and channel isolation with LITE-002 and LITE-005 before exposing public update links. Update a dedicated Lite tap only after Stable promotion. A failed tap update can retry against the same immutable release. Keep the current README build instructions until browser and Homebrew installation work on a clean Mac.

## Design review

[Review revision](https://github.com/ericvanlare/openidea-lite/commit/9bbc8186a177a5f799cda72cd8624cd44dbcf9d1) approved for private testing. Exercise failed detach separately. Have Homebrew parse the preview after cleanup and resolve its URL to the final ZIP, including paths with spaces. Public promotion remains a separate decision.

## Evidence required

- Exercise the native tools with a disposable signed arm64 fixture and a copy of a real Lite build. Check outputs under paths containing spaces, both checksums, the Applications link and cleanup. Reject a modified bundle, a bad identity, the wrong architecture, a missing launcher, changed contents and output collisions. Simulate a failed verification after attachment.
- For launch, use a clean Apple Silicon Mac with Gatekeeper enabled. Download both formats in a browser, verify the signatures and tickets, launch from Applications and open a project. Repeat via the cask, including upgrade, uninstall and coexistence. Verify that a newer in-app version survives a package manager upgrade. Link evidence from LITE-004.
