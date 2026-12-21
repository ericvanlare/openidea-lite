# LITE-016 · Retire semantic code intelligence

**Verifying** · [Engineering design](../../lite/SEMANTICS.md) · [Roadmap](../ROADMAP.md)

Lite is an editor for finding, reading, editing and reviewing files. A saved preference must never turn a folder open into a project-wide source scan. This decision closes [LITE-006](LITE-006-on-demand-language-servers.md).

## Acceptance

- Keep fast in-memory filename search, literal and regular expression text search, local syntax highlighting, folding, bracket matching, Git and editing.
- Remove Lite’s opt-ins for background symbol indexing, language servers and automatic diagnostics. Old profiles must stay quiet through startup, settings changes, project changes and trust grants. Preserve unrelated preferences without rewriting profiles.
- Retire the corresponding actions and settings in Lite. Keep stock clients and permission checks intact.
- Verify the behavior headlessly, including the negative case. Remove obsolete positive service trials from Lite CI, retain safety coverage and benchmark the supported workload. Report what the shipped build still includes.

## Verification

Headless checks covered saved preferences, native startup before settings arrive, Git commit checks, diff and merge windows, file operations and Search Everywhere. The focused run passed 935 tests with 10 skipped, and 30 browser tests passed. The benchmark and patch inventory suites passed all 13 tests. Rehearsing upstream `78bc7ea6f` against `68c98be99` with and without this change produced the same 38 conflicting paths.

Lite’s benchmark no longer installs a server or runs the Automatic trial. The host still links the shared index, language server, SDK and tool crates. Removing them requires splitting the upstream host APIs and filename support. There is no binary size claim.

Check the first scheduled [protocol 2 report](../../lite/BENCHMARKS.md) for a working filename hit, zero symbols and zero servers. Keep the prior measurements as history.
