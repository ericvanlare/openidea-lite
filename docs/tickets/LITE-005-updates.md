# LITE-005 · Update Lite without interrupting work

**Status** Isolated tests complete · [Design](../../lite/UPDATES.md) · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Installation](LITE-004-distribution.md)

An update should be ready when the user finishes work. It must never quit the IDE, stop a running task or restart a session on its own.

## Starting point

Update-enabled builds inherit [scheduled checks](../../src-tauri/src/updates.rs), [Check Now](../../src/features/settings/pages/UpdatesBody.tsx) and [Install and Restart](../../src/features/app/updates.tsx). The latter installs immediately and requests a restart. Lite’s [quiet notification policy](../../src/workbench/notificationStore.ts) can leave an automatic notice in history marked as read. Local builds have [no update feed](../../src-tauri/src/commands/window.rs).

## Proposed controls

| Mode        | Background behavior                                                                                                             |
| ----------- | ------------------------------------------------------------------------------------------------------------------------------- |
| Automatic   | Download and verify a signed update. Apply it on the next normal quit and launch the new version when the user next opens Lite. |
| Notify only | Check for updates and show a quiet indicator. Wait for approval before downloading.                                             |
| Manual      | Make no background update requests. Keep **Check for Updates** available.                                                       |

Default public installs to Automatic on Stable. Offer Nightly as an explicit choice. Keep **Check for Updates** available in every mode. Show the current version, channel, last check and release notes. When an update is ready, offer **Update and Relaunch** and **Install on Quit** without stealing focus. Make the pending update visible even with notification balloons off.

## Isolated rehearsal

The [design](../../lite/UPDATES.md) was approved for isolated testing on the second review. The desktop, production signer and feeds remain unchanged.

- **Repeatable signature check.** From the repository root on macOS, run [`./lite/test_updater.sh`](../../lite/test_updater.sh) with Minisign 2 and the workspace Cargo dependencies cached. It copies the lockfile to a temporary package, generates two disposable Ed25519 keys and uses Tauri’s offline manifest and signature checks. [The test](../../lite/test_updater.rs) also validates the exact authenticated version and channel. Tauri alone accepts a duplicate version when the first value matches.
- **Local experiments.** A separate loopback harness ran 85 checks with ad hoc signed arm64 fixtures. Tauri updater 2.14.1 downloaded and verified the same app bytes under separate channel keys. A temporary 1.0.9 app upgraded to 1.0.10 and launched. Bad signatures, changed offers, replay, truncation and cross-channel substitution were rejected. Simulated promotion failures left Stable intact. The stock Tauri signer omitted the channel. Minisign successfully signed both fields using a disposable encrypted Tauri key.
- **Recovery.** In separate exchange tests, denied writes preserved the old app. Stopping the installer immediately before or after the swap left both bundles identifiable and launchable. A competing 1.0.11 replacement after the final check could still be displaced. A shared lock worked only for cooperating writers.
- **Desktop gaps.** Quit and mode decisions were modeled. Focused frontend tests with mocked dependencies reproduced a termination request before a second window veto and a release-notes request after an external upgrade with automatic checks disabled. A build without an update endpoint made no such request.

## Next step

Resolve the [replacement race](../../lite/UPDATES.md#review-and-verification) before unattended installation. Prove reversible all-window consent and gate automatic release notes before enabling the controls. Coordinate two protected channel signers with [LITE-002](LITE-002-nightlies.md). A signed clean-Mac upgrade remains outstanding.

## Done when

- [ ] Stable receives only approved releases. Nightly stays opt-in. Switching back never silently downgrades the app or profile. Hide channel and mirror choices that Lite cannot honor.
- [ ] A normal quit applies a verified update once, without relaunching. Closing a window or cancelling quit leaves the running app alone. Quitting during a download never waits for the network.
- [ ] Explicit relaunch respects unsaved edits and running terminals, debuggers and agents. A cancelled restart keeps the current session usable. A successful restart restores windows, tabs and selection.
- [ ] Changing to Manual stops background checks and cancels any planned automatic install. Manual checks still work. Locally built copies stay disconnected from release feeds.
- [ ] Interrupted downloads, invalid signatures, a read-only destination and failed replacement leave a working app. Document recovery using a previous verified release and how to preserve user data.

Automate the mode, channel and failure cases. Verify a signed upgrade on macOS from each [supported install path](LITE-004-distribution.md) and record the results here.
