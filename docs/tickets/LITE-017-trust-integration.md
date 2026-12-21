# LITE-017 · Integrate upstream command trust without loose-file grants

**In review** · [Design](../../lite/TRUST.md) · [Roadmap](../ROADMAP.md)

Opening a file on its own must keep it editable without trusting a folder or running project tools. Adopt the upstream command vocabulary once at the host boundary so future syncs do not have to strip declarations across dozens of commands.

## Acceptance

- Support both incoming trust classes. Preserve or tighten effective access on every existing route, including welcome, LightEdit, restricted projects, RPC and remote windows.
- Keep [LITE-016](LITE-016-remove-semantic-services.md) intact through trust changes. No loose-file grants, server startup or external formatting. Keep ordinary edits, project trust, filename and text search.
- Check the command snapshot against actual registrations and exercise the host headlessly. Compare conflicts with the same upstream revision before and after. Document remaining decisions, including clean merges.
- Preserve paired access, the updater, Maven restrictions and sync controls. No unrelated upstream history or workflow changes.
