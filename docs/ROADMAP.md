# OpenIDEA Lite roadmap

**Next milestone** — Verify a direct Apple Silicon Nightly on a clean Mac, including a signed upgrade. [Building from source](../README.md#install-on-macos) remains the supported installation path. Verify the [encrypted handoff](../lite/PUBLIC-NIGHTLIES.md#ongoing-operation) and provision a dedicated public key before enabling updates. Publication is off.

## Releases

| Ticket                                                                          | Status          | Next step                                                                                                                                                                      |
| ------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [LITE-002 · Apple Silicon nightlies](tickets/LITE-002-nightlies.md)             | Private testing | Track Intel [build times](tickets/LITE-002-nightlies.md#build-time) and rehearse [signed approvals](../lite/PUBLIC-NIGHTLIES.md#rehearsing-one-candidate).                     |
| [LITE-004 · Install Lite on macOS](tickets/LITE-004-distribution.md)            | Tested in VM    | [1.0.12](tickets/LITE-004-distribution.md#install-rehearsal-on-macos-2662) passed Finder and Homebrew. Recheck Spotlight and migration from source on a stock Mac with SIP on. |
| [LITE-005 · Update Lite without interrupting work](tickets/LITE-005-updates.md) | Private testing | Test [direct Nightly updates](tickets/LITE-005-updates.md#direct-nightly) with two signed builds, a cancelled quit, relaunch and recovery.                                     |

**Ship public Nightlies first.** Packaging and update tests can run in parallel. Once Nightlies are reliable, [review candidates for Stable](../lite/RELEASES.md#choosing-a-stable-release) every two to four weeks. Stable will be the default, with Nightly available by opt-in. Direct downloads and Homebrew will use the same signed, notarized app.

## Reading and editing

[LITE-012 · Read PDFs in Lite](tickets/LITE-012-pdf-reader.md) is in verification. Check the handoff to Preview on macOS.

## Performance and maintenance

| Ticket                                                                              | Status            | Next step                                                                                                                     |
| ----------------------------------------------------------------------------------- | ----------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [LITE-017 · File trust integration](tickets/LITE-017-trust-integration.md)          | Verifying         | [Design](../lite/TRUST.md). Recheck command access and loose-file startup against the next sync.                              |
| [LITE-016 · Retire semantic services](tickets/LITE-016-remove-semantic-services.md) | Verifying         | [Design](../lite/SEMANTICS.md). Verify filename hits, zero symbols and zero servers in the next nightly.                      |
| [LITE-015 · Sustainable syncs](tickets/LITE-015-sustainable-integration.md)         | In progress       | [Endpoint pilot](tickets/LITE-015-sustainable-integration.md#pilot). Verify remote guards at the next sync.                   |
| [LITE-011 · Window close crash](tickets/LITE-011-window-close-crash.md)             | Waiting for repro | If it recurs, [compare the crash and close logs](tickets/LITE-011-window-close-crash.md#if-it-happens-again).                 |
| [LITE-007 · Reproducible benchmarks](tickets/LITE-007-benchmarks.md)                | Verifying         | [Idle memory results](tickets/LITE-007-benchmarks.md#ten-minute-idle-memory). Verify the first two Lite-only reports.         |
| [LITE-008 · Upstream synchronization](tickets/LITE-008-upstream-sync.md)            | Verifying         | Check [sessions](tickets/LITE-008-upstream-sync.md#agent-session-imports), run imports and plugin grants after the next sync. |
| [LITE-009 · Test isolation](tickets/LITE-009-test-isolation.md)                     | Planned           | Keep desktop prompts and relaunch tests in a dedicated macOS session.                                                         |
| [LITE-010 · Upstream contributions](tickets/LITE-010-upstream-contributions.md)     | In progress       | [Branch lists #12307](https://github.com/l0ng-ai/openidea/pull/12307) merged and adopted. Recheck Git status on sync.         |

## Parked

[LITE-014 · Read more file types beside Markdown](tickets/LITE-014-document-viewers.md) proposes exploring Word and Pages together after spreadsheets, then presentations. It also covers browsing ZIP files, using Quick Look for less common formats and copying selections into Markdown with a link back to the source.

## Closed

[LITE-006 · On-demand language servers](tickets/LITE-006-on-demand-language-servers.md) was superseded by [LITE-016](tickets/LITE-016-remove-semantic-services.md). The [memory experiment](tickets/LITE-007-benchmarks.md#closing-the-last-document) is historical.

## Landed on `lite`

| Ticket                                                                                 | Verification and follow-up                                                                                                                                                                                                                                              |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-001 · Reduce CPU spikes in Commit and Git Log](tickets/LITE-001-git-refresh.md)  | [Project tree limit verified](tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff). [Git Log and status replay](tickets/LITE-001-git-refresh.md#opening-git-log-during-a-status-refresh) removed duplicate reads. Recheck desktop CPU and changes to branch tips. |
| [LITE-003 · Reveal Markdown syntax at the cursor](tickets/LITE-003-markdown-syntax.md) | [Integrated on `lite`](https://github.com/ericvanlare/openidea-lite/commit/7b5895634bccb0b2c98c3eb4b29408316741245b). [Desktop verification](tickets/LITE-003-markdown-syntax.md#verification) covers the original implementation.                                      |

Keep one file per ticket in [tickets/](tickets/). Record the implementation and verification there when it lands.
