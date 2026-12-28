# LITE-004 · Install Lite on macOS

**Status** Private install checks passed · Stock Mac and public distribution pending · [Design](../../lite/DISTRIBUTION.md) · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Updates](LITE-005-updates.md)

Someone with a clean Apple Silicon Mac should be able to open Lite from a Finder download or a Homebrew install without cloning the repository, installing developer tools or signing in to GitHub.

## Private rehearsal

The [packager and tests](https://github.com/ericvanlare/openidea-lite/commit/39b7d7bbbe0952e4a59bd09837a2a487fefd52e3) run on macOS with Python 3.11 or newer and the Apple command line tools. From the repo root, use a trusted Lite build and a fresh directory under an existing parent.

```sh
python3 -B -m unittest discover -s lite -p 'test_*.py'
mkdir -p target
python3 -B -m lite.package_macos "$HOME/Applications/OpenIDEA Lite.app" "target/private preview"
```

A disposable signed fixture and an ad hoc signed arm64 build of Lite 0.1.60 passed. The real build produced a 124 MiB DMG and a 112 MiB ZIP. Both restored copies matched the input file hashes, executable bits and signature checks. The DMG mounted read-only with an Applications link. Both checksums, disk image verification and ZIP integrity passed.

Homebrew parses the local cask after staging cleanup. The test checks its final ZIP path, checksum and arm64 restriction in a directory containing spaces and a `#`. The tests also cover invalid bundles, output collisions, verification failure and a simulated failure to detach the disk image.

Keep the output private. The preview cask includes a local file URL.

## Private notarization

Apple accepted a private Developer ID signed 0.1.61 disk image and its app. The stapled DMG and the app restored from the ZIP passed Gatekeeper. Homebrew parsed the local cask. This rehearsal exposed compiler source paths in both binaries. Keep those packages private.

The [packager](../../lite/package_macos.py) now omits macOS resource forks and extended attributes, scans the ZIP members and checks the mounted app. A small arm64 fixture with generated Rust and C sources exposed two build paths before remapping and zero after. The [privacy check](LITE-002-nightlies.md#release-privacy) rejected the earlier preview. Removing ZIP sidecars in a temporary copy preserved signature and ticket validation.

## Local signing

The [first encrypted handoff](LITE-002-nightlies.md#release-privacy) delivered version 1.0.12. The executable passed the same privacy check on GitHub and after local decryption. The app and DMG passed Developer ID signature checks on macOS 26.6.2. The mounted DMG matched the signed app and passed the privacy scan.

Both installed versions of `notarytool` hit resets or crashed during transfer. On the same network the Notary API uploaded the original 116,179,815-byte signed DMG in 11.4 seconds. Storage confirmed its SHA-256. Apple accepted the submission. The ticket matched the app and image, stapling passed, and Gatekeeper accepted the DMG, mounted app and app restored from the ZIP. All four output checksums passed. The packages remain private.

Use a clean, trusted checkout of the reviewed `lite` commit on a Mac with Python 3.11+, GitHub CLI, Homebrew OpenSSL 3 (`brew install openssl@3`) and Xcode command line tools. Review the release scripts before running them. Keep the Developer ID Application identity and `notarytool` profile in the login Keychain.

1. Set `SHA` to the full reviewed commit at the tip of `lite`. For a fresh manual build run `python3 -I -B lite/candidate.py request "$SHA"`. Skip the request if the [scheduled run](../../lite/RELEASES.md#provision-once) already retained the candidate. A manual request creates a local transfer key for that revision and sends only its public certificate to the [manual candidate workflow](LITE-002-nightlies.md#manual-candidates).
2. Review the successful build. Set `RUN_ID` to its numeric Actions ID and `ATTEMPT` to the attempt you reviewed. Check both with `gh run view "$RUN_ID" -R ericvanlare/openidea-lite --json databaseId,attempt,headSha,conclusion`. Export `LITE_SIGN_IDENTITY` (40-digit certificate fingerprint), `LITE_TEAM_ID` and `LITE_NOTARY_PROFILE` (profile name) locally. Keep passwords and private keys out of environment variables, Actions and the checkout. If the native uploader fails on Apple Silicon, `LITE_NOTARY_ROSETTA=1` selects the Intel tool under Rosetta.
3. Run `python3 -I -B lite/candidate.py sign "$SHA" "$RUN_ID" "$ATTEMPT"`. It verifies the download, assembles the app from the reviewed Git objects, signs the app and DMG, submits the DMG to Apple and waits up to one hour. It never launches Lite.
4. If interrupted, keep the original `SHA` and `RUN_ID`. Recovery also works from a clean, reviewed descendant of the signing commit. Never run `sign` again for a staged image. For submissions staged before `verified.json` was introduced, use the original reviewed recovery tool.
5. Save the printed `SHA256SUMS` digest separately. The signer retains it in `packages.sha256` outside the package directory. Before transferring files, run `python3 -I -B lite/candidate.py check "$SHA" "$RUN_ID" --digest "$DIGEST"` with the expected digest and `LITE_TEAM_ID`. Send that digest to the tester over an authenticated channel. A newer branch head or attempt blocks handoff. The guest must verify the digest and each file before installation.

### Upload through the Notary API

Use this option when the command-line uploader is unreliable. The [Notary API](https://developer.apple.com/documentation/notaryapi/submitting-software-for-notarization-over-the-web) sends the signed DMG in one request. The local Keychain profile still checks the team before upload and handles status and ticket verification.

Use a dedicated Developer-role [team key](https://developer.apple.com/documentation/appstoreconnectapi/creating-api-keys-for-app-store-connect-api). Its access spans the team's apps. On the signing Mac, keep the original `AuthKey_*.p8` and the issuer UUID in `issuer.txt` under `$RELEASE/notary-api/`. Keep both directories owner-only (700) and the two files owner-only (600). Never put these files in the checkout or Actions.

```sh
RELEASE="$HOME/Library/Application Support/OpenIDEA Lite Release.noindex"
python3 -m venv "$RELEASE/notary-venv"
"$RELEASE/notary-venv/bin/python" -m pip install --only-binary=:all: 'PyJWT[crypto]==2.15.1' 'boto3==1.45.5'
```

For step 3, run the following command. For a staged DMG with a confirmed transfer failure, replace `sign` with `retry`.

```sh
LITE_NOTARY_API=1 "$RELEASE/notary-venv/bin/python" -I -B lite/candidate.py sign "$SHA" "$RUN_ID" "$ATTEMPT"
```

Before requesting a submission, the signer saves the DMG digest in `api-pending`. Both upload routes stop if the reply is lost. Once Apple returns an ID, `api-reservation.json` takes over that guard. A matching storage checksum is required to save the upload receipt. If only the reservation exists, use `finish` to verify an accepted submission. Move the reservation aside only after confirming the upload failed.

### Recover an interrupted upload

- **Receipt saved** — Run `python3 -I -B lite/candidate.py finish "$SHA" "$RUN_ID"`. This checks the existing submission without uploading again.
- **No receipt** — Check Apple’s submission history. [A request can stay in progress after a failed upload](https://developer.apple.com/forums/thread/847500). If `native-pending` exists and Apple accepted the upload, run `python3 -I -B lite/candidate.py finish "$SHA" "$RUN_ID" --submission "$SUBMISSION_UUID"` with the submission UUID. The signer checks the log, original DMG digest and both ticket identities. For an API reservation use `finish` without the flag.
- **Transfer failed** — Only after confirming failure, archive any pending marker or API reservation outside staging. Run `python3 -I -B lite/candidate.py retry "$SHA" "$RUN_ID"`. This rechecks the staged source record, signatures, version, mounted contents and privacy before sending the same signed bytes. It skips the build, download and signing steps.

The default `notarytool` uploader tries the standard endpoint first. Only an explicit transfer abort with a reset or timeout triggers one retry with S3 acceleration. Crashes and ambiguous responses stop for inspection. A lock prevents simultaneous uploads. Only a confirmed transfer saves `submission.json`, which blocks another upload.

After Apple acceptance, ticket matching, stapling, Gatekeeper and privacy checks, find the DMG, ZIP, draft cask, source record and checksums under `~/Library/Application Support/OpenIDEA Lite Release.noindex/candidates/<SHA>/<RUN_ID>/packages/`. Keep the enclosing directory private. The draft cask points to a prospective release URL. These commands do not publish, install or enable updates.

The headless rehearsal uses a disposable arm64 fixture, ad hoc signatures and simulated Apple responses. It covers interrupted transfers, duplicate submissions, mismatched tickets and rejection, mounts the DMG and verifies the restored ZIP and checksums.

## Install rehearsal on macOS 26.6.2

Version 1.0.12 ran in disposable Apple Silicon guests with no previous Lite installation. Safari quarantined both downloads. Finder installation from the DMG and extraction from the ZIP passed Gatekeeper offline. Both saved an edit. Relaunch from the ZIP restored the session. Spotlight’s window was blank in the first guest. In a fresh guest with indexing enabled before installation, Spotlight found one copy and relaunched the DMG installation from Applications.

Homebrew installed the DMG but Gatekeeper twice rejected the installed app offline. The image carried a ticket while the app inside lacked its own stapled ticket. [Apple describes why opening a disk image in Finder can change that result](https://developer.apple.com/forums/thread/741219). In a fresh guest the cask using the ZIP passed offline assessment, launch, editing, session restoration and uninstall. The document survived. Both cask generators now pin the ZIP. The versioned draft targets the future Stable tag. Homebrew owns its updates.

A repeat test used the generated Stable cask with only its URL redirected to loopback. Homebrew cached the exact signed ZIP. Gatekeeper and the distribution check passed. The bundled launcher opened a project in Restricted Mode without calling or altering an existing `openidea` on PATH. Relaunch restored the project, tab, saved text and trust mode. Uninstall removed the app, receipt and registration and preserved the document and command.

A fresh Safari ZIP install retained quarantine. After changing the accent and quitting, Finder replaced the executable with a second extraction of 1.0.12. One app remained registered. Lite reopened with the chosen accent. Spotlight indexed one app but its search window stayed blank in the ZIP guest. Launch Services restored the project and saved file with a matching disk hash. This exercised same-version replacement. A migration from a source build and a higher-version upgrade still need verification.

The guests used private loopback downloads and had developer tools, Gatekeeper enabled and System Integrity Protection (SIP) off. A separate Mac with SIP on passed headless signature and ticket checks for both archives and `syspolicy_check distribution` for the extracted app. Repeat first launch on a stock Mac with SIP on and no developer tools before public distribution.

## Switching installations

Check both `~/Applications` and `/Applications` for `OpenIDEA Lite.app`. Quit Lite and keep your profile. Replace a manual copy in place, or move it aside before switching to Homebrew. Use Homebrew to remove a cask installation before switching back.

The [source installer](../../README.md#install-on-macos) builds `OpenIDEA Lite Dev.app` with a poppy red icon and identifier `local.openidea.lite.dev`. It stops if it finds a system copy of Dev before or during a build. The yellow app keeps `local.openidea.lite`, including the profile used by older local builds. Use each app’s bundled launcher to leave the existing `openidea` command alone.

## Done when

- [ ] The README links to a signed, notarized Apple Silicon DMG with an Applications shortcut. Each release also offers a ZIP, checksums, source revisions, release notes and links to previous versions.
- [ ] The dedicated Lite tap installs the tested Stable ZIP by version and checksum. Homebrew manages upgrades. Leave the upstream tap alone.
- [ ] A user can replace a local Lite build and keep settings and sessions. Detect an existing copy in either Applications folder and explain how to avoid duplicates. Leave upstream OpenIDEA and existing shell commands alone.
- [x] A user can invoke the [bundled launcher](../../src-tauri/cli/openidea) and open a project from the terminal. Handle an existing `openidea` command without silently replacing it.

## Verification

Automate bundle and checksum checks for both archives. On a clean Mac, test a browser download with Gatekeeper enabled, first launch, opening a folder and launching again from Spotlight. Repeat with Homebrew. Verify one installed Lite app and the expected update channel. Test a Homebrew upgrade after an in-app update and confirm it preserves the newer version and profile.

Record the release, macOS version and results here. Publish install instructions only for paths that have passed.
