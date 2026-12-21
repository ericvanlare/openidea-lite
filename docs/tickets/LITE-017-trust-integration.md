# LITE-017 · Integrate upstream command trust without loose-file grants

**Verifying** · [Design](../../lite/TRUST.md) · [Roadmap](../ROADMAP.md)

Opening a file on its own must keep it editable without trusting a folder or running project tools. Adopt the upstream command vocabulary once at the host boundary so future syncs do not have to strip declarations across dozens of commands.

## Acceptance

- Support both incoming trust classes. Preserve or tighten effective access on every existing route, including welcome, LightEdit, restricted projects, RPC and remote windows.
- Keep [LITE-016](LITE-016-remove-semantic-services.md) intact through trust changes. No loose-file grants, server startup or external formatting. Keep ordinary edits, project trust, filename and text search.
- Check the command snapshot against actual registrations and exercise the host headlessly. Compare conflicts with the same upstream revision before and after. Document remaining decisions, including clean merges.
- Preserve paired access, the updater, Maven restrictions and sync controls. No unrelated upstream history or workflow changes.

## Evidence and follow-up

The reviewed change keeps 1,250 commands. It adopts [upstream](https://github.com/l0ng-ai/openidea/commit/768e7849f4860286d77a561b515c8a323bfad562) labels on 63 existing language operations and three server controls. All 66 still require a trusted project. Command names, placement, binding flags and execution modes stay unchanged. The five shared labels that still differ from upstream are both Maven lookups, both tool commands and the plugin web page.

- **Headless checks.** The two patch inventory tests, 38 sync tests and 63 frontend tests passed. Hosted Rust regressions cover the compiled command list, actual RPC denials, local authorization in a simulated remote window, trust transitions and ordinary editing. The loose-file test observes server selection directly, including when no server is installed.
- **Rehearsal.** With upstream `78bc7ea6f`, Git conflicts fell from 38 paths to 36. Four disappeared in the macro, catalogue and snapshot exporter. The two new ones are the authorization decision and the later range command next to a changed declaration. Keep the project-only gate. Review the range operation separately.
- **Next sync.** Recheck the actual parents. Inspect cleanly merged file grants, tool labels, loose-file observer and prompt registration. Reject grants and server work even if a file has a saved decision. Check the command snapshot and bindings against actual registrations. Do not remove independent fixes or reinstate paired file access. A passing rehearsal alone cannot authorize a sync.

Retire the Lite-specific authorization and startup differences only when the upstream path enforces the same restrictions and the headless tests pass unchanged.
