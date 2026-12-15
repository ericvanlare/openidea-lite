# OpenIDEA Lite engineering design

**Status** Proposed for review · **Base** [OpenIDEA v0.1.60](https://github.com/l0ng-ai/openidea/tree/v0.1.60) · **First target** macOS desktop, local folders

## Decision

Opening a folder should let someone browse files, inspect changes and edit immediately. A folder containing many independent checkouts and linked worktrees should work with the same global preferences as a single clone. No project setup, repository exceptions or language lists. Keep upstream's editor, keymap, Vim, project tree, search UI, Git, terminal, history and external edit handling.

Keep a small patch series over release tags. Change where work starts and reuse the existing services. Avoid deleting subsystems, replacing the search engine or redesigning the UI. The first release prioritizes explicit search and review. Full semantic navigation, project-wide diagnostics and automatic run configurations are optional. Remote hosts, mobile and third-party plugins are outside the first release's behavioral guarantee.

## Why the current defaults fail

A large mixed workspace stalled near 98% on v0.1.60. Samples minutes apart showed an index worker inside Tree-sitter's Kotlin scanner and a busy CPU core. A 30-byte Kotlin test fixture with a dangling annotation and no final newline reproducibly stalled the pinned parser in isolation. This identifies a parser defect, although process samples alone cannot identify the current input. Independently, the IDE checked external libraries and raised dependency and build notifications before any file was open.

Power Save Mode reduces editor activity. It leaves the project index and diagnostic propagation in place. LightEdit omits the index but also drops the repository and project context that make the IDE useful. Silencing toasts alone would leave the expensive work running.

## Contract

The versioned starter configuration lives in `lite/settings.toml`. Install it once in Lite's private user configuration directory and preserve user edits on upgrade. The only live policy is the global `settings.toml` (on macOS, under `~/Library/Application Support/local.openidea.lite/`). Reopen the app after policy edits. Do not generate or require any project TOML. Continue to respect ordinary upstream preferences and project trust. Reject project-layer changes to `[lite]` even for trusted projects. A checkout cannot opt itself into background services.

| Global key in `[lite]` | Default | When enabled                                                                                |
| ---------------------- | ------- | ------------------------------------------------------------------------------------------- |
| `backgroundIndexing`   | false   | Use the normal persistent file and symbol index                                             |
| `languageServers`      | false   | Allow upstream language servers for opened documents subject to trust                       |
| `diagnostics`          | false   | Show diagnostics from enabled producers, including the Problems view and tree underlines    |
| `buildDiscovery`       | false   | Activate build models, run integrations and automatic build discovery                       |
| `dependencyDiscovery`  | false   | Enable automatic library and package discovery within active integrations                   |
| `notifications`        | false   | Allow normal background notification delivery, subject to ordinary notification preferences |

Each switch grants permission for its subsystem. A switch does not enable other switches. Features with multiple prerequisites require all of them. For instance a server can offer navigation with its diagnostic output hidden. A server or build explicitly enabled by the user can do its own internal dependency resolution. These controls apply to IDE-initiated work, not commands the user runs in the terminal. Keep explicit command outcomes, trust prompts, destructive-operation confirmations and unsaved-edit conflicts visible.

Use upstream preferences for Power Save Mode, hints, badge visibility, toolbar layout and interpreter widget visibility. Preserve Git status colors and branch labels. Keep the code paths for manual use where possible. If a complete feature registration must stay dormant to avoid its startup hooks, re-enable it with the relevant global switch and restart. Do not leave a visible control that silently fails.

## Implementation boundaries

1. **Configuration and packaging.** Give the bundle the name OpenIDEA Lite and identifier `local.openidea.lite`. Disable the stock release updater and keep the stock install and CLI intact. Use the existing settings loader, global-only restrictions and generated IPC types. Define the policy once on the Rust side and consume it from effective settings after boot. Use quiet defaults for a fresh profile and for missing fields. Changes should not require a second configuration file or a service. Preserve upstream behavior for ordinary library callers and non-desktop clients.
2. **Index and search.** Keep a normal project with documents, watcher, Git and local history. In quiet mode create an in-memory index with the existing roots, filters and matching logic. Before demand it is idle, with no store, hydration, recursive index walk or content extraction. The ordinary project tree can list a directory without the index. Git discovery, directory listing and watcher setup can still perform filesystem work.
3. **First explicit search.** Only the file and directory sources of Go to File and Search Everywhere may request the initial filename pass. Background callers of `findFiles` include interpreter widgets and framework detectors, so a generic lookup must never start it. Use a separate explicit IPC entry point or equivalently scoped signal. Wait off the UI thread for a shared first pass, then use upstream fuzzy matching and recent-file ranking. Find in Files keeps its existing on-demand disk search. No full-workspace symbol fallback when symbol indexing is off.
4. **Index lifetime.** Serialize dormant → building → ready per project with the existing worker queue. A second query joins the same pass. Ignore pre-demand file updates because the first walk reads current paths. Keep scope changes and recent-file selections. Queue concurrent watcher events during the pass and use normal incremental maintenance afterwards. Skip file reads before binary sniffing, hashing and symbol extraction on every scan and update. Preserve the real ignored flag. Superseded queries must not display stale results. Closing the project cancels the walk and wakes waiters. Do not block waiting for an unrelated queue to become idle. Never persist a filename-only result into the full index.
5. **Language and diagnostic work.** Gate server selection at the host, including warmup and trust changes. Suppress automatic diagnostic workers such as the Kotlin bridge and linters. Gate diagnostic delivery to both editor and Problems through their shared inspection path. Folder decorations derive from those errors. Keep syntax coloring and explicit Git diff/merge handling. Correct the Kotlin EOF loop independently of indexing, including opening a malformed file directly. Prefer a pinned, inspected upstream grammar fix over vendoring a generated parser.
6. **Project automation.** Gate expensive startup registrations before their subscriptions run. Include build tools, run configuration discovery, package-install suggestions and external libraries. Guard host-side automatic root detection, build model and encoding loads, including refresh after filesystem and trust events. Keep filesystem exclusion rules and Git root discovery working. Do not simulate restricted trust or make individual projects carry exceptions.
7. **Notifications.** Use the central notification path for unsolicited messages. Prevent background popups, sounds, OS delivery and unread counts. Preserve user-requested feedback. Inspect callers that report failures through this path and keep actionable errors reachable even when the triggering command omitted its initiation marker.

## Risks and acceptance tests

| Risk                           | Required evidence                                                                                                                                                                                                                                                                     |
| ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Policy varies by location      | Load a fresh user profile and a pre-existing one. Verify two unrelated roots and a conflicting project override. Check restart, opt-in and preservation of existing keys.                                                                                                             |
| Hidden indexing                | Open a mixed fixture containing nested Git repositories, a linked worktree, package and JVM manifests, and a malformed Kotlin file. Before search, assert no index store, reads, symbol extraction or index task even after a watcher event and background filename lookup.           |
| Broken search or stale results | Test overlapping file and directory requests, ignored paths, rename/create/delete during and after the first pass, closing mid-scan and a second independent project. Verify Find in Files without a prior filename pass. Compare filename results with upstream for a small fixture. |
| Silent tools or lost feedback  | Check that opening a source file leaves syntax coloring and editing functional without a server, diagnostics or tool startup. Exercise a background notification, a failed explicit command, a trust decision and a Git change. Verify opt-ins separately.                            |
| Parser regression              | Bound the malformed-input test outside the parser thread. Exercise the exact missing-final-newline case, its newline control and normal Kotlin symbols.                                                                                                                               |
| Release collision              | Build a signed local app bundle, check its identifier, CLI routing and update settings, and launch beside the stock app. Verify a real multi-repository folder, CPU at rest, log events, file navigation, external edits and Git status. Record measurements and limitations.         |

Use focused Rust and frontend tests, binding regeneration, type checks, formatting and a desktop build. Keep generated changes mechanical. Report untested paths and distinguish native measurements from harness results. No claim of zero disk activity or a fixed latency budget. First search trades a cold directory walk for a quiet launch.

## Maintenance and rollback

Keep the release base identifiable in Git. Separate packaging, policy, index and activation changes so each can be reviewed against the next stable tag. Reapply only patches still needed and drop the grammar pin when upstream contains the fix. Run the focused regression suite before replacing a working bundle. Build locally and keep upstream release automation disabled on the fork. No new telemetry or repository contents in logs or published evidence.

Rollback by quitting Lite and opening the stock app. No migration of user settings, index databases or credentials. Upstream can still write ordinary project-local state such as changelists. Avoid concurrent edits of the same file in two apps.
