import type { ResolvedPos } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { syntaxSpans } from "./editableMarkdown";
import { taskMarker } from "./editableTasks";
import styles from "./revealSyntax.module.css";

function prefix(at: ResolvedPos) {
  let value = "";
  for (let d = 1; d <= at.depth; d++) {
    const node = at.node(d);
    if (node.type.name === "blockquote") value += "> ";
    if (node.type.name === "heading" && !node.attrs.markdownSource) value += "#".repeat(node.attrs.level) + " ";
    if (at.index(d) !== 0) continue;
    if (node.type.name === "listItem") {
      const list = at.node(d - 1);
      value += list.type.name === "orderedList" ? `${list.attrs.start + at.index(d - 1)}. ` : "- ";
    }
  }
  return value;
}

/** Visibility is a decoration. The caret always moves through actual Markdown characters. */
export function revealSyntax({ doc, selection }: EditorState) {
  const decorations: Decoration[] = [];
  for (const range of selection.ranges)
    doc.nodesBetween(range.$from.pos, range.$to.pos, (node, pos, parent, index) => {
      if (!node.isTextblock) return;
      const start = pos + 1;
      const { $from, $to } = range;
      if ($to.pos === start && $from.pos < start && selection.head !== start) return false;
      if (node.type.spec.code) {
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.fenced }));
        return false;
      }
      const { text, spans } = syntaxSpans(node);

      const from = Math.max(0, $from.pos - start);
      const to = Math.min(text.length, $to.pos - start);
      const first = from ? text.lastIndexOf("\n", from - 1) + 1 : 0;
      const next = text.indexOf("\n", Math.max(from, to - 1));
      const last = next < 0 ? text.length : next;
      if (!first) {
        const task = parent?.attrs.sourceTask && !index && taskMarker(node);
        if (task) decorations.push(Decoration.inline(start, start + task.length, { class: styles.token }));
        const lead = prefix(doc.resolve(start));
        if (lead)
          decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.syntax, "data-md-open": lead }));
      }
      for (const { from: left, start: open, end: close, to: right } of spans) {
        if (left >= first && left < last && open > left)
          decorations.push(Decoration.inline(start + left, start + open, { class: styles.token }));
        if (close >= first && close < last && right > close)
          decorations.push(Decoration.inline(start + close, start + right, { class: styles.token }));
      }
      return false;
    });
  return DecorationSet.create(doc, decorations);
}
