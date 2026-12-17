# LITE-006 · Start language servers on demand and stop them after inactivity

**Engineering design · Proposed** · [Roadmap](../ROADMAP.md) · [Performance](../../lite/PERFORMANCE.md)

## Decision

Keep Lite's default **Off**. Add a global **On demand** mode alongside **Automatic**. Open a folder, restore tabs, type, search filenames and browse Git without launching a language server. Ask for a definition and Lite starts the server for that document. After 15 minutes without another explicit request, Lite can release the process even with tabs open.

This design targets local desktop projects. Seven things stay independent of this choice, including Power Save, the filename scan, symbol indexing, diagnostics, build discovery, dependency discovery and notifications. The guarantee concerns processes the language server manager starts. A separately enabled build tool, plugin or diagnostic process can still do work.

### Why spend the diff

In one instrumented macOS run per configuration on `65cf64f37`, we opened eight TypeScript files in one package inside 144 generated Git repositories (1,001,952 tracked paths). The same function name appeared in every repository and on an unrelated function.

| Existing configuration         | First edit | Find Usages | Files matched |
| ------------------------------ | ---------: | ----------: | ------------: |
| Lite defaults                  |     1.17 s |      33.6 s |           576 |
| Automatic, other Lite defaults |     1.11 s |       31 ms |             3 |

The fallback reported text occurrences across the workspace. A warm vtsls 0.3.0 found the relevant references inside one package. Its Node processes used about 551 MiB. Opening a TypeScript file under a second tsconfig started a second server and the combined Node footprint reached 1,042 MiB. The existing modes establish the trade-off. They tell us little about cold request latency or how much memory a stopped server will return. We need to measure both.

## User contract

Keep the existing boolean and add one default-false modifier to [LiteSettings](../../crates/ide-core/src/settings.rs). The global `[lite]` section already [freezes at desktop startup](../../crates/ide-workspace/src/settings.rs). Restart after changing it. No project overrides, repository lists or profile migration.

| `languageServers` | `languageServersOnDemand` | Result                                                    |
| ----------------- | ------------------------- | --------------------------------------------------------- |
| false or omitted  | either                    | Off. No execution, even with diagnostics on.              |
| true              | false or omitted          | Automatic. Preserve existing startup and lifetime.        |
| true              | true                      | On demand. Register the same editor actions as Automatic. |

Older binaries can interpret both true as Automatic. Set `languageServers = false` before downgrading for a quiet rollback. Keep the Settings UI out of the first patch. A future three-way control can write these two keys together.

The first version covers the five everyday operations below on ordinary source files. An action that resolves locally without asking a server need not wake one. The unit of reuse is an existing server instance in a project, identified by `ServerId`. A file may have several attached providers. Reuse upstream routing, including its root selection, instead of deriving a process from the Git root.

| User intent                                     | Where to mark it                                                                                                                      | Host operations                    |
| ----------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------- |
| Go to Declaration, including a deliberate click | [Navigation gesture](../../src/editor/lsp/navigation.ts) through [requestNavigation](../../src/editor/lsp/configurationNavigation.ts) | `lsp_goto`                         |
| Find Usages, Show Usages and explicit rerun     | [Usages search](../../src/features/code-insight/usages.ts)                                                                            | `lsp_references`                   |
| Rename, including accepting the new name        | [Rename](../../src/editor/lsp/rename.ts)                                                                                              | `lsp_prepare_rename`, `lsp_rename` |
| Basic Completion                                | [Explicit completion](../../src/editor/lsp/completion.ts)                                                                             | `lsp_completion`                   |
| Parameter Info                                  | [Explicit signature help](../../src/editor/lsp/signature.ts)                                                                          | `lsp_signature_help`               |

Hover, modifier-key previews, semantic colors, outlines, diagnostics, code lenses, auto-popup, typing and tab changes cannot start a cold server or extend its deadline. They may use a warm one. Power Save still controls popups. A cold server cannot provide automatic diagnostics. Use Automatic for continuous analysis. Other actions retain their existing fallbacks when cold. Notebook cells, injected languages, virtual files, diff revisions and multi-server language bridges need separate proof before we promise cold activation there. Never silently fall back to Automatic.

## Implementation boundaries

### Carry intent with the operation

Use a trailing optional `userInitiated` argument on the six existing [trusted host commands](../../crates/ide-host/src/ops/lsp.rs). Absent means passive. Regenerate bindings and update typed callers, including passive calls. Keep direct callers compatible on the wire. Count all handwritten plumbing against the budget.

Mark only explicit paths in the table. A [Python semantic pass](../../src/editor/lsp/semantic/python/members.ts) also asks for definitions. Neither the method name nor the global [foreground counter](../../src/editor/lsp/foreground.ts) identifies the caller. An explicit gesture must bypass a cached passive miss or pending passive lookup. Preserve automatic mode caching. Test two concurrent callers with different intent.

At the host boundary acquire a scoped Rust guard for the resolved document's attached servers before waiting for readiness or choosing the cold fallback. Use upstream document resolution and cancellation. Hold it until the command returns or its future is dropped. Both rename phases acquire independently. A user can leave the dialog open past the deadline. Revalidate the document version before applying an edit. No frontend release message or persistent list of paths.

### Own the policy in one place

Add an optional `on_demand.rs` module to [ide-lsp](../../crates/ide-lsp/src/lib.rs). Install the policy on the project manager in [project setup](../../crates/ide-host/src/project.rs) before any attach, preparation or trust transition. Leave it absent on other clients and in existing modes. Keep [execution permission](../../crates/ide-host/src/trust.rs) separate. Granting trust must never itself count as a user request.

1. Keep recording documents and unsaved text through the usual attach/change paths. Gate the manager's common `ensure_started` path before startup preparation and at the final `begin_start` claim. The cold state denies implicit starts, including reconfiguration, watcher and crash-retry paths. Audit language-specific preparation that runs outside this gate.
2. For an authorized operation take the manager's existing reconfiguration lock, recheck trust, shutdown and live document identity, resolve the current attached IDs and record demand. Ask the existing manager to start those servers. Release the lock before awaiting any response. Concurrent requests share [the existing start generation](../../crates/ide-lsp/src/server.rs). Normal readiness waits, missing-tool behavior, cancellation, errors and syntax fallbacks still apply. Opening a second package or another project must not inherit demand.
3. The manager already replays attached documents when a generation becomes ready. Reuse it so a restart sees current unsaved text. The original command should complete on the first gesture for a healthy server within the upstream timeout. Preserve pending feedback, superseded-request handling and the existing timeout. A missing server must leave the editor usable. Never auto-install.
4. Explicit Restart from the server UI authorizes only its selected ID. A bulk restart after tool installation must not wake cold servers. Manual Stop clears permission. On trust loss and shutdown invalidate demand and pending work before reusing upstream teardown. Remove entries on server removal. Guard releases for retired entries must never renew a successor.

### Idle eviction

One small table per manager stores active explicit command count and a monotonic deadline per authorized ID. Absence means cold. Use an entry identity so a late release cannot modify a replacement. Entering increments the count. Releasing the last guard sets the deadline to now plus 15 minutes, including errors and cancellation. Passive traffic never writes this timestamp. Startup failures retain upstream retry limits. A stopped or removed instance cannot be relaunched by stale work.

Use one weakly owned timer per manager while entries exist. Check due IDs at most every 30 seconds. With the reconfiguration lock held, recheck entry identity, deadline, active count and server generation. Skip starts and user work still in progress. Remove authorization before calling the existing internal `stop_instance(server, true)`. Calling public `stop` under its own lock would deadlock. Never hold the policy table or document mutex across an await. No polling of processes or periodic project walks.

An action that wins the lock first prevents eviction. An action arriving during shutdown waits for that instance to retire, then starts once. Passive work can be cancelled by eviction. Server progress alone cannot keep a process alive forever. Use upstream graceful shutdown, escalation and external-connection rules. No process killing by name. Losing trust or closing the project takes precedence over waiting requests.

## Integration and review gates

Target **400 added or changed handwritten production lines** relative to the implementation base. Count new code and replacement lines once via additions in `git diff --numstat`. Report deletions, tests, documentation and generated bindings separately. Count settings, host glue and passive call-site changes. Keep the upstream lifecycle implementation intact.

| Area                                             | Planning allowance |
| ------------------------------------------------ | -----------------: |
| Global setting and project wiring                |                 30 |
| Intent propagation, trusted commands and callers |                130 |
| Launch policy, guards and timer                  |                170 |
| Lifecycle hooks and failure handling             |                 70 |

First trace one cold definition request and audit all launch paths. Re-estimate after that slice. If the safe design exceeds the soft budget, pause and compare narrowing the initial actions with accepting a larger diff. Never save lines by dropping trust, concurrency or cancellation checks. No alternate LSP client, persistent daemon or language-specific fork.

## Evidence required before shipping

- **Settings and trust.** Test an unchanged old profile, fresh defaults, all combinations above, attempted project overrides, restricted opening, grant, revoke, project switch and non-Lite clients. Off and Automatic must retain existing behavior.
- **No surprise launches.** Use a recording fake server and a fake clock. Exercise tab restore, edits, Git, search, hover, automatic completion with Power Save off, outline, diagnostics, configuration refresh and tool installation. Expect zero cold starts and no extension of an existing deadline.
- **First gesture.** In a trusted TypeScript fixture with a duplicate name, start each action cold via the actual editor. Check the correct target, five relevant rename edits across three files, accurate usages, both completion members and the active argument. Test a missing command, slow startup, cancellation, project change and edit during startup. No stale navigation or edits.
- **Races.** Overlap two actions, stop during startup, race expiry against a new action and against crash backoff. Hold a request past 15 minutes, release it, advance 14:59 then cross the deadline and next tick. Assert one shutdown, no immediate restart, and no eviction in an independently active root. Verify the next action sees an unsaved edit made while cold. Confirm timer cleanup and descendant exit.
- **Desktop comparison.** Run the same fixture and executable in all three modes. Record first edit, early filename search, cold and warm action latency, server launches, CPU and process-tree footprint before demand, after a second root and after eviction with tabs open. Run the affected Rust and frontend tests, regenerate bindings and record TypeScript language smoke results here. Include a second language with different startup behavior before considering broader support.

Only the design is under review. Implementation and runtime verification remain pending.
