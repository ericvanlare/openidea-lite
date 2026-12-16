import type { Node as ProseMirrorNode, ResolvedPos } from "@tiptap/pm/model";
import type { EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import { inlineDelimiters } from "./markdownCodec";
import styles from "./revealSyntax.module.css";

function prefix(at: ResolvedPos) {
  let value = "";
  for (let d = 1; d <= at.depth; d++) {
    const node = at.node(d);
    if (node.type.name === "blockquote") value += "> ";
    if (node.type.name === "heading") value += "#".repeat(node.attrs.level) + " ";
    if (at.index(d) !== 0) continue;
    if (node.type.name === "taskItem") value += node.attrs.checked ? "- [x] " : "- [ ] ";
    if (node.type.name === "listItem") {
      const list = at.node(d - 1);
      value += list.type.name === "orderedList" ? `${list.attrs.start + at.index(d - 1)}. ` : "- ";
    }
  }
  return value;
}

function describe(node: ProseMirrorNode, original?: string) {
  const text = node.textBetween(0, node.content.size, "", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "\ufffc"));
  const edges = inlineDelimiters(node.content.toJSON() ?? [], original);
  return { text, edges, original };
}

const descriptions = new WeakMap<ProseMirrorNode, ReturnType<typeof describe>>();

/** Decorations never put punctuation into the editable DOM, selection or undo history. */
export function revealSyntax(
  { doc, selection }: EditorState,
  hint: (node: ProseMirrorNode, index?: number) => string | undefined,
) {
  const decorations: Decoration[] = [];
  for (const { $from, $to } of selection.ranges) {
    doc.nodesBetween($from.pos, $to.pos, (node, pos, parent, index) => {
      if (!node.isTextblock) return;
      const start = pos + 1;
      if (node.type.spec.code) {
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.fenced }));
        return false;
      }
      const raw = hint(node, parent === doc ? index : undefined);
      let info = descriptions.get(node);
      if (!info || info.original !== raw) {
        info = describe(node, raw);
        descriptions.set(node, info);
      }
      // A paragraph can hold multiple source lines, including soft and hard breaks.
      const from = Math.max(0, $from.pos - start);
      const to = Math.min(info.text.length, $to.pos - start);
      if (!$from.sameParent($to) && to === 0 && $from.pos < start) return false;
      const first = from ? info.text.lastIndexOf("\n", from - 1) + 1 : 0;
      const last = info.text.indexOf("\n", Math.max(from, to - 1));
      const end = last < 0 ? info.text.length : last;
      const lead = first === 0 && prefix(doc.resolve(start));
      if (lead)
        decorations.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.syntax, "data-md-open": lead }));
      node.forEach((child, offset, i) => {
        if (!child.isText || offset >= end || offset + child.nodeSize <= first) return;
        const { open, close } = info.edges[i]!;
        const left = offset >= first ? open : "";
        const right = offset + child.nodeSize <= end ? close : "";
        if (!left && !right) return;
        decorations.push(
          Decoration.inline(start + offset, start + offset + child.nodeSize, {
            class: styles.syntax,
            "data-md-open": left,
            "data-md-close": right,
          }),
        );
      });
      return false;
    });
  }
  return DecorationSet.create(doc, decorations);
}
