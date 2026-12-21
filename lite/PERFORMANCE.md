# Checking performance in OpenIDEA Lite

To decide whether [Lite](../README.md) works for you, try a project you edit often. The number of files, number of Git checkouts, restored tabs, and language tools all matter. A quick launch and a quiet laptop are separate things to check.

## Try it on your Mac

1. **First edit.** Open a project, leave a scratch file or throwaway source file in front, and quit Lite. Start a timer when you reopen the app. Stop when the first character you type appears in that editor. Undo the edit. If you measure the first launch separately, include any setup prompts in your notes.
2. **First search.** On another launch, press Shift twice as soon as the window opens and type a filename you know. Pick a file you haven’t opened recently. Time both the first matching result and the moment you can edit the file. Repeat with the same query after the scan finishes. Recent files can rank higher on later runs, so note which tabs were restored.
3. **Idle CPU and memory.** In Activity Monitor, watch the app and its WebKit processes. Record memory and CPU when the window opens and again after a few minutes without input. Check for builds, terminals, language servers, and Git fetches before attributing a spike to the editor.
4. **Git.** Open Commit (⌘0) and Git (⌘9). Time how long it takes to see the changes or commits you want. A tool window can appear before the results arrive.

For a comparison, use the same Mac, folder, tabs, and power source. Repeat each trial a few times. Record the app versions and which features you enabled.

## Inspect a slow session

With Lite running, use its bundled launcher in Terminal. For a local build, set `app` to `"$HOME/Applications/OpenIDEA Lite Dev.app"`. The second command prints a local JSON snapshot across open windows.

```sh
app="$HOME/Applications/OpenIDEA Lite.app"
"$app/Contents/Resources/bin/openidea" --version
"$app/Contents/Resources/bin/openidea" --activity
```

- `filename_walk` tracks the initial pass over filenames. A finished event shows how many paths it published.
- `index_scan` and `directory_walk` track index refreshes and directory changes.
- `git_status`, `git_status_paths`, and `git_fetch` distinguish full status scans, checks of specific paths, and fetches.
- `git_branch_info` records each request for full Git branch information, including any history walk to count commits ahead or behind.

Look at `running`, `elapsedMs`, and `count`. The [recorder](OBSERVABILITY.md) keeps up to 512 completed events in memory for 15 minutes. It omits paths and file contents. Each `processCpuMs` value covers the entire backend over the event’s lifetime. Adding overlapping intervals counts some CPU time twice. Use Activity Monitor for WebKit and child processes.

## Measurements so far

### Searching while the folder opens

In one early macOS test of the [filename worker](https://github.com/ericvanlare/openidea-lite/commit/5e8414da4), the first 512 paths were published after 0.28 seconds. The pass finished after 16.26 seconds with 1,015,516 paths and zero indexed symbols. A single filename query against the completed list took 10.9 ms.

The test started the timer just before creating `ProjectIndex::filenames`, recorded the worker’s progress events, waited for it to finish, then timed `find_files` with a limit of 20 results. These measurements exclude app launch, drawing the results, and opening a file. In a [separate desktop session](../docs/tickets/LITE-001-git-refresh.md#what-we-measured), the full filename pass took 24.3 seconds for 1,015,652 files. A particular file can appear at any point in the pass.

### Git in a large workspace

In Power Save Mode, the Project tree gets branch names from Git status. Enable sync details in **Settings › Version Control › Git** to request incoming and outgoing counts. The optional **Check without fetching** mode still contacts remotes. Choose **Never** to disable that check too.

Before Lite started reusing branch names, we timed Project tree branch lookups across 144 Git roots. Each run used the same instrumented macOS build and restored eight tabs. In the control run, we lifted the Power Save limit only for those lookups.

| Run             | Peak lookups in flight | First pass |
| --------------- | ---------------------: | ---------: |
| Control         |                    144 |     3.45 s |
| Limited         |                      2 |     4.83 s |
| Limited, repeat |                      2 |     4.68 s |

All 61 visible branch labels matched Git. In both limited runs the backend and its child processes had lower CPU peaks and similar total CPU time. WebKit was excluded, and remote activity varied. See the [results and controlled replay](../docs/tickets/LITE-001-git-refresh.md#project-tree-at-d2bf586ff).

These tests don’t establish time to first keystroke, end-to-end file opening time, or idle memory use. We haven’t run a matched comparison against a JetBrains IDE.

### Rebuilding locally

The macOS installer enables incremental Rust compilation and stamps the desktop package with the local revision. In one warm run per configuration on an Apple silicon Mac, changing the HTML title and revision took 9m 45s before and 2m 47s after. Both runs used two Cargo jobs and included tests, packaging and signature verification. The first incremental build took 12m 54s with dependencies cached and used about 7 GB for incremental data. Set `CARGO_PROFILE_RELEASE_INCREMENTAL=false` to opt out. Nightly builds keep their own release profile.
