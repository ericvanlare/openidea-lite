import { Selection, TextSelection } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import { syntaxSpans } from "./editableMarkdown";

/** The browser chooses a column before the destination line reveals its syntax.
 * Keep that column through a run of vertical moves, including short lines. */
export function cursorMotion() {
  let column: number | undefined;
  let moving: { head: number; down: boolean; anchor?: number } | undefined;
  function reset() {
    column = undefined;
    moving = undefined;
    return false;
  }
  return {
    events: {
      mousedown: reset,
      blur: reset,
      beforeinput: reset,
      keydown(view: EditorView, e: KeyboardEvent) {
        if (e.key === "Shift") return false;
        const { doc, selection } = view.state;
        if (
          e.metaKey ||
          e.altKey ||
          e.ctrlKey ||
          e.isComposing ||
          !(selection instanceof TextSelection) ||
          e.target !== view.dom
        )
          return reset();
        if (e.key === "ArrowLeft" || e.key === "ArrowRight") {
          reset();
          // Crossing a line with the native arrow key can skip its still-hidden delimiters.
          if (!selection.empty && !e.shiftKey) return false;
          const { $head } = selection;
          const forward = e.key === "ArrowRight";
          const dir = forward ? 1 : -1;
          const adjacent = forward ? $head.nodeAfter : $head.nodeBefore;
          const dest =
            adjacent?.type.name === "hardBreak"
              ? doc.resolve($head.pos + dir)
              : !adjacent
                ? Selection.findFrom(doc.resolve(forward ? $head.after() : $head.before()), dir)?.$head
                : null;
          if (!dest?.parent.attrs.markdownSource || dest.node(-1).type.spec.tableRole) return false;
          e.preventDefault();
          view.dispatch(
            view.state.tr
              .setSelection(TextSelection.create(doc, e.shiftKey ? selection.anchor : dest.pos, dest.pos))
              .scrollIntoView(),
          );
          return true;
        }
        if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return reset();
        column ??= view.coordsAtPos(selection.head).left - view.dom.getBoundingClientRect().left;
        moving = {
          head: selection.head,
          down: e.key === "ArrowDown",
          anchor: e.shiftKey ? selection.anchor : undefined,
        };
        return false;
      },
    },
    adjust(view: EditorView) {
      if (!moving || column === undefined) return;
      const { head, down, anchor } = moving;
      moving = undefined;
      const { doc, selection } = view.state;
      if (!(selection instanceof TextSelection)) return;
      // A revealed link can wrap onto multiple visual rows. Enter it from the nearest edge.
      const { $head } = selection;
      let row = selection.head;
      if ($head.parent.attrs.markdownSource) {
        const { text } = syntaxSpans($head.parent);
        const first = $head.parentOffset ? text.lastIndexOf("\n", $head.parentOffset - 1) + 1 : 0;
        const next = text.indexOf("\n", $head.parentOffset);
        const last = next < 0 ? text.length : next;
        if (down && head < $head.start() + first) row = $head.start() + first;
        if (!down && head > $head.start() + last) row = $head.start() + last;
      }
      const { top, bottom } = view.coordsAtPos(row);
      const at = view.posAtCoords({ left: column + view.dom.getBoundingClientRect().left, top: (top + bottom) / 2 });
      if (!at || doc.resolve(at.pos).parent !== $head.parent) return;
      // WebKit reports a soft wrap as both the end of one row and the start of the next.
      let pos = at.pos;
      if (view.coordsAtPos(pos).top >= bottom && pos > $head.start()) pos--;
      if (pos === selection.head || (down ? pos <= head : pos >= head)) return;
      const next = view.coordsAtPos(pos);
      if (next.bottom <= top || next.top >= bottom) return;
      view.dispatch(view.state.tr.setSelection(TextSelection.create(doc, anchor ?? pos, pos)).scrollIntoView());
    },
  };
}
