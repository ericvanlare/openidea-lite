# LITE-001 · Reduce CPU spikes in Commit and Git Log

[Lite roadmap](../ROADMAP.md) · [Activity recorder design](../../lite/OBSERVABILITY.md) · macOS build `eb9636b0e`

Opening tabs and pressing ⌘9 in a large workspace coincided with five full Git status scans. Each covered all 144 repositories. Keep the workspace-wide overview of changes, branches and history in Commit (⌘0) and Git Log (⌘9). A slower refresh is acceptable if it lowers peak CPU and keeps the UI responsive. No project settings or repository exceptions.

## What we measured

| Phase           | `openidea --activity`                                                                                                                                                                                                                        | Separate macOS measurements                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup         | One filename walk published 1,015,652 files in 24.3 s. A full status scan took 5.0 s. Later, 144 background fetch requests over about 69 s were followed by a second full status scan.                                                       | Stack samples included Git directory traversal and ahead/behind commit counting. CPU settled to 0–1% before the interactive test.                                                                 |
| Tabs and ⌘9     | Five `git_status` events, each covering 144 repositories. They lasted 4.835, 4.777, 3.623, 3.392 and 3.533 s, totaling **20.16 s of elapsed time**. No new fetch, filename walk, index scan or recursive watcher event. Zero dropped events. | Backend CPU peaked near **559%** over one second. Stack samples caught `vcs_status` and `vcs_log`. Lite opened all 144 Git Log databases. Backend resident memory rose from about 2.1 to 3.2 GiB. |
| After the burst | No additional status scans for over a minute.                                                                                                                                                                                                | Backend CPU returned to 0–1%. Resident memory stayed near 3.2 GiB.                                                                                                                                |

The recorder counts actual scans after coalescing. It labels the caller [`unknown`](../../crates/ide-core/src/activity.rs) and has no Git Log event. We ran both gestures together, so we cannot say which one triggered each scan or how much CPU each consumed. `processCpuMs` includes concurrent backend work. A background fetch event counts a request, even if it skips a remote.

## What can run at once

- [Status](../../crates/ide-vcs/src/roots.rs) visits repositories in sequence. Within a full scan on a local macOS volume, [gitoxide](../../crates/ide-vcs/src/status.rs) can use six workers to check tracked files.
- [Git Log](../../src/features/vcs/logStore.ts) requests [branches](../../src/features/vcs/multiRoot.ts) and then history across the selected roots. A headless test of one unfiltered `reloadLog()` with 144 synthetic roots and delayed IPC replies saw 144 outstanding branch requests and, separately, 144 outstanding history requests. This measures requests waiting for replies. Backend concurrency and CPU still need measurement. [The view](../../src/features/vcs/GitLog.tsx) also checks refs when it mounts.
- [Incoming checks](../../src/features/vcs/incoming.ts) ran at startup. They were idle during the interactive burst. Leave fetch policy and the default repository selection alone for this experiment.

## Status prototype

Commit `53fe13722` uses one tracked-file worker in **File → Power Save Mode** for full local macOS scans. Lite already seeds this setting on first launch. Turning it off restores the usual limit on the next scan. Scoped file reads, remote volumes, Git CLI status and other platforms retain their existing behavior. Other work can still run concurrently.

The [opt-in benchmark](../../crates/ide-vcs/tests/integration/repo.rs) in `d6aae2019` generates 15 repositories and a linked worktree with 18,304 tracked files in total. Each root has an edit, a deletion, a staged file edited again and an untracked file. All 64 serialized change rows matched on every scan.

| Run                  | Power Save Mode | Median elapsed | Median process CPU time | Median CPU use during a scan |
| -------------------- | --------------- | -------------: | ----------------------: | ---------------------------: |
| With other test work | Off             |       35.62 ms |               125.17 ms |                         362% |
| With other test work | On              |       49.69 ms |                79.13 ms |                         151% |
| Run separately       | Off             |       23.79 ms |               104.15 ms |                         418% |
| Run separately       | On              |       36.95 ms |                55.57 ms |                         150% |

Each run alternated order over eight pairs after warmup on the same Mac. The test used `rustc -C opt-level=1` with cached release dependencies. CPU use is process CPU time divided by elapsed time per scan, with 100% representing one busy core. These are brief averages for status alone. The 559% desktop peak above was a separate one-second sample. This experiment neither measures heat nor sets a CPU ceiling.

To repeat with a Cargo release build on a local macOS volume, run the benchmark alone.

```sh
GIT_CONFIG_GLOBAL=/dev/null GIT_CONFIG_NOSYSTEM=1 cargo test --locked --release -p ide-vcs --test integration repo::bench_power_save_status -- --ignored --exact --nocapture --test-threads=1
```

An earlier comparison on the same fixture shape also tried `vcs.git.cliStatus`. It moved most work to Git subprocesses. Median total CPU time across the process and its children rose from 124 ms to 391 ms, and elapsed time rose from 34 ms to 366 ms. Keep the in-process path for now.

## Before merging

- [ ] Use the same workspace, files and repository selection for each trial. Keep filename warmup enabled. Wait for startup and incoming checks to settle. Test opening tabs, ⌘0, ⌘9 and the combined sequence separately, with Power Save Mode on and off. Compare cold and warm log reads separately.
- [ ] Capture `openidea --activity` before and after each trial within 15 minutes. Compare event IDs and dropped counts. Record peak CPU at one-second intervals, total CPU time, time to usable results, and resident memory. Include child processes. Verify identical changes, branches and log rows, an external edit, manual refresh and manual Fetch.
- [ ] Trace the five scans from [refresh requests](../../src/features/vcs/store.ts) through [coalescing](../../crates/ide-host/src/ops/vcs.rs). If needed, add fixed trigger labels before coalescing and a count of log requests in flight. Keep reporting bounded and path-free.
- [ ] If ⌘9 still spikes, test a small queue for branch, ref and history reads across all roots. Preserve ordering, pagination, cancellation, partial failures and selection. Evaluate this independently of the status patch before proposing either change upstream.
