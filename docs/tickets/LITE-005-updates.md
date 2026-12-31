# LITE-005 · Update Lite without interrupting work

**Status** Private upgrade testing on `lite` · [Design](../../lite/UPDATES.md) · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Installation](LITE-004-distribution.md)

An update should be ready when the user finishes work. It must never quit the IDE, stop a running task or restart a session on its own.

## Direct Nightly

An existing private install needs one manual replacement. Installing a signed direct Nightly opts into that channel. The [client](../../lite/rehearsal.rs) reuses the tested quit protocol. It verifies the signed ZIP against the embedded key and checks the extracted app against the running installation before staging. Local builds stay disconnected.

Before publication, verify two signed builds in an isolated stock guest. Check enrollment from each supported Applications folder, reject ambiguous ownership, test a cancelled quit and a normal quit, reopen with saved work, then exercise explicit relaunch and interrupted installation. Manual must make no background requests. Rehearse with disposable keys using `lite/test_updater.sh`. The headless fixtures alone cannot qualify a release.

To test before the first public download, enroll the older signed Nightly in an isolated guest. Put only the approved new `latest.json` and `OpenIDEA-Lite.zip` in the existing private `.lite-update.noindex` directory beside the app. Set `OPENIDEA_LITE_IMPORT_BUILD` to the new numeric build for one launch and use **Check Now**. This disables background checks and network fallback for that process. It accepts no key, URL or path. The normal signature, version, Apple and quit checks still apply. Launch normally afterward to test online discovery separately.

## Starting point

Upstream builds inherit [scheduled checks](../../src-tauri/src/updates.rs), [Check Now](../../src/features/settings/pages/UpdatesBody.tsx) and [Install and Restart](../../src/features/app/updates.tsx). The latter installs immediately and requests a restart. Lite’s [quiet notification policy](../../src/workbench/notificationStore.ts) can leave an automatic notice in history marked as read. Local builds have [no update feed](../../src-tauri/src/commands/window.rs).

## Proposed controls

| Mode        | Background behavior                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Automatic   | Download and verify a signed update. Apply it on the next normal quit and launch the new version when the user next opens Lite. |
| Notify only | Check for updates and show a quiet indicator. Wait for approval before downloading.                                             |
| Manual      | Make no background update requests. Keep **Check for Updates** available.                                                       |

Default public installs to Automatic on Stable. Offer Nightly as an explicit choice. Keep **Check for Updates** available in every mode. Show the current version, channel, last check and release notes. When an update is ready, offer **Update and Relaunch** and **Install on Quit** without stealing focus. Make the pending update visible even with notification balloons off.

## Isolated rehearsal

The [design](../../lite/UPDATES.md) was approved for isolated testing on the second review. This rehearsal used disposable keys and a local feed.

- **Repeatable signature check.** From the repository root on macOS, run [`./lite/test_updater.sh`](../../lite/test_updater.sh) with Minisign 2 and the workspace Cargo dependencies cached. It copies the lockfile to a temporary package, generates two disposable Ed25519 keys and uses Tauri’s offline manifest and signature checks. [The test](../../lite/test_updater.rs) also validates the exact authenticated version and channel. Tauri alone accepts a duplicate version when the first value matches.
- **Local experiments.** A separate loopback harness ran 85 checks with ad hoc signed arm64 fixtures. Tauri updater 2.14.1 downloaded and verified the same app bytes under separate channel keys. A temporary 1.0.9 app upgraded to 1.0.10 and launched. Bad signatures, changed offers, replay, truncation and cross-channel substitution were rejected. Simulated promotion failures left Stable intact. The stock Tauri signer omitted the channel. Minisign successfully signed both fields using a disposable encrypted Tauri key.
- **Recovery.** In separate exchange tests, denied writes preserved the old app. Stopping the installer immediately before or after the swap left both bundles identifiable and launchable. A competing 1.0.11 replacement after the final check could still be displaced. A shared lock worked only for cooperating writers.
- **Desktop gaps.** Quit and mode decisions were modeled. Focused frontend tests with mocked dependencies reproduced a termination request before a second window veto and a release-notes request after an external upgrade with automatic checks disabled. A build without an update endpoint made no such request.

## Safeguards

- **Manual checks.** Turning off automatic IDE checks also keeps What’s New offline, including restored tabs and missing translations. An external upgrade with no cached notes skips the automatic tab. Render cached Markdown without embedded resources. Check Now still works in update-enabled builds. The backend checks the global preference too.
- **Cancellation.** On macOS an update offers **Open Release Page**. No app replacement, restart or window close runs from that action. The native install command also refuses the inherited immediate path. Local builds still have no feed. Ordinary Quit and cache restarts are unchanged.
- **Competing writers.** The [local rebuild script](../../lite/install_macos.py) checks bundle, executable and plist identities across the build. A fresh install uses exclusive creation. A metadata change detected at the final precheck aborts. A conflict detected after the swap preserves the staging directory and reports its path. The competing app may have moved there. Quit Lite and compare the two copies before selecting one. Never assume the one in Applications won.

## Two-window and installer tests

The [update close coordinator](../../src/features/app/updateClose.ts) collects decisions before saving or handing off. It holds autosave, compares native run IDs and both local and backend document revisions, and asks once for jobs shared across windows. A changed or missing participant, a buffered edit, an unavailable agent or debugger state, a failed check or a timeout cancels the attempt. Active terminals, debuggers, agents, remote sessions and unsupported documents defer to ordinary Quit. The [tests](../../src/features/app/__tests__/updateClose.test.ts) include stale replies and a replacement job with the same name.

In a separate development app, open two disposable local projects. Start one long-running job in the first and edit a text file in the second. Connect the coordinator to a hold in each webview with a unique identity. Record the handoff instead of restarting. The private driver used a temporary message channel. There is no release listener or installer command enabled by this test.

| Action in the development app                                  | Observed                                                          |
| -------------------------------------------------------------- | ----------------------------------------------------------------- |
| Leave a prompt unanswered through the deadline                 | Dialog dismissed, both windows usable, process alive              |
| Approve termination, cancel the unsaved edit prompt            | Same process alive, draft intact, file unchanged                  |
| Change the draft while the prompt is open, then approve saving | Revision mismatch cancelled the attempt before saving             |
| Approve both prompts without changing work                     | File saved, exactly one handoff recorded                          |
| Start a terminal session in the second window                  | Both the terminal and the job stayed active, no prompt or handoff |

Saving can itself change a revision, for example when formatting runs. In that case the save stands and the update waits for fresh consent.

A second private run connected the recorded handoff to a separate installer process with an approved archive signed with a disposable key from the loopback feed. A veto left the temporary 1.0.9 app unchanged. Approval exchanged the fixture, launched 1.0.10 once, confirmed the receipt and retained 1.0.9. The development IDE stayed open throughout. This tests the decision and replacement together with a test driver. The public release still needs a native exit handoff.

The [macOS transaction](../../lite/macos_update.rs) is shared by the [offline tests](../../lite/test_updater.sh) and private desktop build. [Native tests](../../lite/test_macos_update.rs) create private ad hoc signed bundles and fixture enrollment. They check owner eligibility, exact approval, stale receipts, lock contention and tampering. Child processes exit before and after the atomic exchange. Recovery reads both bundles, never repeats the exchange, and advances the receipt only after a matching healthy launch. A simulated stop between receipt advancement and journal cleanup is recoverable. The source installer respects the shared lock and refuses a pending recovery, a direct receipt or unreadable update state.

## End-to-end macOS trial

The [approved design](../../lite/UPDATES.md#end-to-end-macos-rehearsal) connects the [native updater](../../lite/rehearsal.rs) to [window consent](../../src/features/app/rehearsal.ts). Public builds retain **Open Release Page**. Source builds keep their feed disabled.

**Headless by default.** Run `bash lite/test_updater.sh` for update verification and transaction tests. Run `python3 lite/rehearse_macos.py` on Apple Silicon from the checkout with frontend dependencies installed, the Rust build cache populated and Minisign 2 on PATH. The [driver](../../lite/rehearse_macos.py) builds separate versions 1.0.9 and 1.0.10, signs the same archive with disposable Stable and Nightly keys and verifies both signatures. Neither command opens the IDE.

**Interactive test.** Use `--desktop` only in an available graphical session. It opens the test IDE, which can take focus for prompts and relaunch. The driver enrolls a private copy, prints its location and serves only the manifests and archive over loopback. Use throwaway projects. Quit the test IDE before ending the driver.

- Start in **Automatic**. Verify one manifest and one archive request. Cancel Quit, then quit normally. Confirm the app stays closed. Reopen the same destination and check that the new build confirms startup and retains its predecessor.
- In a fresh trial use **Notify only** and **Manual** across restarts. Check for a manifest alone and no traffic, respectively. Use **Check Now** and **Install on Quit**. Changing mode or channel must invalidate the offer and any scheduled install.
- For **Update and Relaunch**, open two projects with text tabs. Cancel in one window and check both remain usable. Repeat with consent. Check both projects and their tabs after relaunch.

### Observations from the private builds

| Scenario                      | Observed behavior                                                                                                                                              |
| ----------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Manual                        | No startup requests. A user check fetched the manifest. The archive waited for a button click.                                                                 |
| Wrong channel and stale offer | The Stable client refused a Nightly signature. Changing channels and back invalidated the old token and prevented installation.                                |
| Notify only                   | One manifest, no archive. An explicit Nightly check and Install on Quit used the Nightly archive. Cancelling Quit left 1.0.9 running.                          |
| Normal Quit                   | Both the approved Nightly update and automatic Stable update installed on Quit and stayed closed. The next healthy launch confirmed 1.0.10 and retained 1.0.9. |
| Update and Relaunch           | A live terminal deferred restart and remained usable. After it stopped, one replacement process restored both project windows and their Markdown tabs.         |
| Ineligible or interrupted     | Missing enrollment, the managed target directory and a redirect each left the app unchanged. Quit completed while the server withheld the archive.             |

Both ad hoc app signatures, both channel signatures and every archive member passed verification on the rebuilt pair. The driver used a separate application identifier and temporary data and removed the signing keys.

The two-window desktop run preceded review fixes that bind each vote to its project, enforce the order of decisions, check native agent activity, revalidate before saving and clear aborted quit intent. A follow-up run reached the unsaved-file prompt. Repeat the interactive matrix on the final build in a dedicated session, including save, discard, system quit and windowless quit. Keep production release gates open.

## Signed upgrade from 1.0.12 to 1.0.14

[Scheduled run 14](https://github.com/ericvanlare/openidea-lite/actions/runs/50591647468) supplied the encrypted arm64 executable. Both private versions used Developer ID signing and Apple notarization. The signer verified the retained candidate against the reviewed commit and run attempt, checked Apple's ticket, stapled the disk image and ZIP's app, and checked both packages with Gatekeeper. Before transfer, `lite/candidate.py check` matched the independently recorded digest of the final inventory.

The digest in `source.json` identifies the executable **before** signing. Compare the installed executable with the signed copy from the signer. Verify each archive and generated cask against its own version's `SHA256SUMS`.

### Replacement checks

Use separate disposable Apple Silicon guests restored from the same clean checkpoint. Keep external networking disconnected and serve the original packages over loopback. Gatekeeper must reject an unsigned control and accept a system application. The CI image had SIP disabled, so a stock Mac with SIP enabled remains unverified.

1. Install 1.0.12, open a restricted project, save a distinct marker in a document, change an appearance preference and quit.
2. For each Finder test, download the same format again with Safari. Verify the archive and replace the old application with 1.0.14. For Homebrew, use a private tap with only the generated casks' URLs replaced. First serve the wrong ZIP with the genuine 1.0.14 checksum. Verify that 1.0.12 still launches, then serve the correct ZIP and run `brew upgrade --cask openidea-lite`.
3. Check the installed version and signed executable, relaunch and compare the saved file with the original. Verify that the project stays restricted and the preference survives.

| Path     | Result                                                                                                                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| DMG      | Safari quarantined both downloads. Finder identified the newer app. Both images detached and the new app reopened twice with one installation and registration.                                   |
| ZIP      | Both archive hashes matched. The replaced app relaunched with the same saved bytes, restriction and preference.                                                                                   |
| Homebrew | The incorrect ZIP failed checksum validation. The old app still launched and saved a file. The correct ZIP upgraded the app with the project and preference intact. Uninstall preserved the file. |

All 32 saved-file checks across four guests matched. The first Homebrew run replaced the app successfully but exited nonzero during a subsequent `pkgconf` lookup. The offline harness had set `HOMEBREW_NO_INSTALL_FROM_API=1` without a local core checkout. In a fresh guest, leaving that variable unset let Homebrew use its cached signed metadata. The wrong archive returned 1 and the standard upgrade returned 0. Both uninstalls left zero installs and registrations.

The tested builds predate [the upstream integration](https://github.com/ericvanlare/openidea-lite/pull/26). Neither build has a live update feed. These tests cover replacement by the user or Homebrew. In-app updates, consent at quit and recovery still need a separate signed trial.

## Remaining work

- Establish direct installation origin independently of the shared app bytes. Homebrew owns cask upgrades. A missing receipt or ambiguous origin must prevent automatic replacement. Test real enrollment and migration on a clean Mac.
- A writer replacing the app before the last check wins. A writer replacing it **during** the exchange can still be displaced into the private recovery directory. Both bundles survived the test and further installation was blocked. [Atomic exchange](https://raw.githubusercontent.com/apple-oss-distributions/xnu/main/bsd/man/man2/rename.2) provides no conditional comparison. Moving the old app aside first left a crash gap. Swapping only Contents modified a moved app and failed against an in-place writer. Keep unattended replacement disabled until supported installers coordinate safely.
- Verify protected channel signatures, enrollment and recovery on a stock Mac with SIP enabled. The private tests cover process interruption, with power loss still to verify.

## Done when

- [ ] Stable receives only approved releases. Nightly stays opt-in. Switching back never silently downgrades the app or profile. Hide channel and mirror choices that Lite cannot honor.
- [ ] A normal quit applies a verified update once, without relaunching. Closing a window or cancelling quit leaves the running app alone. Quitting during a download never waits for the network.
- [ ] Explicit relaunch respects unsaved edits and running terminals, debuggers and agents. A cancelled restart keeps the current session usable. A successful restart restores windows, tabs and selection.
- [ ] Changing to Manual stops background checks and cancels any planned automatic install. Manual checks still work. Locally built copies stay disconnected from release feeds.
- [ ] Interrupted downloads, invalid signatures, a read-only destination and failed replacement leave a working app. Document recovery using a previous verified release and how to preserve user data.

Automate the mode, channel and failure cases. Verify a signed upgrade on macOS from each [supported install path](LITE-004-distribution.md) and record the results here.
