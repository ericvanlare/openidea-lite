# LITE-009 · Isolate desktop testing

**Status** Planned · [Roadmap](../ROADMAP.md) · [Updater tests](LITE-005-updates.md) · [Benchmarks](LITE-007-benchmarks.md)

Keep the developer's keyboard focus, windows, installed app and projects untouched during verification.

## Acceptance

- Run host, browser, packaging and signature checks headlessly by default. Check that the default path never launches a desktop app.
- Reserve focus, Dock, system quit, windowless quit, unsaved work, two-window veto and relaunch tests for an explicitly selected dedicated macOS session. Refuse to fall back to the active personal desktop.
- Isolate app identity, data, feeds, keys and fixtures. Tear down only owned resources after success, failure or timeout. Verify that no duplicate app or helper survives.
- Exercise interrupted installs and recovery. Keep sensitive traces local. Publish only sanitized results and distinguish simulated checks from native desktop evidence.
