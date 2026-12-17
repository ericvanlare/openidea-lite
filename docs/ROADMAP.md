# OpenIDEA Lite roadmap

**Next milestone** — Install Lite on a clean Apple Silicon Mac without a build toolchain. Today, [building from source](../README.md#install-on-macos) is the only supported install path. The nightly workflow verifies builds. Publishing is off.

## Releases

| Ticket                                                                          | Status          | Next step                                                                                                                                                                                         |
| ------------------------------------------------------------------------------- | --------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-002 · Apple Silicon nightlies](tickets/LITE-002-nightlies.md)             | Verifying       | Track runner allocation and build completion for seven nights. Prepare the protected signing and publishing job.                                                                                  |
| [LITE-004 · Install Lite on macOS](tickets/LITE-004-distribution.md)            | Rehearsed       | [Private packaging passed](tickets/LITE-004-distribution.md#private-rehearsal). Verify signing, first launch and Homebrew on a clean Mac.                                                         |
| [LITE-005 · Update Lite without interrupting work](tickets/LITE-005-updates.md) | Private testing | [End-to-end macOS trial](tickets/LITE-005-updates.md#end-to-end-macos-trial). Private quit and relaunch exercised. Run the final desktop matrix and verify Developer ID, enrollment and recovery. |

Packaging and update tests can start while nightlies run. Use the same signed, notarized app for direct downloads and Homebrew. The planned default is Stable, with Nightly available by opt-in. Each Stable release needs a separate promotion decision.

## Landed on `lite`

| Ticket                                                                                 | Verification and follow-up                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-001 · Reduce CPU spikes in Commit and Git Log](tickets/LITE-001-git-refresh.md)  | [Project tree limit verified](tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff). Measure overlap between full status scans and Git Log reads at the remaining peaks.                                                      |
| [LITE-003 · Reveal Markdown syntax at the cursor](tickets/LITE-003-markdown-syntax.md) | [Integrated on `lite`](https://github.com/ericvanlare/openidea-lite/commit/7b5895634bccb0b2c98c3eb4b29408316741245b). [Desktop verification](tickets/LITE-003-markdown-syntax.md#verification) covers the original implementation. |

Keep one file per ticket in [tickets/](tickets/). Record the implementation and verification there when it lands.
