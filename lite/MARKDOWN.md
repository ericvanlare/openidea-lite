# Markdown Live Preview

In [OpenIDEA Lite](../README.md), open a Markdown file and choose **Live Preview** in the editor toolbar. The active line and any selected lines show their Markdown syntax. The formatting and table toolbars are hidden by default.

## Editing

- Option-Left and Option-Right move by word. Option-Up and Option-Down move to logical line boundaries. Add Shift to select.
- Click a checkbox or type an `x` between the brackets. Enter continues a list and increments the next numbered item.
- Type a backtick or tilde fence with an optional language and press Enter to add its closing line. Press Enter at the end of that line to leave the block.
- Move into an underlined heading to edit its `===` or `---` line. Enter continues a quote. Press Enter again on an empty quoted line to leave it.
- For quotes containing lists or tables, click the left border or press Left at the start of a list item or a row’s first cell. Edit the whole quote, including the `>` markers. Move out or press ⌘Enter to render it again. Escape cancels the edit.

## Copying and editing source

Copy and Cut put Markdown on the clipboard. Select All preserves the original spacing. Partial selections balance formatting markers and may normalize equivalent delimiters. Use Editor Only to edit standalone table separators, horizontal rules, and the source of images and equations.

## Settings

In your [user settings file](../README.md#settings), set `markdownSyntaxReveal = false` under `[lite]` to hide formatting markers or `markdownFormattingToolbar = true` to show the toolbars. Restart Lite to apply the changes.
