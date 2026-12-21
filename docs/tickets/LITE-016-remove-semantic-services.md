# LITE-016 · Retire semantic code intelligence

**In progress** · [Engineering design](../../lite/SEMANTICS.md) · [Roadmap](../ROADMAP.md)

Lite is an editor for finding, reading, editing and reviewing files. A saved preference must never turn a folder open into a project-wide source scan. This decision closes [LITE-006](LITE-006-on-demand-language-servers.md).

## Acceptance

- Keep fast in-memory filename search, literal and regular expression text search, local syntax highlighting, folding, bracket matching, Git and editing.
- Remove Lite’s opt-ins for background symbol indexing, language servers and automatic diagnostics. Old profiles must stay quiet through startup, settings changes, project changes and trust grants. Preserve unrelated preferences without rewriting profiles.
- Retire the corresponding actions and settings in Lite. Keep stock clients and permission checks intact.
- Verify the behavior headlessly, including the negative case. Remove obsolete positive service trials from Lite CI, retain safety coverage and benchmark the supported workload. Report what the shipped build still includes.
