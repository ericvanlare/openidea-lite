# LITE-006 · Start language servers on demand and stop them after inactivity

**Engineering design · Parked** · [Roadmap](../ROADMAP.md) · [Performance](../../lite/PERFORMANCE.md)

## Current decision

Keep the global Language servers control to two choices, **Off** (default) and **Automatic**. These correspond to `languageServers = false` and `languageServers = true` in [user settings](../../README.md#settings). No on-demand setting or eviction timer has been implemented.

The design below is saved for future work. Revisit it if idle memory becomes a recurring problem in Automatic. First recheck the launch paths against current upstream. Then prototype cold startup for Go to Declaration and compare the diff with the [400-line soft budget](#scope-and-budget).

## Deferred proposal

Add **On demand** as a third global mode. Open a folder, restore tabs, type, search filenames and browse Git without launching a language server. Ask for a definition or usages and Lite starts the providers attached to that document. Lite stops each server about 15 minutes after its last explicit request finishes, even with tabs open.

This is a local desktop policy. Keep Power Save, filename search, symbol indexing, diagnostics, build discovery, dependency discovery and notifications independent. A separately enabled build, plugin or diagnostic process can still do work. A running server can index its own project.

### What we measured

In one instrumented macOS run per configuration on `65cf64f37`, we opened eight TypeScript files in one package inside 144 generated Git repositories (1,001,952 tracked paths). The same function name appeared in every repository and on an unrelated function.

| Existing configuration         | First edit | Find Usages | Files matched |
| ------------------------------ | ---------: | ----------: | ------------: |
| Lite defaults                  |     1.17 s |      33.6 s |           576 |
| Automatic, other Lite defaults |     1.11 s |       31 ms |             3 |

The fallback reported text occurrences across the workspace. A warm vtsls 0.3.0 found the relevant references inside one package. Its Node processes used about 551 MiB. Opening a TypeScript file under a second tsconfig started a second server and the combined Node footprint reached 1,042 MiB. The existing modes establish the trade-off. They tell us little about cold request latency or how much memory a stopped server will return. We need to measure both.

## Proposed user contract

Keep the existing boolean and add one default-false modifier to [LiteSettings](../../crates/ide-core/src/settings.rs). The global `[lite]` section already [freezes at desktop startup](../../crates/ide-workspace/src/settings.rs). Restart after changing it. No project overrides, repository lists or profile migration.

| `languageServers` | `languageServersOnDemand` | Result                                                    |
| ----------------- | ------------------------- | --------------------------------------------------------- |
| false or omitted  | either                    | Off. No execution, even with diagnostics on.              |
| true              | false or omitted          | Automatic. Preserve existing startup and lifetime.        |
| true              | true                      | On demand. Register the same editor actions as Automatic. |

Older binaries can interpret both true as Automatic. Set `languageServers = false` before downgrading for a quiet rollback. If the proposal is revived, a three-way control could write both keys together.

### Which actions should start a server?

Start with **Go to Declaration** and **Find/Show Usages** on ordinary source files. The former restores cross-file navigation and the latter addresses the slow text search measured above. Allow **Restart** on a selected server in the existing status UI. A local answer that short-circuits before the server lookup can stay local.

| Explicit action                              | Where the request originates                                                             | What can wake                                  |
| -------------------------------------------- | ---------------------------------------------------------------------------------------- | ---------------------------------------------- |
| Go to Declaration by key or deliberate click | [Navigation gesture](../../src/editor/lsp/navigation.ts) → `lsp_goto`, definition target | Providers attached to this document            |
| Find Usages, Show Usages or explicit rerun   | [Primary usages search](../../src/features/code-insight/usages.ts) → `lsp_references`    | Same, excluding inherited or secondary queries |
| Restart a visible server                     | [Status UI](../../src/features/code-insight/servers.ts) → `lsp_restart`                  | Only the selected `ServerId`                   |

Typing, automatic completion, hover, modifier previews, code lenses, semantic colors, outlines, diagnostics, passive restarts and tab changes never create or renew demand. They may use a running server. A warm server can therefore serve **other documents sharing its ID**. Opening a different root with a different ID stays cold. Use Automatic for continuous analysis.

Reserve three other actions for a second decision after measuring the diff. In the first slice they can use warm servers or existing fallbacks, may be unavailable cold, and **do not prevent eviction**. Notebook cells, injections, virtual files, diff revisions and language bridges also have no guaranteed cold activation. No implicit switch to Automatic.

## Design

### Carry intent through the existing command

Use the existing [trusted commands](../../crates/ide-host/src/ops/lsp.rs). Give `lsp_goto` and `lsp_restart` a trailing nullable `demandRequest: RequestId`, allocated only by the explicit actions above. References already stream under a request ID, so append `userInitiated: Option<bool>` there. An absent or null argument is passive. Only references accepts a boolean, with false also passive. Only `GotoKind::Definition` can activate via `lsp_goto`. Pass null or Rust `None` at all other typed call sites, including MCP. Regenerate bindings with `pnpm gen:bindings`. The host enforces mode, ownership and trust independently of intent.

- **Declaration.** Keep [edit synchronization](../../src/editor/lsp/lsp.ts), word-offset normalization, the pending hint and `startGesture` checks. In On demand only, send this lookup outside the [shared navigation cache](../../src/editor/lsp/configurationNavigation.ts). A hover may have cached or be awaiting a miss. The server's own `starting` event also invalidates the cache revision, which would cancel the jump even with a fresh key. Preserve Automatic caching. Neither `exact`, a global foreground counter nor the method name establishes intent. [Python analysis](../../src/editor/lsp/semantic/python/members.ts) requests exact definitions too.
- **One gesture.** Only the first dispatch carries demand. Keep `gotoAfterEdits` retries passive. Before navigating or handing a self-target to `showUsagesInstead`, verify the original view, document and caret still own the action. A delayed handoff must never start a server for another split's active file.
- **Usages.** Mark only the primary request from the popup or tool window. Keep plugin and syntax fallbacks and partial results. The inherited lookup can open another root. Keep it passive. Check the search ID, source identity, text and project after sync, on partial and final results and before a single-result jump. On cancellation clear pending UI and discard obsolete results.
- **Restart.** [CMake refresh](../../src/features/run/clangdDatabase.ts), [environment reload](../../src/features/remote-dev/environment.ts), tool installation and internal Rust callers share restart machinery. Only the selected UI action supplies demand. An explicit restart uses the existing restart sequence once, without first doing a normal start. Keep the existing UI. A newly attached cold ID may not be visible there yet.

### Bound the request lifetime

Capture the originating window, project instance, permission generation and source identity/version (for a document) before the first host await. Preserve early local and revision paths. For the native operation, register the ID once via [`begin_project_request`](../../crates/ide-host/src/lib.rs), then pair it with `end_request` on every exit. Adapt the existing position helper for explicit references rather than registering twice. Keep Android's early local lookup separate.

Race acquisition of the reconfiguration lock and the ordinary readiness/query wait against cancellation, project closure and permission invalidation. Check the original window still owns that project, trust, generation and document again under the lock and before returning results. Never apply a stale jump. UI supersession also discards a completed response. It does not imply that a shared startup was killed. Finish any teardown already claimed, even on cancellation.

### Keep activation and eviction in the manager

Install an optional `on_demand.rs` policy on [`LspManager`](../../crates/ide-lsp/src/lib.rs) at [project setup](../../crates/ide-host/src/project.rs), before any attachments. Require `Host.local_desktop` and both global keys. A settings file alone can contain Lite keys on a remote host. Limit the frontend path to the same local desktop context. Shared windows use the project's one manager. Desktop background clients remain passive. Standalone hosts and the lightweight editor keep their existing behavior.

Keep recording attachments and unsaved changes while cold. Use current routing by `ServerId` within one manager. Never infer a server from a file extension or Git root. Reuse [the server state machine](../../crates/ide-lsp/src/server.rs) and its replay of attached documents on readiness.

| Event                          | Transition in On demand                                                                                                                                                                                           |
| ------------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| First explicit lookup          | Under `reconfigure_lock`, validate the request, snapshot current attached IDs, take a scoped guard on each eligible ID and call `ensure_started`. Release the lock before awaiting readiness.                     |
| Concurrent lookup              | Share the start generation. Count both guards. Each guard holds the entry's identity until the native request finishes or drops.                                                                                  |
| Last guard released            | Set a monotonic deadline 15 minutes from release, including cancellation and errors. An old guard cannot renew a replacement entry. A tab left open has no effect.                                                |
| Deadline reached               | Recheck the same entry, deadline, zero active guards and current instance under `reconfigure_lock`. Retire permission before teardown. A waiting action can then start once.                                      |
| Selected Restart or Stop       | Restart claims its guard inside the same lock. Stop retires demand before teardown. Forgetting a server removes its entry.                                                                                        |
| Trust lost or last view closed | Invalidate the permission generation, clear all entries and cancel starts immediately. Reuse upstream teardown. Regrant starts cold. Closing only one view cancels its requests and preserves the shared project. |

**Launch gate.** Deny cold `ensure_started` before preparation. Serialize its final permission check and `begin_start` with retirement under the short policy lock. Validate live membership, execution permission, shutdown and the current entry. Implicit work can only use an existing authorization. It cannot insert entries. Keep trust separate from demand. Invalidate at the [trust transition](../../crates/ide-host/src/trust.rs) and [last detach](../../crates/ide-host/src/lib.rs), before asynchronous cleanup. Serialize regrant behind retirement of the revoked generation. A queued reconfiguration that checks only the current trust boolean can miss a rapid revoke and regrant.

**Shutdown.** Use one weakly owned timer per manager with entries. Check due IDs every 30 seconds, with no project walks. Take `reconfigure_lock` before the short policy lock. Release the latter before any await or event publication. Never hold the document mutex across an await. A request admitted first prevents eviction. Otherwise it waits for retirement and revalidates. Only an explicit guard pins work. Passive traffic and progress can be interrupted. Use internal `stop_instance(server, true)` for a live or still-starting instance. Public `stop` would reacquire the lock. Retain graceful shutdown, escalation and disconnect-only behavior for external peers. Verify actual descendant exit separately.

### Cold paths and failures

- Skip Java prewarming on project open and trust grant. Skip cold tool-running `configured` hooks during reconfiguration and [Go module checks](../../crates/ide-lsp/src/go_mod.rs) on open/save. Keep routing and removal of disabled providers intact. Suppress [automatic JDK provisioning](../../crates/ide-host/src/java_runtime.rs) in On demand. Use existing missing-tool feedback. Lite adds no installer or download on a gesture.
- A passive restart of a cold ID returns before planned stop or readiness waits. A passive restart of a warm ID preserves the deadline. A selected Restart renews the full 15 minutes on last guard release. If permission disappears mid-restart, finish in `Phase::Down`. No waiter should be stranded in `Starting`. Keep upstream crash limits and backoff. An expired or retired entry cannot authorize a retry.
- Keep the ordinary readiness budget (currently 10 seconds). Return the existing fallback or error on timeout. A healthy attached provider ready within that wait should answer the first gesture. Initialization can continue after timeout. Do not retry startup, extend the timeout or navigate on a late readiness event.
- A missing primary can attach a [fallback](../../languages/typescript.toml) after the request snapshots its targets. That request may use syntax fallback. The **next** explicit request can start the newly attached provider. Never grant demand to arbitrary future attachments. For a terminal `Missing` or `Failed` entry, expire permission alone to preserve the failure message. After installation, allow an affected failed ID to reset for the next request without launching cold. Selected Restart also permits an explicit retry after a configuration fix. Never reset the crash count on ordinary demand.

## Scope and budget

Target **400 handwritten production lines** relative to the implementation base. Use additions from `git diff --numstat` so replacement lines count once. Count settings, host glue and passive caller changes. Report deletions, tests, docs and generated bindings separately. These are planning allowances. The design has no measured implementation diff yet.

| Area                                              | Lines |
| ------------------------------------------------- | ----: |
| Settings, project setup and cold preparation      |    40 |
| Two lookups, selected Restart and typed callers   |   115 |
| Manager guards, start gate and timer              |   155 |
| Trust, cancellation, restart and failure handling |    90 |

**First checkpoint.** Trace one real cold declaration through startup, delayed events, cancellation and eviction. Audit every launch and preparation path. Measure the diff and re-estimate the remaining work before extending the slice. If safe implementation runs over budget, report the actual cost and remaining risks for a scope decision. Keep trust, cancellation and lifecycle correctness even if that means a larger estimate. No alternate client, daemon or per-project policy.

**Further actions.** The first slice touches 19 frontend command call sites and two direct Rust MCP calls. Covering all five actions plus Restart would bring those totals to 28 and five respectively. These three need more than a command argument. Only extend the slice with explicit budget headroom and first-gesture tests.

- [Basic Completion](../../src/editor/lsp/completion.ts) needs a one-shot marker tied to the invoking view, document and position. Clear it on change or dismissal. Exclude templates, continuations, Smart Type and typing. `ctx.explicit` alone is ambiguous. Bypass an incomplete passive host completion session.
- [Parameter Info](../../src/editor/lsp/signature.ts) needs an explicit action marker and a stale-result check for edit, dismissal and project switch.
- [Rename](../../src/editor/lsp/rename.ts) needs independent demand on prepare and submit. Revalidate the prepared document and position before submit, then verify versions before applying edits. The dialog can outlive eviction.

## Evidence required before shipping

1. **Settings and IPC.** Exercise old and fresh profiles, each combination above, attempted project overrides and a non-desktop host with both keys true. Isolate the startup freeze per process. Verify omitted, null, malformed, passive and explicit arguments through desktop IPC, including streaming. Check Off and Automatic for regressions.
2. **No surprise launches.** Extend the [mock server suite](../../crates/ide-lsp/tests/integration/mock_server.rs) with a controlled clock and recording tools. Restore tabs, edit, search, browse Git, hover, auto-complete, refresh CMake, reload settings, save `go.mod`, grant trust and install a tool. Assert zero cold starts, no cold helper invocations or JDK download and no deadline extension. Test a selected Restart separately.
3. **First gesture.** Use the real desktop with a duplicate-name TypeScript fixture. One keypress or click must reach the correct declaration despite a pending passive lookup, a delayed `starting → ready` and a second root starting. Switch splits during a self-target lookup and verify no jump or activation in the other root. Check recent-edit retries do not renew demand. Find and Show Usages must exclude the unrelated symbol. Test missing primary with installed fallback, both missing, install then retry, slow startup, cancellation, edits and stale partial results. No retries in the harness.
4. **Races.** Hold two actions past 15 minutes. Release both, advance 14:59, then cross the deadline and next tick. Verify one shutdown, isolation of a second active root and fresh unsaved text on reactivation. Race expiry with demand, crash recovery, manual Stop and restart. Revoke and regrant trust or detach a shared window during lock wait and startup. Check timer cleanup, external connection survival and child exit.
5. **Desktop comparison.** Run the same executable and fixture in all three modes. Record first edit, early search, cold and warm latency, launches, CPU and process-tree memory before demand, after a second root and after eviction with tabs open. Run affected Rust and frontend suites, regenerate bindings and run TypeScript language smoke. Exercise a second language before claiming broader coverage.
