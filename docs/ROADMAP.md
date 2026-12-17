# OpenIDEA Lite roadmap

**Next milestone** — Install Lite on a clean Apple Silicon Mac without a build toolchain. Today, [building from source](../README.md#install-on-macos) is the only supported install path. The nightly workflow verifies builds. Publishing is off.

## Releases

| Ticket                                                                          | Status          | Next step                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-002 · Apple Silicon nightlies](tickets/LITE-002-nightlies.md)             | Verifying       | Track runner allocation and build completion for seven nights. Prepare the protected signing and publishing job.                                                                                  |
| [LITE-004 · Install Lite on macOS](tickets/LITE-004-distribution.md)            | Rehearsed       | [Private packaging passed](tickets/LITE-004-distribution.md#private-rehearsal). Verify signing, first launch and Homebrew on a clean Mac.                                                         |
| [LITE-005 · Update Lite without interrupting work](tickets/LITE-005-updates.md) | Private testing | [End-to-end macOS trial](tickets/LITE-005-updates.md#end-to-end-macos-trial). Private quit and relaunch exercised. Run the final desktop matrix and verify Developer ID, enrollment and recovery. |

Packaging and update tests can start while nightlies run. Use the same signed, notarized app for direct downloads and Homebrew. The planned default is Stable, with Nightly available by opt-in. Each Stable release needs a separate promotion decision.

## Performance and maintenance

| Ticket                                                                          | Status    | Next step                                                                                                                     |
| ------------------------------------------------------------------------------- | --------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [LITE-007 · Reproducible benchmarks](tickets/LITE-007-benchmarks.md)            | Verifying | [Idle memory results](tickets/LITE-007-benchmarks.md#ten-minute-idle-memory). Check the first two compatible nightly reports. |
| [LITE-008 · Upstream synchronization](tickets/LITE-008-upstream-sync.md)        | Planned   | Prepare reviewed integrations and handle conflicting or stale candidates.                                                     |
| [LITE-009 · Test isolation](tickets/LITE-009-test-isolation.md)                 | Planned   | Keep desktop prompts and relaunch tests in a dedicated macOS session.                                                         |
| [LITE-010 · Upstream contributions](tickets/LITE-010-upstream-contributions.md) | Planned   | Evaluate duplicate Git reads and refreshes for an upstream fix.                                                               |

## Parked

[LITE-006 · On-demand language servers and idle eviction](tickets/LITE-006-on-demand-language-servers.md) stays parked. [Off and Automatic](../README.md#settings) have shipped in source. The [ten-minute test](tickets/LITE-007-benchmarks.md#closing-the-last-document) recovered 547 MiB by stopping two servers after their last documents closed. The proposed first experiment would retire unused servers after a grace period.

## Landed on `lite`

| Ticket                                                                                 | Verification and follow-up                                                                                                                                                                                                                                                                                  |
| -------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-001 · Reduce CPU spikes in Commit and Git Log](tickets/LITE-001-git-refresh.md)  | [Project tree limit verified](tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff). Recheck status and Git Log overlap after these [Power Save changes to fetches, branch lookups and focus refreshes](https://github.com/ericvanlare/openidea-lite/commit/8de5dac277991076435f73d5964a6d17cc316aa1). |
| [LITE-003 · Reveal Markdown syntax at the cursor](tickets/LITE-003-markdown-syntax.md) | [Integrated on `lite`](https://github.com/ericvanlare/openidea-lite/commit/7b5895634bccb0b2c98c3eb4b29408316741245b). [Desktop verification](tickets/LITE-003-markdown-syntax.md#verification) covers the original implementation.                                                                          |

Keep one file per ticket in [tickets/](tickets/). Record the implementation and verification there when it lands.
