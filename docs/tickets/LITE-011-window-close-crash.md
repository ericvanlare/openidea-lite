# LITE-011 · Closing one of two project windows crashes Lite on macOS

**Status** Open · [Roadmap](../ROADMAP.md) · [Test isolation](LITE-009-test-isolation.md)

Closing the second project window took down the whole app, putting unsaved work in the first window at risk. The logs confirm one occurrence. We don't yet know how often it happens.

## Steps from the report

1. Launch Lite with a local workspace in the main window.
2. Open a different local folder in a new window. Lite logged `new_window=true tab_anchor=None`.
3. Close only the second window. In the reported session it had been open for about 56 minutes.

**Expected** Only the second window closes. The first stays open and usable in the same process.

**Actual** Both windows disappeared. macOS reported `EXC_BAD_ACCESS (SIGSEGV)` at `0x10` on the main thread.

## Evidence

OpenIDEA Lite 0.1.61 ([`b606e1aa4`](https://github.com/ericvanlare/openidea-lite/commit/b606e1aa4e14ac6f1bd5ad41c40cd559fcfeee6f)), macOS 26.6.2 (25G83), arm64, WebKit 21624.5.1.11.3. Tauri 2.13.0 and Wry 0.58.2.

The Lite log, macOS unified log and crash report give this timeline for the same process. Times are rounded from the initial Lite close request.

|  Elapsed | Event                                                                                                                                         |
| -------: | --------------------------------------------------------------------------------------------------------------------------------------------- |
|     0 ms | Lite logged `window close requested window="project-1" quitting=false`.                                                                       |
|    18 ms | WebKit marked the second page invisible.                                                                                                      |
|    42 ms | Lite logged `project window closed window="project-1"` in `WindowEvent::Destroyed`.                                                           |
| 47–48 ms | WebKit logged `WebPageProxy::close` and `WebProcessProxy::removeWebPage` for that page.                                                       |
|    83 ms | The crash report captured thread 0 in `WebKit::RemoteLayerTreeDrawingAreaProxy::commitLayerTree` (+1388), called through `didReceiveMessage`. |

Lite logged no close request for `main` and no exit request before the crash. [Upstream #5513](https://github.com/l0ng-ai/openidea/issues/5513) has the same top frame and fault address.

## Investigation and acceptance

Check whether a pending rendering update overlaps page teardown. The timing alone cannot establish the cause. Trace the [close guard](../../src/features/app/closeGuard.ts), [window hiding](../../src-tauri/src/window_groups.rs) and [destruction handler](../../src-tauri/src/lib.rs) alongside WebKit page events. The [existing two-window test](../../src/features/app/__tests__/windowClose.test.ts) mocks native calls and cannot exercise WebKit.

- In an isolated macOS session, repeat with two disposable folders, both idle and while the second window repaints. Record attempts and crashes before and after the fix.
- Close either window and verify the other still accepts edits, retains unsaved changes and can save them. Confirm the process stays alive and no new crash report appears.
- Verify cancelling a close keeps both windows open and explicit Quit still honors unsaved-change prompts.
