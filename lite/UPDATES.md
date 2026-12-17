# Engineering design · Update Lite without interrupting work

**Draft for review** · [LITE-005](../docs/tickets/LITE-005-updates.md) · [Distribution](DISTRIBUTION.md) · [Nightlies](RELEASES.md)

## Decision proposed

Let the user decide when Lite exits. A new public installation defaults to Stable and Automatic. Stage a verified update in the background and apply it only on an approved quit. A normal quit leaves Lite closed. **Update and Relaunch** is the only update action that requests a restart. Keep local builds disconnected.

The [current publisher](nightly.py) reserves GitHub's latest release for Nightly. The [desktop routing guard](../src-tauri/src/commands/window.rs) accepts a single Lite feed. The [install action](../src/features/app/updates.tsx) replaces the app before asking the windows to close. Resolve those three constraints before enabling public updates. This draft changes no live behavior.

## Controls

Use one global setting across windows and projects. Keep **Check for Updates** available in every mode on a release build. Show the running version, selected channel, last successful check, errors and release notes in Settings. Show an unobtrusive ready indicator even when [notification balloons are quiet](../src/workbench/notificationStore.ts). Hide unsupported mirrors and retries.

| Mode        | Scheduled work             | When an update is available                                                       |
| ----------- | -------------------------- | --------------------------------------------------------------------------------- |
| Automatic   | Check, download and verify | Arm installation on quit. Offer **Update and Relaunch** or **Skip This Version**. |
| Notify only | Check                      | Wait for **Install on Quit** or **Update and Relaunch** before downloading.       |
| Manual      | None                       | Check only on request. Offer the same two explicit actions.                       |

Migrate an existing preference for no automatic checks to Manual. Preserve an existing check-only preference as Notify only. Never infer Nightly consent from an inherited upstream preference. Changing mode or channel cancels obsolete work, clears pending installation and invalidates late responses using a generation counter. A manual check alone never authorizes installation.

## One build, two channels

- Retain one increasing Lite version per build, `1.0.N`, and the two source revisions and merge tree in `source.json`. Reject reuse with different inputs or bytes. Compare versions numerically. Never offer an equal or older version. A user switching back from a newer Nightly waits for Stable to catch up.
- Publish Nightly as a versioned GitHub prerelease tagged `lite-nightly-1.0.N`. Only opted-in clients query the fork's [release list](https://docs.github.com/en/rest/releases/releases#list-releases) for published Nightly prereleases. Resolve the highest valid version to its immutable tag URL. Handle pagination and rate limits. On ambiguity or failure keep the current installation and retry later.
- Promote one reviewed candidate to a regular `lite-stable-1.0.N` release without rebuilding. Compare the hashes of the app archive, DMG and ZIP to the approved candidate. Only this promotion advances [GitHub latest](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) and the Stable cask. Keep the existing `releases/latest/download/latest.json` endpoint for Stable. Verify each channel's previous release separately and serialize both writers.
- Keep the pinned Lite key and Tauri's required signed version. A valid Nightly archive alone cannot authorize Stable. Prototype a channel field in the authenticated signature comment alongside the version. Stable approval signs the same archive again with the Stable field. Verify exactly one matching channel and version against the same signature Tauri checked. Reject missing or ambiguous fields, foreign endpoints, unexpected targets and mismatched bundle identities. If this contract cannot be verified with the pinned updater, stop and review the signing design.
- Keep credentials and promotion approval in the protected release job. A routine compile cannot exercise the Stable signer. Validate the complete draft before exposure. Never use a stock feed, channel fallback or mutable version tag.

## Quit and recovery

1. Reuse the [scheduler, download gate, cancellation and signature checks](../src-tauri/src/updates.rs). A single backend owns an update across windows. Separate preparing from installing. Do not call the current immediate `update.install` on download completion.
2. Extract only verified bytes into private staging on the destination volume, separate from the resumable download cache. Reject escaping paths. Check architecture, version, bundle ID, Developer ID team, signature and notarization. Bind the staged result to the installed app identity, signed archive, channel and user decision. Avoid a second searchable app. If safe staging or replacement would need elevation, offer a manual download.
3. Reuse the [window close checks](../src-tauri/src/windows.rs). Require explicit quit or update-relaunch intent and successful closure of every project window. Closing a window, a veto, a crash or a quit during download cannot install. A cancelled restart must not leave a restart request armed.
4. At [final exit](../src-tauri/src/lib.rs), after process cleanup and before [relaunch](../src-tauri/src/relaunch.rs), recheck the ready state and destination. Never wait for downloads, request credentials or bypass a guard. Prototype a same-volume atomic exchange with the prior bundle retained for recovery. Reject changed staging or a competing replacement, including a newer Homebrew install. If integrity cannot be guaranteed without delaying exit, defer the update.
5. Record completion only when the new build starts successfully. Recover an interrupted exchange by inspecting the actual installed version and the pending record. Never reapply on a stale marker. Report failures locally and keep a verified recovery copy until successful startup. Leave settings and workspaces intact.

## Smallest proof before implementation

Use two disposable versions, temporary app locations, a loopback feed and throwaway keys. Exercise both channels and approval of the same bytes. Reject swapped feeds, a bad signature, wrong version, replay, stale checks and a failed promotion. Confirm Manual and local builds send no scheduled requests.

Then test staged replacement independently with a real macOS fixture. Interrupt downloads, deny writes, change staged bytes and replace the destination externally. Simulate cancellation in a second window, quit without windows, a running terminal or agent, and a crash around the exchange. Verify zero unrequested launches, exactly one explicit relaunch, session restore and recovery. Only then review the smallest desktop integration. Require two signed builds and a clean Mac before enabling the feature for users.
