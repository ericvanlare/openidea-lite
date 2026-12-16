# LITE-003 · Reveal Markdown syntax at the cursor

[Lite roadmap](../ROADMAP.md)

[Implemented in 889a1fbec](https://github.com/ericvanlare/openidea-lite/commit/889a1fbec18c5e858c34a6585a45f8e0923ef3a3) on the Live Preview branch. The global `markdownSyntaxReveal` preference defaults to true and works independently of the formatting toolbar.

[Decorations](../../src/features/viewers/markdown/richEditor/revealSyntax.ts) show Markdown on the focused source line and across selected lines. Formatting stays visible, tables retain their cells and task checkboxes still work. The markers are visual hints. Live Preview may use equivalent syntax where the document model has lost the original spelling. Use Editor Only for direct delimiter edits.

[Clipboard and source handling](../../src/features/viewers/markdown/richEditor/liveSource.ts) preserves unchanged blocks and uses the current backing source for Select All. Copy and Cut export Markdown as plain text and as `text/markdown`. Partial selections balance their formatting. Reopening a copied fragment in Live Preview uses the Markdown clipboard type when available.

## Verification

Build `889a1fbec` passed 449 focused frontend tests, 60 Markdown browser tests and both Lite Rust integration tests. In the installed macOS app, extending a selection from a paragraph into a heading revealed both lines. Collapsing it hid the heading markers again. The sample file stayed unchanged.

- [Source and selection tests](../../src/features/viewers/markdown/richEditor/liveSource.test.ts) cover partial marks, lists, tables, code fences, edits and undo.
- [Editor tests](../../src/features/viewers/markdown/richEditor/MarkdownRichEditor.test.tsx) cover cut, paste, read-only files and the global switches.
- [WebKit and Chromium checks](../../e2e/markdownPreviewSelection.spec.ts) cover reverse selections across both kinds of line break, clipboard contents and unchanged source.
