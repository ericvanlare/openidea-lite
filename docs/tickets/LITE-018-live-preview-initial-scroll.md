# LITE-018 · Live Preview opens with the Markdown title above the viewport

**Status** Investigating · [Live Preview](LITE-003-markdown-syntax.md)

## Steps from the report

1. Set Markdown to open in Live Preview.
2. From the Project tree, open a new README that starts with a level-one heading followed by paragraphs and is long enough to scroll.
3. Without clicking in the editor, compare the viewport with what appears after scrolling all the way up.

**Expected** The first heading and its top padding are visible on open.

**Actual** On macOS, the first heading can be out of view with only its underline visible at the top. Scrolling up reveals the title. The caret indicator stays at `1:1` in both screenshots.

## Acceptance

- A fresh document opens at the top even if the editor mounts before the file finishes loading.
- After opening, scrolling and editing further down the document still work without jumping back to the top.
