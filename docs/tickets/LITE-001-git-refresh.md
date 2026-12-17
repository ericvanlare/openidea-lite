# LITE-001 · Reduce CPU spikes in Commit and Git Log

[Lite roadmap](../ROADMAP.md) · [Activity recorder design](../../lite/OBSERVABILITY.md) · macOS build `eb9636b0e`

Opening tabs and pressing ⌘9 in a large workspace coincided with five full Git status scans. Each covered all 144 repositories. Keep the workspace-wide overview of changes, branches and history in Commit (⌘0) and Git Log (⌘9). A slower refresh is acceptable if it lowers peak CPU and keeps the UI responsive. No project settings or repository exceptions.

[Power Save changes](https://github.com/ericvanlare/openidea-lite/compare/8c48443f7...b94a771b8) landed on `lite`. The [desktop comparison](#project-tree-at-d2bf586ff) covers the final limits. The [headless replay](#opening-git-log-during-a-status-refresh) covers a later race between a status scan and the first Git Log open.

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

## Desktop comparison at `c09ae766b`

With an existing cache, Power Save Mode reduced peak backend CPU by about 61% during a full refresh and the first Git Log open. At this revision, worktree lookups still ran outside the queue.

One paired run used identical copies of an existing Git Log cache, off then on. These are individual observations on Apple Silicon. Elapsed time ends at the later of the last Git reply or the action check 60 ms after completion. Peak CPU covers the backend over a rolling second, sampled every 100 ms. CPU seconds also include child processes charged at exit. Both measures exclude the WebKit renderer.

| Action                                     | Peak backend CPU off → on | CPU seconds off → on | Elapsed off → on |
| ------------------------------------------ | ------------------------: | -------------------: | ---------------: |
| Refresh status                             |               463% → 175% |         10.78 → 6.83 |    4.25 → 5.94 s |
| First Git Log open                         |               496% → 192% |        47.32 → 31.02 |  32.45 → 32.91 s |
| Reload Git Log                             |                100% → 33% |         13.06 → 5.87 |    1.61 → 3.49 s |
| Refresh status and reload Git Log together |               430% → 244% |        24.84 → 23.27 |    6.03 → 9.32 s |

The first open peaked at 3.29 → 3.01 GiB resident in the backend. The warm reload completed its initial request in about 0.90 → 1.95 s. A second pair started with empty Git Log caches. First open took 39.19 → 40.05 s and peaked at 416% → 190% backend CPU. Total CPU time was 59.48 → 47.78 s.

A temporary driver invoked the desktop actions in a separate release build with isolated settings and WebKit sessions. It left filename warmup enabled, disabled scheduled fetches for the comparison and waited for startup to settle. We excluded a restored session and repeated a run because branch and history fingerprints differed across a scheduled fetch in another session. Power Save Mode changes other editor behavior too, so the earlier isolated benchmarks help interpret the results.

- Both modes returned matching fingerprints of changes, heads, branches and 600 ordered log rows across 144 roots, then 900 rows after paging. Selection and superseding a reload worked. A disposable repository verified detection of an external edit, manual refresh and Fetch from a local remote.
- Opening 12 tabs, Commit, Git Log and reopening them together caused no full scans. Activity recorded one at startup and one per explicit refresh, with zero dropped events. The five original scans did not recur with upstream [#10155](https://github.com/l0ng-ai/openidea/pull/10155) included. Their cause remains unknown.
- Peak outstanding branch, tag, ref, config and log reads fell from 978 to 2 on first open. Both modes also issued 288 [worktree requests](../../src/features/vcs/worktrees.ts). With Power Save on, a sample caught 34 concurrent `git worktree list` processes. Estimated peak CPU including child time still reached about 726% on first open, versus 170% on reload. Child accounting can bunch work at process exit. These readings do not measure temperature.
- Startup separately issued 432 requests for remote information and recorded six rejected Git requests in both modes. The driver did not capture their reasons. The measured interactive phases had no rejected Git requests.

## Worktree comparison at `83fa9034c`

In Power Save Mode, the [branch tree](../../src/features/vcs/worktrees.ts) and [Worktrees tab](../../src/features/vcs/WorktreesPanel.tsx) now share the two Git Log read slots. Closing or reloading a view skips stale requests still in the queue. Reads already in progress finish normally. Power Save off keeps the existing behavior.

The same isolated release build ran twice with Power Save on and identical copies of the existing Git Log cache. The control bypassed the queue only for worktree reads. These are single observations using the desktop method above. Estimated peaks here **include child CPU** charged at exit, which can bunch short processes into a single sample.

| Action             | Peak worktree requests, control → queued | Estimated peak CPU |   CPU seconds |         Elapsed |
| ------------------ | ---------------------------------------: | -----------------: | ------------: | --------------: |
| First Git Log open |                                  288 → 2 |        766% → 191% | 30.78 → 25.59 | 27.76 → 24.62 s |
| Worktrees tab      |                                  144 → 2 |        386% → 173% |   3.89 → 1.89 |   0.50 → 1.12 s |

First open still made 288 worktree requests across 144 roots. The largest sample of concurrent Git children fell from 250 to 2. Backend-only peak CPU changed little (194% → 191%). Switching back to the log as soon as lookups began let just 6 of 144 requests start in the queued run.

For **Power Save off → on**, we reused the queued run above and added one run with the same cache and Power Save off. First open took 22.36 s → 24.62 s at an estimated peak of 922% → 191%. A separate pair with empty Git Log caches took 38.36 s → 41.65 s at 899% → 191%.

- All five runs matched on changes, heads, branches, worktree replies and 600 ordered log rows, then 900 after paging. A disposable repository with a linked worktree passed branch switching, external edits, manual refresh and local Fetch in both modes. The generated Git benchmark now includes worktrees. All 14 loads matched on 600 rows, with 129–130 outstanding reads off and 2 on.
- Startup still issued 432 remote queries per run. The six rejected reads were `vcs_revision_files` returning `notFound` during [file history checks](../../src/features/vcs/fileRevisions.ts). No interactive Git reads failed. Estimated peak CPU at startup reached 855% with the queue enabled and the existing cache. The following startup test separates those calls.
- The recorder dropped no events. One extra full status scan started between hiding Commit and the manual refresh in the control. The five-scan burst did not recur.

## Startup at `5952a5ff1`

The original one-second window at 855% CPU started about 0.13 s after the full status scan finished. The backend accounted for 83 percentage points and children for 772. Tracing the callers explained the 432 local [`git remote -v` reads](../../crates/ide-vcs/src/remotes.rs) across 144 roots.

- [GitHub review mode](../../src/features/github/reviewMode/index.ts) reads [each repository’s remotes](../../src/features/github/data/repository.ts) once to find GitHub projects.
- [Open on Remote and Copy Link](../../src/features/vcs/openOnRemote.ts) share a URL map. [Status](../../src/features/vcs/store.ts) publishes the roots and then the selected branch's upstream in the same turn. Each notification triggered a full pass. Both passes overlapped 144 [file history](../../src/features/vcs/fileRevisions.ts) requests that list committed files for menu availability.

Power Save Mode now combines the two menu updates and shares the existing two read slots across GitHub discovery, link menus and file history. GitHub and the menus read at different times, so each still gets a fresh list. Queued work skips superseded checks.

In one diagnostic launch we staggered the batches. Estimated peak CPU reached 178% during project tree branch lookups, 347% during GitHub discovery, **643% during the two menu passes** and 377% during file history. Each window includes concurrent activity. These peaks cannot be added together.

| Startup behavior                            | Remote reads | Estimated peak CPU | CPU seconds | Last menu lookup after status |
| ------------------------------------------- | -----------: | -----------------: | ----------: | ----------------------------: |
| Prior scheduling                            |          432 |           862–914% |   33.9–34.6 |                   1.25–1.39 s |
| Combine menu updates and limit remote reads |          288 |               608% |        28.4 |                        1.60 s |
| Also limit file history                     |          288 |           346–353% |   28.0–28.3 |                   2.49–2.78 s |

One instrumented macOS release build ran with isolated profiles, Power Save on, filename warmup enabled, scheduled fetches off and no restored tabs. Test switches bypassed the new scheduling for the controls. We ran the first and last rows twice in opposite order and the middle row once. CPU includes children charged at exit and excludes WebKit. Backend-only peaks were 194–196% before and 201–205% after. The savings came from Git subprocesses.

Across all six launches, changes, heads, branch details, menu URLs, GitHub choices and file lists matched. Each launch recorded one full status scan and zero dropped events. All six `notFound` results per launch came from file history falling back to `HEAD` where Lite had no head commit. The fallback is unchanged.

## Restored tabs and automatic checks at `55d77a680`

Three isolated launches of one macOS release build restored the same eight tabs, selection and Git Log cache. Power Save stayed on. The controls bypassed only the new startup scheduling. The driver invoked the ⌘9 action as the first automatic fetch started. Git Log became visible in 39–45 ms. Peak CPU includes children charged at exit and excludes WebKit. Startup ends at that first fetch.

| Run            | Startup peak | Peak from first fetch through refresh | Time to 300 rows | Scoped status scans |
| -------------- | -----------: | ------------------------------------: | ---------------: | ------------------: |
| Control        |         874% |                                  520% |           60.6 s |                  19 |
| Patched        |         365% |                                  297% |           23.8 s |                   1 |
| Repeat control |         806% |                                  483% |           23.6 s |                   4 |

All three launches made 144 automatic requests. Git reported 134 successful remote results, 11 repositories with empty reports and no fetch errors. Each launch recorded one full status scan at startup and one after fetches, with zero dropped events. The patch reduced startup remote reads from 432 to 288. The six known file history misses persisted.

**Live refs changed during the test.** The first control saw branch lists change in 17 repositories, eight canceled log requests and 1,381 log reads before the manual reload. The patched run saw stable branch lists and 288 log reads. Their final 600 rows matched after reload. The repeat control matched the patched run's first 600 rows, then Git recorded remote updates in two repositories and the view grew to 603 rows. After reload the 600-row history fingerprint differed. The startup peak improved in both comparisons. Fetch activity varied too much to credit the patch for faster history.

## Controlled incoming changes

One updated remote branch can restart history for **every repository**. The [watcher](../../src/features/vcs/store.ts) scopes status to the changed root, then advances the shared `refsVersion`. [Git Log](../../src/features/vcs/GitLog.tsx) compares branches and refs across all roots. A changed signature [cancels the current load and starts over](../../src/features/vcs/logStore.ts). The [branch filter](../../src/features/vcs/log/FilterBar.tsx) also read every root after each status refresh. The [Project tree](../../src/features/vcs/rootSync.ts) independently read branch info for every root on the same event.

Commit `ceca3ca30` batches these workspace-wide checks during [automatic fetches](../../src/features/vcs/incoming.ts) across multiple Git roots in Power Save Mode. The filter follows ref changes. Scoped status stays live. A full refresh publishes refs immediately, and cancellation flushes any outstanding changes. During a slow fetch, pending checks run every 30 seconds. External ref changes can share that delay. The fetch policy and repository selection are unchanged.

To reproduce, give 144 clones separate local bare remotes and eight commits each. Advance the 16th remote and every eighth one after it by one commit, including the last. Use unique timestamps and restore the same starting clones for both runs. With eight Markdown tabs restored and automatic checks enabled, open Git Log on the first background fetch. Space the fetch starts 160 ms apart and count reads through the end of automatic activity, before a manual reload.

One instrumented macOS release build ran with Power Save on and a fresh cache for each run. The control bypassed only batching and the filter change. Both runs completed 144 local fetches in about 23 seconds, with 17 scoped status checks, two full status scans including startup and zero dropped events. The table covers the first fetch through the last automatic refresh. CPU includes backend and child time charged at exit, excluding WebKit.

| Run     | Ref-triggered reloads | History reads | Branch lists | Branch info | CPU seconds | One-second peak | First 300 rows |
| ------- | --------------------: | ------------: | -----------: | ----------: | ----------: | --------------: | -------------: |
| Control |                     9 |         1,324 |        4,482 |       2,466 |       56.13 |            276% |         6.74 s |
| Batched |                     1 |           432 |          738 |         162 |       24.20 |            222% |         6.52 s |

All nine control reloads interrupted an active load. Three dispatched history requests reported cancellation. Batching let the initial load finish and updated history once after the fetch. The last watcher event arrived late enough to cause one more ref comparison. Its signature matched, so history stayed put.

All 17 new tips appeared automatically. Git Log [retains earlier rows](../../src/features/vcs/logStore.ts) through the last surviving commit in the loaded window, so the two runs kept 615 and 612 rows. Every displayed commit key matched the corresponding prefix of Git’s timestamp-ordered history. The first 600 serialized rows matched across both runs and their manual reloads.

With no pacing, the fetches took 7–8 seconds. Both runs restarted an active load once. Batching reduced branch lists from 3,041 to 737 and peak CPU from 405% to 352%, but issued **more** history reads (432 → 484). CPU time fell from 30.53 to 27.32 seconds. The last Git reply arrived at 12.0 seconds in the control and 12.5 seconds with batching. These single pairs do not establish a latency improvement or a CPU ceiling.

A 41.5-second fetch refreshed history at 30.2 seconds and again after completion. With all remotes already current, there were no extra history reloads. All six release runs matched Git’s commit order and returned the same first 600 rows after settling. The [regression test](../../src/features/vcs/__tests__/incoming.test.ts) checks the interval, manual refresh, cancellation and Power Save off.

## Live workspace at `5d43e4cca`

After installation, a separate instrumented macOS release build ran three times with Power Save on. Each restored the same eight tabs, active file and cache, then invoked ⌘9 at the first automatic fetch. The middle run bypassed only batching and the branch filter change. CPU covers the backend and child processes from the first fetch through automatic refresh, excluding WebKit. Peak uses a rolling second.

| Run            | Watcher events | History reloads | History reads | CPU seconds | Peak | First 300 rows |
| -------------- | -------------: | --------------: | ------------: | ----------: | ---: | -------------: |
| Batched        |             13 |               2 |           576 |        79.4 | 383% |         31.1 s |
| Control        |              2 |               0 |           288 |        60.3 | 379% |         23.4 s |
| Batched repeat |              2 |               1 |           432 |        59.0 | 339% |         23.4 s |

All three runs completed 144 automatic requests without fetch errors. Each recorded two full status scans and zero dropped events. Startup peaked at 307%, 340% and 343% respectively. The six known file history misses remained. Incoming refs changed at different times and in different repositories. The live runs cannot isolate the CPU savings from batching.

- The first batched run saw events from ten roots. History reloaded twice, once during a load. The repeat saw two late events and reloaded once after fetching. The selection survived in every run. Refresh preserved all 632 and 605 serialized rows in the batched runs, and a fresh load matched their first 600. In the control the 600 commit IDs and order matched, but some row data changed on Refresh.
- All three peaks during automatic checks overlapped [Project tree](../../src/features/vcs/rootSync.ts) branch updates with 144 outstanding `vcs_branch_info` requests. Backend CPU accounted for 357, 357 and 339 percentage points at those peaks. Other reads overlapped. Batching changes how often this happens while leaving the size of each burst unchanged.

## Project tree at `d2bf586ff`

[Project tree branch lookups](../../src/features/vcs/rootSync.ts) now share the two Git read slots in Power Save Mode. A newer refresh or disposal skips queued reads from the old pass. The [regression test](../../src/features/vcs/__tests__/rootSync.test.ts) holds one slot open, changes roots mid-pass and checks that Power Save off still starts every lookup immediately.

After installation we repeated the [live comparison](#live-workspace-at-5d43e4cca) with eight restored tabs, automatic checks and ⌘9 at the first fetch. The control bypassed only the Project tree limit in the same instrumented release build. Each run made three passes over 144 roots. Peak outstanding tree requests fell from **144 to 2**. All 61 visible labels matched the recorded heads.

| Run            | Watcher events | First tree pass | Startup peak | Fetch peak | Time above 300% | CPU seconds | First 300 rows |
| -------------- | -------------: | --------------: | -----------: | ---------: | --------------: | ----------: | -------------: |
| Limited        |              9 |          4.83 s |         264% |       347% |           2.2 s |        96.2 |         29.0 s |
| Control        |              5 |          3.45 s |         347% |       413% |           4.5 s |        95.3 |         23.5 s |
| Limited repeat |              4 |          4.68 s |         303% |       323% |           1.0 s |        92.5 |         23.7 s |

CPU includes the backend and children, excluding WebKit. The first fetch separates startup and fetch peaks. Time above 300% uses the rolling one-second average from launch until automatic work settled. CPU seconds cover that same period. Remote activity varied. Both limited runs had lower peaks and similar total CPU time.

All three completed 144 automatic requests without fetch errors or dropped events. Refresh kept the selected commit and all 627, 602 and 604 rows respectively. A fresh load matched each run’s first 600 rows. The six known file history misses remained.

In the [controlled replay](#controlled-incoming-changes), both controls and the limited run agreed on 144 labels, 17 incoming badges and the first 600 serialized rows. Every displayed commit matched Git’s order. The first control ran two extra full status scans. Comparing the two runs with matching work, the fetch peak barely changed (226% → 223%). The first tree pass took 0.03 → 1.12 seconds and the first 300 rows took 6.59 → 6.83 seconds.

Keep the limit. Both remaining live fetch peaks overlapped a full status scan with Git Log reads. Measure that overlap before changing refresh scheduling.

## Opening Git Log during a status refresh

We replayed the overlap on `dce755f6a` after Power Save stopped scheduling fetches. The replay exposed two sources of repeated work.

- On first open, the [branch tree](../../src/features/vcs/log/BranchesPanel.tsx) asked every root for worktrees before it had branches. Loading the selected branch list invalidated that entire pass. In Power Save Mode, the tree now waits for a branch list. Other roots still supply their own lists if the selected one fails.
- [Status](../../src/features/vcs/store.ts) could finish a scan by replacing freshly opened branch and stash lists with empty snapshots from the start of that scan. The log treated the missing branches as a ref change. In both modes, status now publishes only lists it queried. The next explicit refresh still updates those lists, including when they really become empty.

A headless replay mounted Git Log with the branch tree visible and 144 synthetic roots in Power Save Mode. We started a second full status refresh after discovery, held the status reply until the log showed one commit per root, then released the same unchanged status. Counts cover the overlap through the end of that refresh.

| Requests                      | Before | After |
| ----------------------------- | -----: | ----: |
| Worktree lists                |    432 |   144 |
| Git user configuration        |    578 |   290 |
| History                       |    288 |   144 |
| Branch lists, tags, refs each |    288 |   288 |

All 144 serialized commits, their order, selection and the **Open Existing Worktree** menu item matched. A later tip change updated the log in both runs. The [store test](../../src/features/vcs/store.switch.test.ts) holds back a scan while opening the two lists. The [mounted log test](../../src/features/vcs/__tests__/logPowerSave.test.tsx) checks one worktree request per root.

Separately, we replayed the [worktree](../../crates/ide-vcs/src/manage.rs) and [configuration](../../crates/ide-vcs/src/lib.rs) commands with two workers on 144 generated one-commit repositories. Each pass ran `git worktree list --porcelain` once per root and `git config --get` for `user.email` and `user.name` per root, with two additional config reads for the selected root. The control repeated worktree reads twice and the per-root config reads once to match the original counts. All 432 distinct replies matched.

On Apple Silicon with Apple Git 2.50.1, median child CPU time fell from 13.43 to 5.66 seconds and elapsed time from 8.52 to 3.61 seconds. We alternated order over six pairs after warmup with global and system Git config disabled. These times cover just those commands. Desktop CPU peaks, Git history execution and end-to-end latency were outside the replay.

When the simulated branch tip moved, the log still started two reloads. They shared some reads but requested branches again after comparing refs. Check that both branch and tag changes stay visible during a slow refresh before combining those reloads.

## Integration checks

- [x] Share the two slots with worktree lookups, skip obsolete batches and recheck first open and branch switching.
- [x] Isolate startup remote discovery and file history. Check result parity and the time until remote links are ready.
- [x] Repeat with restored tabs and normal incoming checks. Check responsiveness when opening Git Log during startup.
- [x] Replay the same incoming changes against local remotes and verify the final history against Git.
- [x] Rebuild and install, then check peak CPU, manual refresh and selection in an isolated live workspace comparison.
- [x] Isolate Project tree branch reads. Test the two-slot limit against the same incoming changes and check branch labels, sync counts and time to first history page.
