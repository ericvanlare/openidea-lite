---
name: verify
description: Verify OpenIDEA changes headlessly and ask the user to test native behaviour only when necessary.
---

# Verify OpenIDEA

Run relevant checks headlessly. Use `pnpm vitest run <path>` or targeted Cargo tests for
logic and `pnpm e2e <spec>` for browser interactions and screenshots. Use an unused
`OPENIDEA_E2E_PORT` to avoid reusing another worktree's server. Report browser results
separately from native behaviour such as window focus or Quit.

## Manual native checks

Never launch, focus or drive a desktop app for verification, even for PR screenshots.
Use a remote machine only if the user explicitly requests that host for this task.

If a relevant native interaction remains unverified after headless checks, ask the user
to test just that interaction. Identify the build, give short steps and describe the
expected result. Keep the check marked unverified until the user confirms the outcome.

## Evidence

- For browser-visible changes, use headless Playwright to capture `before.png` (on the PR base) and
  `after.png` at the same state and window size, into your task's scratch subdirectory. Multi-step
  flows: a numbered series (`after-1.png`, `after-2.png`, ...). When colours, borders or icons
  change, take each in Islands Light and Islands Dark. The `pr` skill lists what evidence each
  kind of change needs.
- Report the absolute paths; they go into the PR's **How it was verified** section and the triage
  acceptance entry. Never commit screenshots to the feature branch.

## Fixture

`fixtures/` has sample projects (go-app, rust-app, ts-app, kotlin-gradle, polyglot). Copy one into
your scratch directory before editing it, and don't commit the IDE state it creates (`.openidea/`).

## Flows worth driving

⌘⇧O Goto File · ⌘⇧F Find in Files (preview scroll + highlight) · ⌘⇧A Find Action · editor edit/undo/autosave ·
Terminal (Unicode, venv) · Commit view at the default narrow width · Problems · Run → Stop · Project view
New / Delete (nested `a/b.txt` names) · ⌘, Settings search (+ Keymap filter) · Git Log on a repo without commits.
