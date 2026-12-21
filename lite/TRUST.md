# Integrating file trust with Lite

Engineering design for [LITE-017](../docs/tickets/LITE-017-trust-integration.md) · [Integration principles](INTEGRATION.md) · [Semantic services](SEMANTICS.md)

## Decision

A file opened on its own stays in a restricted editor, even inside a trusted project. Only opening a project and satisfying its existing trust checks can allow project commands. File trust cannot authorize an operation, persist a grant, start a server or select a formatter. Keep local syntax, normal file edits, saves, history and explicit search. Keep the same restrictions in all clients built from this fork.

[Upstream’s change](https://github.com/l0ng-ai/openidea/commit/768e7849f4860286d77a561b515c8a323bfad562) splits the command vocabulary and adds file grants. In a rehearsal of Lite `f744b4fbc` with upstream `78bc7ea6f`, 16 of 38 conflicting paths overlap that commit. Several other paths merge cleanly but introduce grants or server work. Reversing the commit wholesale also collides with later changes to generated bindings and range highlighting.

## Scope of this integration

Port the declaration and dispatch changes on a maintainer branch, using the matching upstream hunks. Do not merge the incoming branch, move the upstream base or claim the whole feature as integrated. Preserve upstream names in the macro, catalogue and generated command snapshot. Keep one effective access rule in the host. No change to sync authority or automatic review limits.

| Declaration                                  | No project | Loose file | Restricted project | Trusted project |
| -------------------------------------------- | ---------- | ---------- | ------------------ | --------------- |
| `always`                                     | Allow      | Allow      | Allow              | Allow           |
| `outside_restricted`                         | Allow      | Deny       | Deny               | Allow           |
| `trusted`, `trusted_file`, `outside_project` | Deny       | Deny       | Deny               | Allow           |

These are ceilings. Command-specific checks still apply. For commands run locally in a remote window, the connection still requires its own trust decision for every class except `always`. Forwarded project commands use the remote host’s RPC check.

1. **Declarations.** The upstream change reclassifies 63 existing language commands as `trusted_file` and three server controls as `outside_project`. Use the incoming declarations for commands already present. Keep the existing `outside_restricted` definitions for tool list, tool installation and plugin web pages. Applying that weaker rule to all six would grant server controls in a window without a project. Keep both Maven lookups trusted and both Lite-only actions. The later range command and other new commands stay with the incoming sync.
2. **Enforcement.** Keep [host authorization](../crates/ide-host/src/trust.rs) authoritative. Adopt the upstream call shape at Tauri and both RPC dispatch points. Document arguments, path aliases and saved decisions never grant trust. Use the existing project check for both new classes. Do not add a second allowlist, rewrite labels in the verifier, or bypass the remote connection check. Test actual registration and dispatch.
3. **Loose files.** Retain the unindexed session, empty server selection, absence of a server observer, and exclusion from project trust refresh. Disable execution at creation and protect the formatter entry point against direct calls. Keep external tools and servers off even after revoke and grant. No trust-store schema change, file grant commands, prompt, new IPC payload or change to paired access. Do not import the broader language-server refactor.
4. **Evidence.** Reuse upstream snapshot rows for changed declarations and verify against the compiled catalogue. Reject changes in command names, placement, binding flags and execution mode. No TypeScript binding regeneration is needed for metadata alone. Keep tests in the existing hosted `lite_` targets. Include the negative case of a future sync restoring grant commands.

## Verification and handoff

Before implementation, review the design independently. Exercise actual nonsemantic operations and denials headlessly. Test an already trusted parent, nested restriction, symlink, saved file choice, two roots in one loose session, missing and misleading document arguments, revoke and regrant. Check text editing and saving, server selection, external formatting, welcome, project and remote authorization. Verify filename and literal/regex search in projects. Use synthetic files only. Do not run unreviewed incoming code.

Compare Git-only merges against the same upstream object. Record any new conflicts and inspect cleanly merged grants, the loose-file observer, configuration, trust refresh, tool registrations and UI. A clean text merge cannot establish access parity. The upcoming sync must keep the untrusted loose-file path and deny any new grant surface. Require separate review for changes to authorization, dispatch, generated bindings and access. Keep the sync verifier, schedule, publisher and other worktrees untouched. Hold the branch privately if the review or hosted checks cannot finish before the sync window.

Revert this PR as a unit if any permission widens or ordinary editing regresses. Retire these differences only when upstream supports an equally restrictive mode across all routes and the same tests pass.
