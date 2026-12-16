import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration } from "@tiptap/pm/view";
import type { Editor, Command } from "@tiptap/react";
import { serializeBlock } from "./markdownCodec";
import styles from "./revealSyntax.module.css";

// A fence may use tildes, carry arbitrary info or contain a shorter fence.
// Leave incomplete input visible and preserve it verbatim while the user edits.
export function fenceParts(text: string) {
  const first = text.indexOf("\n");
  const line = first < 0 ? text : text.slice(0, first);
  const open = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
  if (!open || (open[1]![0] === "`" && open[2]!.includes("`"))) return;
  const delimiter = open[1]!;
  const language = open[2]!.trim();
  const last = text.lastIndexOf("\n");
  const close = last >= 0 && /^ {0,3}(`{3,}|~{3,})[ \t]*$/.exec(text.slice(last + 1));
  const closed = !!close && close[1]!.startsWith(delimiter);
  const info = line.length - open[2]!.trimStart().length;
  return {
    delimiter,
    language,
    info,
    first,
    last,
    closed,
    body: first < 0 ? "" : text.slice(first + 1, closed ? last : undefined),
  };
}

export function decorateFence(text: string, start: number, result: Decoration[]) {
  const fence = fenceParts(text);
  if (!fence?.closed) return;
  const { info } = fence;
  const token = { class: styles.fenceToken, "data-md-token": "fence" };
  const openEnd = !fence.language && fence.first < fence.last ? fence.first + 1 : info;
  result.push(Decoration.inline(start, start + openEnd, token));
  if (info < fence.first) result.push(Decoration.inline(start + info, start + fence.first, { class: styles.info }));
  result.push(Decoration.inline(start + fence.last, start + text.length, token));
}

// Toolbar and keyboard toggles must edit the same literal delimiters as typing.
export function toggleFence(attributes?: { language?: string | null }): Command {
  return ({ tr, commands, dispatch }) => {
    const { $from, $to } = tr.selection;
    if (!$from.sameParent($to) || !dispatch) return commands.toggleNode("codeBlock", "paragraph", attributes);
    if ($from.parent.attrs.sourceFence) {
      const parts = fenceParts($from.parent.textContent);
      if (parts?.closed) {
        const start = $from.start();
        tr.delete(start + parts.last, $from.end()).delete(start, start + Math.min(parts.first + 1, parts.last));
      }
    }
    if (!commands.toggleNode("codeBlock", "paragraph", attributes)) return false;
    const at = tr.selection.$from;
    if (at.parent.type.name === "codeBlock") {
      const raw = serializeBlock(at.parent.toJSON());
      const line = raw.indexOf("\n");
      tr.setNodeMarkup(at.before(), undefined, { ...at.parent.attrs, sourceFence: true });
      tr.insertText(raw.slice(raw.lastIndexOf("\n")), at.end());
      tr.insertText(raw.slice(0, line + 1), at.start());
      if (!at.parent.content.size) tr.setSelection(TextSelection.create(tr.doc, at.start() + line + 1));
    }
    return true;
  };
}

export function fenceEditing(editor: Editor) {
  return new Plugin({
    props: {
      handleKeyDown(view, e) {
        if (e.key !== "Enter" || e.metaKey || e.ctrlKey || e.altKey || e.shiftKey || e.isComposing || !view.editable)
          return false;
        const { state } = view;
        const { empty, $from } = state.selection;
        if (!empty || $from.pos !== $from.end()) return false;
        const node = $from.parent;
        if (node.attrs.sourceFence) return !!fenceParts(node.textContent)?.closed && editor.commands.exitCode();
        if (node.type.name !== "paragraph" || $from.depth !== 1 || node.childCount !== 1 || !node.firstChild?.isText)
          return false;
        const parts = fenceParts(node.textContent);
        if (!parts || parts.first >= 0) return false;
        const tr = state.tr.setNodeMarkup($from.before(), state.schema.nodes.codeBlock, {
          sourceFence: true,
          language: parts.language || null,
        });
        tr.insertText("\n\n" + parts.delimiter, $from.pos);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, $from.pos + 1)).scrollIntoView());
        return true;
      },
    },
  });
}
