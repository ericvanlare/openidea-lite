# OpenIDEA Lite roadmap

**Next milestone** — Install Lite on a clean Apple Silicon Mac without a build toolchain. Today, [building from source](../README.md#install-on-macos) is the only supported install path. The nightly workflow verifies builds. Publishing is off.

## Releases

| Ticket                                                                          | Status          | Next step                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-002 · Apple Silicon nightlies](tickets/LITE-002-nightlies.md)             | Verifying       | Verify the [URI change](tickets/LITE-002-nightlies.md#release-privacy) on a new arm64 candidate and confirm the encrypted handoff.                                                                |
| [LITE-004 · Install Lite on macOS](tickets/LITE-004-distribution.md)            | Waiting         | Repeat the scan after decryption, then [sign and notarize](tickets/LITE-004-distribution.md#local-signing) the verified build. Test direct and Homebrew installs on a clean Mac.                  |
| [LITE-005 · Update Lite without interrupting work](tickets/LITE-005-updates.md) | Private testing | [End-to-end macOS trial](tickets/LITE-005-updates.md#end-to-end-macos-trial). Private quit and relaunch exercised. Run the final desktop matrix and verify Developer ID, enrollment and recovery. |

Packaging and update tests can start while nightlies run. Use the same signed, notarized app for direct downloads and Homebrew. The planned default is Stable, with Nightly available by opt-in. Each Stable release needs a separate promotion decision.

## Reading and editing

[LITE-012 · Read PDFs in Lite](tickets/LITE-012-pdf-reader.md) is in verification. Check the handoff to Preview on macOS.

## Performance and maintenance

| Ticket                                                                          | Status            | Next step                                                                                                                     |
| ------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [LITE-011 · Window close crash](tickets/LITE-011-window-close-crash.md)         | Waiting for repro | If it recurs, [compare the crash and close logs](tickets/LITE-011-window-close-crash.md#if-it-happens-again).                 |
| [LITE-007 · Reproducible benchmarks](tickets/LITE-007-benchmarks.md)            | Verifying         | [Idle memory results](tickets/LITE-007-benchmarks.md#ten-minute-idle-memory). Check the first two compatible nightly reports. |
| [LITE-008 · Upstream synchronization](tickets/LITE-008-upstream-sync.md)        | Verifying         | [Reviewed upstream PRs](tickets/LITE-008-upstream-sync.md). Verify the first unattended merge.                                |
| [LITE-009 · Test isolation](tickets/LITE-009-test-isolation.md)                 | Planned           | Keep desktop prompts and relaunch tests in a dedicated macOS session.                                                         |
| [LITE-010 · Upstream contributions](tickets/LITE-010-upstream-contributions.md) | Planned           | Evaluate duplicate Git reads and refreshes for an upstream fix.                                                               |

## Parked

[LITE-014 · Read more file types beside Markdown](tickets/LITE-014-document-viewers.md) proposes exploring Word and Pages together after spreadsheets, then presentations. It also covers browsing ZIP files, using Quick Look for less common formats and copying selections into Markdown with a link back to the source.

[LITE-006 · On-demand language servers and idle eviction](tickets/LITE-006-on-demand-language-servers.md) stays parked. [Off and Automatic](../README.md#settings) have shipped in source. The [ten-minute test](tickets/LITE-007-benchmarks.md#closing-the-last-document) recovered 547 MiB by stopping two servers after their last documents closed. The proposed first experiment would retire unused servers after a grace period.

## Landed on `lite`

| Ticket                                                                                 | Verification and follow-up                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-001 · Reduce CPU spikes in Commit and Git Log](tickets/LITE-001-git-refresh.md)  | [Project tree limit verified](tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff). [Git Log and status replay](tickets/LITE-001-git-refresh.md#opening-git-log-during-a-status-refresh) removed duplicate reads. Recheck desktop CPU and changes to branch tips. |
| [LITE-003 · Reveal Markdown syntax at the cursor](tickets/LITE-003-markdown-syntax.md) | [Integrated on `lite`](https://github.com/ericvanlare/openidea-lite/commit/7b5895634bccb0b2c98c3eb4b29408316741245b). [Desktop verification](tickets/LITE-003-markdown-syntax.md#verification) covers the original implementation.                                      |

Keep one file per ticket in [tickets/](tickets/). Record the implementation and verification there when it lands.
