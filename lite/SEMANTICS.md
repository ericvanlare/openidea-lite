# Retiring semantic code intelligence

Engineering design for [LITE-016](../docs/tickets/LITE-016-remove-semantic-services.md) · [Integration principles](INTEGRATION.md)

## Product decision

Opening a local project in Lite always warms filenames in memory. The project index must never extract symbols, read source contents for indexing or create a persistent database. Reading an open document for syntax coloring, searching text on request and refreshing Git are intentional. Keep the editor, file operations, local syntax features, Markdown, Git, terminal, SSH and explicit tools. Retire project symbol search, server-backed completion, declaration lookup, semantic rename, usage analysis and automatic code diagnostics.

The guarantee covers built-in Lite desktop services. Remote hosts, external tools and independently installed plugins have their own execution policies. Preserve the existing trust boundaries and upstream clients without a Lite profile. Keep build and dependency discovery independent. A project may never opt into a global service.

## Change at existing boundaries

1. **Settings.** Remove the three keys from the seeded [profile](settings.toml). Ignore legacy `backgroundIndexing`, `languageServers` and `diagnostics` in the Lite table before settings become effective, including during profile repair, and reject attempts to save them individually or via a parent update. Retain the three false fields as read-only compatibility signals for existing consumers. Preserve the rest of the profile and avoid a migration or a generated IPC change. Use the existing frozen desktop policy across projects, reload and trust transitions.
2. **Host.** Reuse [filename mode and the execution gates](../crates/ide-host/src/project.rs). Verify the legacy case on a trusted project, document open, grant after revocation and subsequent opens. Inspect alternate project entry points. Preserve the protections around nested trust and project SDK selection.
3. **Workbench.** Omit semantic features at [registration](../src/features/lite.ts), even for stale positive preferences. Remove the Lite Automatic control, the server manager in both settings surfaces and semantic-only settings pages. Filter Classes and Symbols at Search Everywhere's tab and request boundaries, including the All tab and direct actions. Keep Files, Text, Actions, recent results and other nonsemantic providers. Keep ordinary file rename distinct from symbol rename.
4. **Build.** The host directly depends on `ide-index` for file matching and on `ide-lsp` through shared host APIs. Inspect Cargo edges and optional assets first. Exclude isolated server provisioning and tests specific to the retired mode. Keep the upstream sources and shared dependencies where removing them requires alternative command implementations, broad conditional compilation or loss of local syntax features. Do not claim a smaller app or faster compile without comparable builds.
5. **Nightly.** Replace the [paired benchmark](benchmark.py) with a single Lite workload using the same generated 2,000-file repository. Drop the server installation, SDK override and declaration measurement. Preserve first edit, filename hit, Git, startup CPU and idle memory. Assert zero servers and symbols. Version the results so old paired reports cannot serve as baselines. Leave Git Log measurements, publication, schedules and sync verification alone.

## Registration beyond the main editor

Treat a native Lite window as service-free from boot, even before settings load or if that fetch fails. Use the existing native and web distinction alongside the explicit Lite policy. Keep remote and web host authority separate. Never infer that a missing setting in a native window allows semantic work.

- Check the common diff activation used by diff, comparison and deployment windows. Keep plain rendering, revision viewing and notebook editing. Skip server color queries while preserving literal color previews. Ignore Rust analyzer’s saved request for edit-triggered saves.
- Keep Git checks for conflicts, TODOs, tests and ordinary operations. Do not run merge snapshot diagnostics or saved semantic commit checks. Keep plain file rename, move and confirmed delete. Suppress automatic usage searches, including remembered choices. Keep explicit text searches available.
- Omit language-server update controls while retaining IDE update routing. Check both standalone and embedded Settings. Filter built-in desktop MCP tools at the common source for discovery and dispatch, including Code Insight, symbol search, problem reports and semantic editing. Keep text, regex and file tools, plugin dispatch, existing trust checks and non-desktop hosts.
- Verify these entry points with focused tests, including startup failure, saved choices and common registration paths. The scope is built-in functionality. Shared host APIs may remain compiled. Avoid a general command interceptor or broad disabling of Git, plugins or editor language support.

## Evidence and rollout

Review this decision before implementation. Start from the current fork in an isolated worktree. Test profile compatibility, attempted writes, trust transitions, actual filename and literal/regex hits, action and tab availability, notifications and syntax features. Exercise the benchmark parser with both old and new reports. Run the Lite headless gates and capture browser evidence without focusing a desktop. Keep all four required Linux regression names. Rehearse the incoming merge using Git objects only. Recheck Mini Prime's cutoff before landing. No early sync or execution of incoming code.

Roll back as one fork change if a supported path regresses. Old preference values remain on disk and could take effect in a downgraded build. A future upstream sync must preserve the retired behavior even if it brings new server launch paths. Record verification and any remaining compiled dependencies in the ticket.
