# LITE-003 · Reveal Markdown syntax at the cursor

[Lite roadmap](../ROADMAP.md)

Keep upstream Live Preview and its rendering for tables, checklists and code blocks. Explore showing Markdown markers on the active line while keeping the text styled. Start with bold and italic. Keep syntax reveal independent of `markdownFormattingToolbar` so users can hide the toolbar without changing how the text looks.

Try a small editor decoration first. Check how to distinguish the original delimiters from generated hints, since Live Preview represents both `__bold__` and `**bold**` as the same formatting. Moving the cursor must leave the file, clipboard and undo history untouched. Verify typing, selection and cursor movement at the edges of nested formatting before deciding whether to ship it.
