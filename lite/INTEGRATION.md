# Sustainable upstream integration

Engineering design for [LITE-015](../docs/tickets/LITE-015-sustainable-integration.md)

## Decision

Keep one Git history and the existing [global profile](settings.toml). Prefer an upstream setting, then an activation or command boundary, then a narrowly scoped implementation change with a regression test. Keep extensions and packaging in files Lite owns. Avoid a second feature registry, generated patch stack or per-project policy.

At Lite `db3f62ca9` and upstream `585454d8f`, 119 of the 455 paths differing from the common base `377662887` also changed upstream. Git reported 39 conflicted paths. None were in the 46 changed viewer files. Fourteen overlapped paths touched by upstream's earlier loose-file plugin change. Overlap identifies where to investigate. It cannot establish which behavior should win.

## Ownership

| Decision         | Where it belongs                                                                                                | What must still work                                                                                                                         |
| ---------------- | --------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Defaults         | [Desktop settings](../crates/ide-workspace/src/settings.rs) and [feature registration](../src/features/lite.ts) | Preserve existing profiles, explicit choices and ordinary upstream clients. A project cannot enable a global service.                        |
| Automatic work   | Registration of the specific background task                                                                    | Warm filenames without scanning source. Leave manual commands available. Suppress unsolicited attention while keeping confirmations.         |
| Resource limits  | The existing queue or worker scheduler                                                                          | Keep Git results fresh across cancellation and repository switches. Retain the two-read Power Save limit across panels.                      |
| Access           | Host and command authorization                                                                                  | A setting can disable work. Only the existing trust checks can allow it.                                                                     |
| Product features | Viewer contributions, branding and the Lite update path                                                         | Preserve editing, Markdown reveal, channel isolation and deliberate updates. Prefer a small shared extension point over editing each caller. |

## First change · HTTP endpoints

The endpoint panel has two entry points. Explicit refresh calls providers for the current project. The optional preloader subscribes to project and index changes and queues a scan on idle. A filename index can satisfy its readiness check even when background source scans are off.

Keep manual refresh and project resets active. At the [preloader’s index subscription](../src/features/http-client/endpointsWindow/store.ts), follow the [Git registration pattern](../src/platform/gitEnabled.ts). The existing project observer owns the lifetime. A local reconciliation function attaches one index listener and allows the normal startup probe unless effective background indexing is explicitly false. When disabled it detaches the listener and skips the probe. Preserve the upstream path when Lite settings are absent. No live preference editor, second subscription to settings or shared framework is needed.

Keep the warm flag in the existing closure across policy changes. Only a root or trust change resets it, including changes while disabled. On a policy change cancel timers, invalidate a queued idle callback and late status replies before reconciling. Re-enabling may resume work canceled before dispatch. Once a provider scan starts, never automatically repeat it for the same continuously trusted project, even if the scan fails. Disposal removes all listeners. Leave the upstream scheduler body, provider execution and manual refresh intact.

Retain trust and desktop-only checks. The incoming mobile change at `795bd2b75` removes remote and web guards in the scheduler. A clean text merge can still lose them. Test both window types in the hosted suite and require equivalent protection at scheduling and dispatch in the sync review.

## Patch retirement

Keep a small [TOML inventory](patches.toml) of recurring differences. Group related files by behavior, with representative paths, a test and a condition for removal or a reason to retain the difference. Begin with activation, indexing, Git, notifications, Markdown, permissions and distribution. Add a record when making a new exception. This is maintenance data, separate from application settings.

Run a read-only report from a trusted checkout on two full commit IDs already available locally. Compare both with their unique merge base. Flag tracked paths changed upstream, including changes that merged cleanly. Distinguish paths already identical at both tips. Use local Git with lazy fetch, external diff, text conversion and rename detection disabled. Read NUL-delimited names, match literal paths in memory and count a rename away as a deletion. A match only prompts a review. No path match means no evidence about behavior elsewhere. Reject missing or ambiguous inputs. Never execute incoming code, fetch, modify branches, grant access or remove patches. Keep the report independent of the trusted sync verifier and scheduled jobs. Test a missing required object without contacting a remote and a rename away from a tracked path. Validate the report on local fixtures before proposing automated delivery.

Run from the root of a trusted checkout with Python 3.11+ and Git supporting `--no-lazy-fetch`. Supply both full commit IDs from the same comparison. The [report](patches.py) reads the inventory next to the script. Each match describes a path at the two tips, before resolution. An identical path can still have different callers.

```sh
python3 -B lite/patches.py "$LITE_SHA" "$UPSTREAM_SHA"
python3 -B -m unittest discover -s lite -p test_sync.py -k advisory
```

## Next decisions

1. For loose files, investigate keeping upstream command definitions while retaining Lite's stricter effective permissions. The four-file merge experiment only measured conflicts. Before any runtime change compare actual allowed calls for every affected command and client, check nested restrictions, revocation and symlinks, and require a separate reviewed decision for any expansion. Keep paired transfers and installer behavior unchanged.
2. Revisit Git, indexing and attention on their next upstream edits. Use a shared policy helper only where lifetime and cancellation semantics match. Preserve explicit opt-in, replacement loads, open-file reconciliation and deliberate actions. Leave [language server experiments](../docs/tickets/LITE-006-on-demand-language-servers.md) parked.
3. After a successful manual comparison, consider the report for private preview. Keep [LITE-008](../docs/tickets/LITE-008-upstream-sync.md) independent review, hosted checks and repair budgets unchanged. Record accepted and retired differences in [LITE-010](../docs/tickets/LITE-010-upstream-contributions.md) and the private log.

## Verification and rollback

Run the existing headless endpoint, feature registration and TODO suites. Cover quiet startup, manual refresh, re-enabling before and after dispatch, repeated settings, project and trust changes while disabled, disposal and stale callbacks, including an in-flight status reply. Check the original and proposed trees against the same upstream commit with `git merge-tree`. Inspect the resulting checks on platform and trust. Only hosted CI may execute an incoming sync candidate. Revert the registration change to restore the inline check if any behavioral test fails. No migration or configuration rollback is needed.
