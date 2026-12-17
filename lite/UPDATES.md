# Engineering design · Update Lite without interrupting work

**Private rehearsal** · [LITE-005](../docs/tickets/LITE-005-updates.md) · [Distribution](DISTRIBUTION.md) · [Nightlies](RELEASES.md)

## Proposed decision

Let the user decide when Lite exits. A new public installation defaults to Stable and Automatic. Stage a verified update in the background and apply it only on an approved quit. A normal quit leaves Lite closed. **Update and Relaunch** is the only update action that requests a restart. Keep local builds disconnected.

The [current publisher](nightly.py) reserves GitHub's latest release for Nightly. The [desktop routing guard](../src-tauri/src/commands/window.rs) accepts a single Lite feed. The inherited [install action](../src/features/app/updates.tsx) replaces the app before asking the windows to close. Resolve those three constraints before enabling public updates. The [current macOS safeguard](../docs/tickets/LITE-005-updates.md#safeguards) keeps release checks separate from installation.

## Controls

Use one global setting across windows and projects. Keep **Check for Updates** available in every mode on a release build. Show the running version, selected channel, last successful check, errors and release notes in Settings. Show an unobtrusive ready indicator even when [notification balloons are quiet](../src/workbench/notificationStore.ts). Hide unsupported mirrors and retries.

| Mode        | Scheduled work             | When an update is available                                                       |
| ----------- | -------------------------- | --------------------------------------------------------------------------------- |
| Automatic   | Check, download and verify | Arm installation on quit. Offer **Update and Relaunch** or **Skip This Version**. |
| Notify only | Check                      | Wait for **Install on Quit** or **Update and Relaunch** before downloading.       |
| Manual      | None                       | Check only on request. Offer the same two explicit actions.                       |

Migrate an existing preference for no automatic checks to Manual. Preserve an existing check-only preference as Notify only. Never infer Nightly consent from an inherited upstream preference. Changing mode or channel cancels obsolete work, clears pending installation and invalidates late responses using a generation counter. A manual check alone never authorizes installation. Gate automatic [What’s New](../src/features/whats-new/WhatsNew.tsx) requests too. Use cached notes in Manual.

Bind every offer to its generation, channel, version, target, exact signature and immutable asset URL. The [current downloader](../src-tauri/src/updates.rs) checks latest again. Reuse the approved offer or require an exact match before download, staging and installation. A newer offer needs a fresh decision.

## One build, two channels

- Retain one increasing Lite version per build, `1.0.N`, and the two source revisions and merge tree in `source.json`. Reject reuse with different inputs or bytes. Compare versions numerically. Never offer an equal or older version. A user switching back from a newer Nightly waits for Stable to catch up.
- Publish Nightly as a versioned GitHub prerelease tagged `lite-nightly-1.0.N`. Only opted-in clients query the fork's [release list](https://docs.github.com/en/rest/releases/releases#list-releases) for published Nightly prereleases. Resolve the highest valid version to its immutable tag URL. Handle pagination and rate limits. On ambiguity or failure keep the current installation and retry later.
- Promote one reviewed candidate to a regular `lite-stable-1.0.N` release without rebuilding. Compare the hashes of the app archive, DMG and ZIP to the approved candidate. Only this promotion advances [GitHub latest](https://docs.github.com/en/rest/releases/releases#get-the-latest-release) and the Stable cask. Keep the existing `releases/latest/download/latest.json` endpoint for Stable. Verify each channel's previous release separately and serialize both writers.
- Pin two distinct Lite updater public keys in the app. Select the key from local channel policy, never the feed. Record both fingerprints in `source.json` and check continuity across releases. This replaces the [single-key proposal](RELEASES.md) before first publication. The Nightly signer cannot use the Stable key. Keep Stable signing in a separate protected job with approval bound to the candidate version, source record and artifact digests. Recheck them before signing and before promotion. A retry cannot change approved bytes.
- Require Tauri's signed version. Sign the same archive for each channel with a trusted comment containing the version and channel. After pinned Tauri `Update::verify`, decode that exact `Update.signature` using the same Minisign parser and require exactly one canonical version and one matching channel. Reject ambiguous fields, foreign routes, unexpected targets and mismatched bundle identities. Validate the complete draft before exposure. Never fall back to stock or another channel.

## Quit and recovery

1. Reuse the [scheduler, download gate, cancellation and signature checks](../src-tauri/src/updates.rs). A single backend owns an update across windows. Separate preparing from installing. Do not call the current immediate `update.install` on download completion.
2. Extract only verified bytes into private staging on the destination volume, separate from the resumable download cache. Reject escaping paths. Check architecture, version, bundle ID, Developer ID team, signature and notarization. Bind the staged result to the installed app identity, signed archive, channel and user decision. Avoid a second searchable app. If safe staging or replacement would need elevation, offer a manual download.
3. At a user Quit (including no windows) or **Update and Relaunch**, snapshot an already ready, authorized generation. A later download cannot join it. Window close, unrelated restart, system logout and crash do not qualify. Clear the intent on veto or invalidation.
   - For update relaunch, require positive, reversible consent across all windows before discarding edits, terminating processes, stopping remote backends or closing windows. Include terminals, agents, debuggers and custom documents. A veto, timeout, changed window set or missing reply aborts and disarms the restart. Recheck work before committing.
   - The current [close guard](../src/features/app/closeGuard.ts) can stop work before peers answer and the [window barrier](../src-tauri/src/window_groups.rs) can pass on timeout. Do not use either as proof of unanimous approval. Until preflight is safe, defer relaunch and offer installation on normal quit. A normal quit keeps its existing prompts and must complete successfully before installation.
4. At [final exit](../src-tauri/src/lib.rs), after process cleanup and before [relaunch](../src-tauri/src/relaunch.rs), recheck the ready state and destination. Never wait for downloads, request credentials or bypass a guard. Prototype a same-volume atomic exchange with the prior bundle retained for recovery. Reject changed staging or a competing replacement, including a newer Homebrew install. If integrity cannot be guaranteed without delaying exit, defer the update.
5. Record completion only when the new build starts successfully. Recover an interrupted exchange by inspecting the actual installed version and the pending record. Never reapply on a stale marker. Report failures locally and keep a verified recovery copy until successful startup. Leave settings and workspaces intact.

## Private macOS implementation

Keep release builds on **Open Release Page** during this work. Exercise the reusable close decisions in isolated IDE windows and the installer against temporary applications only. Keep real credentials, publication, user installs and ordinary Quit, cache restart and close behavior out of the rehearsal.

### One decision across windows

- For explicit relaunch, a single coordinator captures the ready offer and the complete set of participating windows. Give the attempt a unique identity. Prompt one window at a time, using the existing close choices. Hold user input and autosave on prepared windows. Keep decisions in memory. No window may close, apply a preference, discard changes, arm an agent, or stop work while a peer can veto. Avoid the ordinary close barrier's timeout success.
- Separate deciding from doing. Require an affirmative response for every participant, bounded waits, matching window identities and a final check of the same work and offer. Reject stale replies, missing or changed windows, failed queries, changed edits and new work. On cancellation release every hold, including a late responder. No timeout authorizes a side effect. Never use ordinary restart as a second round of close prompts after committing.
- Start with local sessions and identifiable work. Use the real editor and process state. Defer unsupported states to normal quit, including custom documents whose preparation can interrupt execution, remote sessions, auxiliary documents and work that cannot be held or identified. Do not infer safety from disabled prompts. Where saving is supported, finish and recheck saves before any irreversible step. Failed saves leave work running. After consent allow exactly one handoff. Keep final native authorization, exit and relaunch gated until the end-to-end release test.
- A normal user Quit may consume an already verified and authorized update only once after successful cleanup. It never launches the replacement. An unrelated restart, crash, veto, incomplete download or changed offer does nothing. Check the generation again at handoff. Keep an unconfirmed installation separate from an armed quit.

### One owner per installation

- Homebrew owns cask upgrades. Keep the cask versioned and omit `auto_updates`. Source builds stay on the local script. Only a positively enrolled direct install may exchange bundles. Bind a private receipt to the canonical destination and exact installed identity. Treat missing, stale, ambiguous, managed or moved installations as ineligible. A bare Applications path, app ID, absent Homebrew marker or preference cannot establish origin. Use an explicit fixture receipt for the rehearsal. Direct distribution needs a verified enrollment mechanism before rollout because the same app can arrive by cask or DMG.
- Stage under a private directory on the destination volume. Keep the approved candidate, original identity and authorization fixed. Use the local script's nonblocking lock. Recheck identities and verified contents before a whole-bundle atomic exchange. Persist a recovery record before swapping. Check both sides afterwards. On ambiguity stop, retain both and report the recovery location. Do not relaunch, blindly swap back, delete or retry. Moving the old app away first left a crash gap. Exchanging only Contents can update a moved app or displace an in-place competitor.
- Reconcile actual identities on startup under the same lock. Distinguish unexchanged, exchanged awaiting healthy launch, and conflict. Neither a journal nor recovery grants fresh consent. Keep a verified fallback until successful startup. Advance the receipt only after a matching healthy launch. Make recovery repeatable across process interruption. A conflicting external writer can still win between validation and swap. A local lock only serializes cooperating installers. Block unattended public installation until that risk is resolved for supported channels.

### Evidence for this slice

Test peer veto with a live process, timeout, work and membership changes, late responses, repeat attempts, all approved and release of input. Exercise real desktop windows where possible. Run signed disposable bundle tests covering stale or wrong ownership, contention, competing replacements, crashes around the exchange, recovery and successful startup. Separate isolated evidence from live release behavior. Developer ID, Gatekeeper, clean-Mac enrollment, live quit authorization, actual re-open and session restoration remain release checks.

## Review and verification

The [private implementation design](https://github.com/ericvanlare/openidea-lite/commit/691f73a100fda92a440dd5d30b8aa1edfdac4866) was approved for isolated implementation. [Desktop and recovery results](../docs/tickets/LITE-005-updates.md#two-window-and-installer-tests) describe the remaining release gates.

The [first review](https://github.com/ericvanlare/openidea-lite/commit/ce141567cc520cb08cd1d4ff667322331f925887) found that one signer could authorize both channels, a second check could substitute another release, and one window could stop work before another cancelled. The [second pass](https://github.com/ericvanlare/openidea-lite/commit/f7c1c4771230d825cdd87c81bbde1300c4a7cb23) approved isolated testing after the controls above were added. See the [test results](../docs/tickets/LITE-005-updates.md#isolated-rehearsal).

**Open blocker for in-place updates.** An atomic swap can still displace a newer installation that arrived after the last identity check. The [installer lock](install_macos.py) coordinates cooperating writers only. Hold it without waiting, preserve both bundles and compare their identities after exchange. On conflict, suppress relaunch and automatic cleanup. Never blindly swap back over another replacement. Keep unattended replacement disabled until a safe protocol is demonstrated for external writers and interrupted recovery.

Before shipping, count requests in Manual and local builds across startup, automatic release notes and scheduled checks. Exercise cancellation in a second window with live work, timeout, quit without windows, late download and unrelated restart. Verify zero unrequested launches, exactly one explicit relaunch, session restore and recovery. Require two signed builds and a clean Mac.
