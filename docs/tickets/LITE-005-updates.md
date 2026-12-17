# LITE-005 · Update Lite without interrupting work

**Status** Design drafted · [Design](../../lite/UPDATES.md) · [Roadmap](../ROADMAP.md) · [Release pipeline](LITE-002-nightlies.md) · [Installation](LITE-004-distribution.md)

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

## Next step

Review the [channel and quit design](../../lite/UPDATES.md) alongside [LITE-002](LITE-002-nightlies.md). The [current publisher](../../lite/nightly.py) assumes one feed. Prove channel isolation and version ordering with two disposable versions before changing the publisher or desktop. Test staged replacement separately, including a cancelled quit and a competing Homebrew update.

## Done when

- [ ] Stable receives only approved releases. Nightly stays opt-in. Switching back never silently downgrades the app or profile. Hide channel and mirror choices that Lite cannot honor.
- [ ] A normal quit applies a verified update once, without relaunching. Closing a window or cancelling quit leaves the running app alone. Quitting during a download never waits for the network.
- [ ] Explicit relaunch respects unsaved edits and running terminals, debuggers and agents. A cancelled restart keeps the current session usable. A successful restart restores windows, tabs and selection.
- [ ] Changing to Manual stops background checks and cancels any planned automatic install. Manual checks still work. Locally built copies stay disconnected from release feeds.
- [ ] Interrupted downloads, invalid signatures, a read-only destination and failed replacement leave a working app. Document recovery using a previous verified release and how to preserve user data.

Automate the mode, channel and failure cases. Verify a signed upgrade on macOS from each [supported install path](LITE-004-distribution.md) and record the results here.
