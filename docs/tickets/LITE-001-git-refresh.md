# LITE-001 · Reduce Git work when opening tabs and Git Log

[Lite roadmap](../ROADMAP.md) · [Activity recorder design](../../lite/OBSERVABILITY.md) · macOS build `eb9636b0e`

Opening tabs and pressing ⌘9 in a large workspace coincided with five full Git status scans. Each covered all 144 repositories. Find out why status kept refreshing and make the default cost of opening Git Log depend on the active repository.

## What we measured

| Phase           | `openidea --activity`                                                                                                                                                                                                                        | Separate macOS measurements                                                                                                                                                                       |
| --------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Startup         | One filename walk published 1,015,652 files in 24.3 s. A full status scan took 5.0 s. Later, 144 background fetch requests over about 69 s were followed by a second full status scan.                                                       | Stack samples included Git directory traversal and ahead/behind commit counting. CPU settled to 0–1% before the interactive test.                                                                 |
| Tabs and ⌘9     | Five `git_status` events, each covering 144 repositories. They lasted 4.835, 4.777, 3.623, 3.392 and 3.533 s, totaling **20.16 s of elapsed time**. No new fetch, filename walk, index scan or recursive watcher event. Zero dropped events. | Backend CPU peaked near **559%** over one second. Stack samples caught `vcs_status` and `vcs_log`. Lite opened all 144 Git Log databases. Backend resident memory rose from about 2.1 to 3.2 GiB. |
| After the burst | No additional status scans for over a minute.                                                                                                                                                                                                | Backend CPU returned to 0–1%. Resident memory stayed near 3.2 GiB.                                                                                                                                |

The recorder counts actual scans after coalescing. It labels the caller [`unknown`](../../crates/ide-core/src/activity.rs) and has no Git Log event. We ran both gestures together, so we cannot say which one triggered each scan or how much CPU each consumed. `processCpuMs` includes concurrent backend work. A background fetch event counts a request, even if it skips a remote.

## Reproduce and isolate

1. Open a workspace containing many local Git repositories. Use local remotes for automated tests. Leave Git Log closed until startup activity and incoming checks settle.
2. Run `openidea --activity` before and after each trial. Compare new event IDs, check `dropped` and capture snapshots within the 15-minute window. Record backend CPU and resident memory separately.
3. From the same idle state, try opening tabs alone, ⌘9 alone and then both together. Keep the files and repository selection constant. Repeat with the log cache warm.
4. Trace [status requests](../../src/features/vcs/store.ts) through [coalescing and execution](../../crates/ide-host/src/ops/vcs.rs). Add fixed trigger labels and a count of repositories queried by [Git Log](../../src/features/vcs/logStore.ts) if needed. Preserve bounded, path-free reporting.

## Proposed fixes and acceptance checks

- [ ] Default [incoming checks](../../src/features/vcs/incoming.ts) to `vcs.git.incomingCheck = "never"` in Lite. Verify zero automatic fetch requests on a fresh profile and a working manual Fetch. Test existing profiles separately because Lite seeds settings only once.
- [ ] Open Git Log for the active repository by default. Verify a single repository is queried and an explicit all-repositories view still works.
- [ ] Eliminate redundant full status scans on unchanged workspaces. Verify a real edit refreshes the affected repository and an explicit full refresh still returns correct results.
- [ ] Repeat the three trials on the same fixture and record before/after scan counts, log scope, CPU and memory here. Keep filename warmup enabled and require no repository exceptions or project configuration.
