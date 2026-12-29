# LITE-018 · Live Preview opens with the Markdown title above the viewport

**Status** Reproduced · Fix proposed · [Live Preview](LITE-003-markdown-syntax.md)

## Steps from the report

1. Set Markdown to open in Live Preview.
2. From the Project tree, open a new README that starts with a level-one heading followed by paragraphs and is long enough to scroll.
3. Without clicking in the editor, compare the viewport with what appears after scrolling all the way up.

**Expected** The first heading and its top padding are visible on open.

**Actual** On macOS, the first heading can be out of view with only its underline visible at the top. Scrolling up reveals the title. The caret indicator stays at `1:1` in both screenshots.

## Acceptance

- A fresh document opens at the top even if the editor mounts before the file finishes loading.
- After opening, scrolling and editing further down the document still work without jumping back to the top.

## Cause and proposed fix

When the file loads after Live Preview mounts, TipTap initially renders one empty paragraph. On WebViews without native scroll anchoring, ProseMirror tries to keep that paragraph at the same screen position. It reuses the paragraph for the body below the new heading and scrolls down by the height of the heading and its spacing.

[Wait for the source](../../src/features/viewers/markdown/richEditor/MarkdownRichEditor.tsx) before mounting TipTap. A backing editor or draft is enough even when the file is empty. This guard can go once upstream handles late loads without anchoring to the placeholder.

## Reproduction

Run the [regression test](../../e2e/markdownPreviewSelection.spec.ts) with an unused port.

```sh
OPENIDEA_E2E_PORT=19843 pnpm e2e e2e/markdownPreviewSelection.spec.ts -g 'file loads late'
```

The test holds the file read until the pane appears and simulates missing `overflow-anchor` support on the placeholder. In headless WebKit and Chromium the scroll offset was 54 px on `5c8d40452` and 0 px with the fix.
