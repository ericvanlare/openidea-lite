# Observing background work in OpenIDEA Lite

**Status** Accepted after [design review](https://github.com/ericvanlare/openidea-lite/commit/9b15ce0602b60e1689bf7daabc0b528e9d7317da) · [Lite design](../EDD.md) · Local macOS desktop

## Decision

When the editor gets hot, we need to know which work ran, what requested it, how long it took and how much it touched. Existing process metrics and samples help while a spike is happening. They cannot reconstruct a finished burst. A directory refresh can walk an entire workspace even when symbol indexing is off. Git can also refresh status and fetch in the background.

Add one read-only command, `openidea --activity`. It prints a JSON snapshot from the running Lite process, including work still running. Use the bundled launcher or an existing link to it. Keep a short history in memory with no polling, new files, uploads, preferences, open ports or project setup. Keep the existing Git and index behavior for measurement. Decide which work to eliminate in follow-up changes.

## First measurements

Instrument the actual work once at each boundary. Use fixed operation and trigger labels. Each row carries a count and its unit when known. A missing count stays null.

| Work                  | Known trigger or scope                                         | Count                                                          |
| --------------------- | -------------------------------------------------------------- | -------------------------------------------------------------- |
| Initial filename walk | Project open, after the startup delay                          | Files published                                                |
| Index refresh         | Ignore rules or scope change                                   | Files discovered by the walk                                   |
| Directory walk        | File watcher batch                                             | Files yielded across recursive walks                           |
| Git status            | Full or path-scoped request, initiator unknown                 | Git repositories in scope for full, paths requested for scoped |
| Git branch info       | Full branch details requested through `vcs_branch_info`        | Repository requests, one per call                              |
| Git fetch             | Incoming check with the background flag or other fetch request | Repository requests, one per call                              |

In `ide-index`, time the initial walk separately. At the worker's job dispatch, a scope change supersedes queued ignore rules. Record only the scan that actually ran. Return the existing discovered count through `full_scan` and preserve page release. A cancelled scan may leave its count unknown. Leave snapshot reconciliation and symbol-index startup alone. In a changed-path batch, start one interval lazily at the first recursive directory walk. End it after the changed-path loop, before individual file lookups. Sum the returned walk lengths, including overlapping results. This interval can include intervening metadata checks. Ordinary file saves create no directory-walk event.

In `ide-host`, time the Git part of `merged_status` after full-request coalescing and the fetch arms of `vcs_remote`. A failed or cancelled attempt still consumed time. Ending an interval means the call returned or unwound and makes no claim of success. A single requested path can cover a whole repository. Counts describe scope, and cannot tell how many filesystem calls were made. A fetch request can skip remotes. The background flag distinguishes the periodic check. Other callers may also be automatic. Never infer a user action from timing alone.

This first slice omits regular incremental edits, Git root discovery, remote checks without fetching, unrelated commands, UI stalls, individual projects, remote backends and subprocess CPU. Use the existing performance overlay and OS sampling alongside it. If a future spike falls outside coverage, add one measured boundary with a reproducer.

## Retention, cost and privacy

Keep one module in `ide-core`, already shared by the workers. Enable it once in the Lite desktop process, passing a function that reads the existing `ide_workspace::memory::cpu_time` counter for this process. Other callers have an inactive fast path. Record monotonic start and end times using a scope guard. No per-file events, extra walks, process enumeration, new threads or dependencies.

Keep up to 64 active intervals and the most recent 512 completions across all windows. Retain completions for 15 minutes after they end. Expire on write or query, so idle time costs nothing. Keep long-running work visible. Report overflow so a truncated trace is recognizable. Hold a short lock only for bookkeeping and copying bounded records. Serialize after unlocking. A missed measurement must never fail an IDE operation.

Report stable sequence IDs, start age relative to the snapshot, elapsed milliseconds, running state, labels, counts and the process CPU milliseconds during each interval. Report null when the counter is unavailable. Concurrent activity contributes to that delta, including unrelated work. Never add overlapping intervals or claim per-operation CPU attribution. External Git, WebKit and compiler processes have separate CPU counters.

Only fixed enums, numbers, booleans and nulls enter the recorder. Exclude paths, repository names, arguments, text, environment, errors, project identifiers and timestamps tied to wall time. Closing the application discards the history. A user can redirect output explicitly. Leave existing logging unchanged.

## Transport and compatibility

Reuse the existing owner-only macOS CLI socket and message limit. Dispatch the launcher's `--cli` mode before scanning for scheduler and MCP flags. Preserve direct service entry points. Accept `--activity` only by itself in launcher mode. Reject mixed options in either order before any side effects, including help or version shortcuts. Respect the end-of-options marker for literal paths. Give the snapshot request a distinct wire version with an explicit activity marker, no targets and no diff flag. Older listeners must reject it before their empty-target handler can focus the app. Preserve version 1 opens and diffs. Respond on the socket thread before any main-thread dispatch. Never launch the GUI, change focus or open a folder to read a snapshot. A missing or incompatible listener must give an actionable error and a nonzero exit.

## Acceptance and rollback

- Use deterministic tests for expiry, overflow, active work, overlapping CPU deltas, unavailable counters, early returns and the maximum serialized reply under the existing 1 MiB cap.
- Check the CLI on a temporary socket. Cover normal opens and diffs, literal paths, mixed scheduler and MCP flags in both orders, malformed requests, an old listener and an absent listener. Verify that snapshots contain no sentinel path or content.
- Exercise a generated project and local Git fixtures. Confirm warmup and ignore-rule counts, one rescan after combining a scope change with ignore rules, directory walks versus file edits, coalesced status and fetch classification. Verify that the recording does not change results. Compare enabled and disabled costs with repeated runs of the same local fixture and check that an idle recorder does no work.
- Keep the change separable from policy changes. Removing the desktop enable call disables collection. Revert the observability patch to remove the command and hooks. No migration is needed.
