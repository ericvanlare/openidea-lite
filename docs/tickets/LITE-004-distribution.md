# LITE-004 · Install Lite on macOS

**Status** Private rehearsal passed · [Design](../../lite/DISTRIBUTION.md) · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Updates](LITE-005-updates.md)

Someone with a clean Apple Silicon Mac should be able to open Lite from a Finder download or a Homebrew install without cloning the repository, installing developer tools or signing in to GitHub.

## Private rehearsal

The [packager and tests](https://github.com/ericvanlare/openidea-lite/commit/39b7d7bbbe0952e4a59bd09837a2a487fefd52e3) run on macOS with Python 3.11 or newer and the Apple command line tools. From the repo root, use a trusted Lite build and a fresh directory under an existing parent.

```sh
python3 -B -m unittest discover -s lite -p 'test_*.py'
mkdir -p target
python3 -B -m lite.package_macos "$HOME/Applications/OpenIDEA Lite.app" "target/private preview"
```

A disposable signed fixture and an ad hoc signed arm64 build of Lite 0.1.60 passed. The real build produced a 124 MiB DMG and a 112 MiB ZIP. Both restored copies matched the input file hashes, executable bits and signature checks. The DMG mounted read-only with an Applications link. Both checksums, disk image verification and ZIP integrity passed.

Homebrew parsed the local cask after staging cleanup. Its URL resolved to the final DMG in a directory containing spaces and a `#`. Its checksum and arm64 restriction matched. The tests also cover invalid bundles, output collisions, verification failure and a simulated failure to detach the disk image.

Keep the output private. The preview cask includes a local file URL.

## Private notarization

Apple accepted a private Developer ID signed 0.1.61 disk image and its app. The stapled DMG and the app restored from the ZIP passed Gatekeeper. Homebrew parsed the local cask. This rehearsal exposed compiler source paths in both binaries. Keep those packages private.

The [packager](../../lite/package_macos.py) now omits macOS resource forks and extended attributes, scans the ZIP members and checks the mounted app. A small arm64 fixture with generated Rust and C sources exposed two build paths before remapping and zero after. The [privacy check](LITE-002-nightlies.md#release-privacy) rejected the earlier preview. Removing ZIP sidecars in a temporary copy preserved signature and ticket validation.

Repeat signing and notarization on a clean hosted build. Run `python3 -B -m lite.privacy` with the final DMG, ZIP, checksums and public cask as arguments. The private preview cask intentionally fails because it points to a local file. Verify browser and Homebrew installs on a clean Mac before publishing.

## Done when

- [ ] The README links to a signed, notarized Apple Silicon DMG with an Applications shortcut. Each release also offers a ZIP, checksums, source revisions, release notes and links to previous versions.
- [ ] A versioned Lite Homebrew cask installs the same Stable app and declares its self-update behavior. Adapt the [upstream cask generator](../../scripts/homebrew-cask.ts) without touching the upstream tap.
- [ ] A user can replace a local Lite build and keep settings and sessions. Detect an existing copy in either Applications folder and explain how to avoid duplicates. Leave upstream OpenIDEA and existing shell commands alone.
- [ ] A user can opt into the [command-line launcher](../../src/features/app/cliCommand.ts) and open a project from the terminal. Handle an existing `openidea` command without silently replacing it.

## Verification

Automate bundle and checksum checks for both archives. On a clean Mac, test a browser download with Gatekeeper enabled, first launch, opening a folder and launching again from Spotlight. Repeat with Homebrew. Verify one installed Lite app and the expected update channel. Test a Homebrew upgrade after an in-app update and confirm it preserves the newer version and profile.

Record the release, macOS version and results here. Publish install instructions only for paths that have passed.
