# LITE-003 · Reveal Markdown syntax at the cursor

[Lite roadmap](../ROADMAP.md)

[Implemented in 889a1fbec](https://github.com/ericvanlare/openidea-lite/commit/889a1fbec18c5e858c34a6585a45f8e0923ef3a3) on the Live Preview branch. The global `markdownSyntaxReveal` preference defaults to true and works independently of the formatting toolbar.

[Decorations](../../src/features/viewers/markdown/richEditor/revealSyntax.ts) show Markdown on the focused source line and across selected lines. Formatting stays visible, tables retain their cells and task checkboxes still work. [Editable prose](../../src/features/viewers/markdown/richEditor/editableMarkdown.ts) holds inline delimiters, heading markers, prose blockquote prefixes and list prefixes as real characters. The Markdown parser already bundled with the editor identifies the ranges to style or hide. Setext headings reveal the underline with the title. Entering from below lands on the underline. Quotes containing lists and tables keep their controls. [Quote source editing](../../src/features/viewers/markdown/richEditor/richQuoteEditor.ts) temporarily replaces the rendered quote with a text field on border click or Left at a row’s first position. Typing updates the backing editor immediately. Leaving the field reparses just the quote and groups the edit into one undo step.

[List editing](../../src/features/viewers/markdown/richEditor/editableLists.ts) keeps each list marker in the first paragraph. Enter continues the previous bullet or adds one to the preceding number. It preserves the delimiter and leaves existing items alone. Task markers sync with the existing TipTap checkbox in the same undo step. The serializer skips the generated prefix even when the user is partway through deleting a marker. In a checklist Enter creates an unchecked item and Enter again on an empty item exits the list.

[Fence editing](../../src/features/viewers/markdown/richEditor/editableFences.ts) keeps both fences and the language in the code block. Decorations hide the delimiters outside the selection. The renderer extracts the body for Mermaid and math previews. An incomplete fence remains visible and is saved as typed. The editor creates a matching closing line when Enter follows a new standalone opener.

Option-arrow movement on macOS uses the source text of each paragraph so a word stop stays consistent as markup appears. The platform word segmenter handles punctuation and Unicode. Vertical moves keep the preferred horizontal position when crossing an indented task, including when that position falls over the checkbox.

[Keyboard navigation](../../src/features/viewers/markdown/richEditor/cursorMotion.ts) preserves the intended screen column after the destination line reveals its syntax. To reproduce the original issues, arrow down from plain text to a line starting with a bold word, then move to the beginning of the line and type before the first asterisk. Previously the caret shifted horizontally and the inserted text was bold. Check both directions and try a link that wraps across several rows.

[Clipboard and source handling](../../src/features/viewers/markdown/richEditor/liveSource.ts) preserves unchanged blocks and uses the current backing source for Select All. Copy and Cut export Markdown as plain text and as `text/markdown`. Partial selections balance their formatting. Reopening a copied fragment in Live Preview uses the Markdown clipboard type when available.

## Verification

Build `889a1fbec` passed 449 focused frontend tests, 60 Markdown browser tests and both Lite Rust integration tests. In the installed macOS app, extending a selection from a paragraph into a heading revealed both lines. Collapsing it hid the heading markers again. The sample file stayed unchanged.

- [Source and selection tests](../../src/features/viewers/markdown/richEditor/liveSource.test.ts) cover partial marks, lists, tables, code fences, edits and undo.
- [Editor tests](../../src/features/viewers/markdown/richEditor/MarkdownRichEditor.test.tsx) cover cut, paste, read-only files and the global switches.
- [WebKit and Chromium checks](../../e2e/markdownPreviewSelection.spec.ts) cover reverse selections across both kinds of line break, clipboard contents and unchanged source.
