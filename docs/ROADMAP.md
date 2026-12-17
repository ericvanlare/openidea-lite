# OpenIDEA Lite roadmap

**Next milestone** — Install Lite on a clean Apple Silicon Mac without a build toolchain. Today, [building from source](../README.md#install-on-macos) is the only supported install path. The nightly workflow verifies builds. Publishing is off.

## Releases

| Ticket                                                                          | Status    | Next step                                                                                                        |
| ------------------------------------------------------------------------------- | --------- | ---------------------------------------------------------------------------------------------------------------- |
| [LITE-002 · Apple Silicon nightlies](tickets/LITE-002-nightlies.md)             | Verifying | Track runner allocation and build completion for seven nights. Prepare the protected signing and publishing job. |
| [LITE-004 · Install Lite on macOS](tickets/LITE-004-distribution.md)            | Planned   | Rehearse packaging a DMG and ZIP from one app. Test first launch, then add a Lite Homebrew cask.                 |
| [LITE-005 · Update Lite without interrupting work](tickets/LITE-005-updates.md) | Planned   | Design update channels and test install on quit, explicit restart and manual checks against two versions.        |

Packaging and update tests can start while nightlies run. Use the same signed, notarized app for direct downloads and Homebrew. The planned default is Stable, with Nightly available by opt-in. Each Stable release needs a separate promotion decision.

## Editor

The planned global **Language servers** control has two values. **Off** (default) keeps language servers disabled. **Automatic** lets installed servers start when you open supported files in trusted projects. Both map to the existing [`languageServers` setting](../README.md#settings) and take effect after restarting Lite.

## Future work

[LITE-006 · On-demand language servers and idle eviction](tickets/LITE-006-on-demand-language-servers.md) is parked. Revisit it if regular use of Automatic shows that idle servers consume too much memory.

## Landed on `lite`

| Ticket                                                                                 | Verification and follow-up                                                                                                                                                                                                         |
| -------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| [LITE-001 · Reduce CPU spikes in Commit and Git Log](tickets/LITE-001-git-refresh.md)  | [Project tree limit verified](tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff). Measure overlap between full status scans and Git Log reads at the remaining peaks.                                                      |
| [LITE-003 · Reveal Markdown syntax at the cursor](tickets/LITE-003-markdown-syntax.md) | [Integrated on `lite`](https://github.com/ericvanlare/openidea-lite/commit/7b5895634bccb0b2c98c3eb4b29408316741245b). [Desktop verification](tickets/LITE-003-markdown-syntax.md#verification) covers the original implementation. |

Keep one file per ticket in [tickets/](tickets/). Record the implementation and verification there when it lands.
