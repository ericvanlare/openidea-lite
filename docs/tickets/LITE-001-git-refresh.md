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

## Git Log prototype

Commit `31610b158` gives the log, branch tree and filters [two shared read slots](../../src/features/vcs/log/reads.ts) in Power Save Mode. On the same render they share a Git branch request for a given root. The next turn starts fresh. Pagination reuses a complete identity from that repository's loaded rows. A reload checks Git config again. The queue drops obsolete history requests before dispatch. A filter change cancels any that already started.

In a mounted [headless test](../../src/features/vcs/__tests__/logPowerSave.test.tsx) with delayed mock replies and 144 Git roots, a single page went from 721 branch requests to 144. The log still included all 144 roots. Tests also cover tied timestamps, cancellation, partial failures, refresh, and a first page filled by one repository.

### Generated Git repositories on macOS

The opt-in benchmark in `be9c3ebf6` mounts the React log view with the branch tree visible, using a [Rust helper](../../crates/ide-vcs/examples/lite_git_log.rs) to serve real Git reads. It generates 15 repositories of 96 commits each and one linked worktree. Two automatically loaded pages returned **the same 600 serialized rows in the same order** in both modes. Every root contributed. Across those pages, branch reads fell from 97 to 32 and Git config reads from 64 to 32.

| Trial      | Power Save Mode | Most outstanding requests | Median elapsed | Median CPU time including Git | Median CPU use during load |
| ---------- | --------------- | ------------------------: | -------------: | ----------------------------: | -------------------------: |
| Two slots  | Off             |                       113 |         272 ms |                      1,492 ms |                       548% |
| Two slots  | On              |                         2 |         295 ms |                        331 ms |                       114% |
| Four slots | Off             |                       113 |         268 ms |                      1,529 ms |                       563% |
| Four slots | On              |                         4 |         227 ms |                        407 ms |                       182% |

Each trial alternated six pairs after a warmup pair. The helper used `rustc -C opt-level=1` with cached release dependencies. It serves each request on a separate thread over local pipes. CPU time includes the helper and its Git subprocesses, excluding the test renderer. The CPU percentages are averages over individual loads. Desktop scheduling, peak CPU, energy and temperature still need live verification.

Two slots saved 78% of CPU time for 23 ms more elapsed time in this trial. Most of the savings came from Git subprocesses. Prefer this setting until tested on a larger workspace. The four-slot trial changed only `LIMIT` and used the same procedure. The branch retains two slots.

To run the paired check with a Cargo release build on macOS, use the following commands at the repository root. The benchmark prints per-load results. Exclude round zero when comparing medians.

```sh
cargo build --locked --release -p ide-vcs --example lite_git_log
LITE_GIT_LOG_BENCH=1 pnpm exec vitest run --maxWorkers=1 --silent=false src/features/vcs/__tests__/logPowerSave.test.tsx -t 'generated Git'
```

## Before merging

- [ ] Use the same workspace, files and repository selection for each trial. Keep filename warmup enabled. Wait for startup and incoming checks to settle. Test opening tabs, ⌘0, ⌘9 and the combined sequence separately, with Power Save Mode on and off. Compare cold and warm log reads separately.
- [ ] Capture `openidea --activity` before and after each trial within 15 minutes. Compare event IDs and dropped counts. Record peak CPU at one-second intervals, total CPU time, time to usable results, and resident memory. Include child processes. Verify identical changes, branches and log rows, an external edit, manual refresh and manual Fetch.
- [ ] Trace the five scans from [refresh requests](../../src/features/vcs/store.ts) through [coalescing](../../crates/ide-host/src/ops/vcs.rs). If needed, add fixed trigger labels before coalescing and a count of log requests in flight. Keep reporting bounded and path-free.
- [ ] Check the effect of upstream [#10155](https://github.com/l0ng-ai/openidea/pull/10155) on repeated status scans after the upstream update. That change combines some scheduled and immediate refreshes. The cause of the five original scans remains open.
- [ ] Evaluate status and log changes independently and together. Verify selection, paging and cancellation in the app before proposing either change upstream.
