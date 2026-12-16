import { Selection, TextSelection } from "@tiptap/pm/state";
import type { ResolvedPos } from "@tiptap/pm/model";
import type { EditorView } from "@tiptap/pm/view";
import { isMacHost } from "@/platform/keymap";
import { syntaxSpans } from "./editableMarkdown";

function source(at: ResolvedPos | undefined): at is ResolvedPos {
  return !!at && (at.parent.attrs.markdownSource || at.parent.attrs.sourceFence);
}

function hasHiddenRows(at: ResolvedPos) {
  return (
    at.parent.attrs.sourceFence ||
    (at.parent.type.name === "heading" && syntaxSpans(at.parent).spans.some((s) => s.tag === "setext"))
  );
}

function acrossBlock(at: ResolvedPos, forward: boolean) {
  return Selection.findFrom(at.doc.resolve(forward ? at.after() : at.before()), forward ? 1 : -1)?.$head;
}

// WebKit computes word and paragraph stops against the *previous* visible text.
// Walk the underlying source instead, including the destination's hidden delimiters.
const words = new Intl.Segmenter(undefined, { granularity: "word" });
function optionTarget(head: ResolvedPos, forward: boolean, vertical: boolean, deleting: boolean) {
  let at: ResolvedPos | undefined = head;
  let edge = head.pos;
  while (source(at) && !at.node(-1).type.spec.tableRole) {
    const { text } = syntaxSpans(at.parent);
    const offset = at.parentOffset;
    edge = forward ? at.end() : at.start();
    if (vertical) {
      // At a line boundary, move on to the following (or preceding) line.
      const i = forward ? text.indexOf("\n", offset + 1) : offset > 1 ? text.lastIndexOf("\n", offset - 2) : -1;
      if (i >= 0) return at.start() + i + (forward ? 0 : 1);
      if (edge !== at.pos || at !== head) return edge;
    } else {
      const segments = words.segment(text);
      let i = offset;
      while (i !== (forward ? text.length : 0)) {
        const piece = segments.containing(forward ? i : i - 1)!;
        i = piece.index + (forward ? piece.segment.length : 0);
        if (piece.isWordLike || /[\ufffc\p{Extended_Pictographic}]/u.test(piece.segment)) return at.start() + i;
        if (deleting && piece.segment === "\n") return at.start() + i - (forward ? 1 : -1);
      }
      if (deleting) return edge;
    }
    at = acrossBlock(at, forward);
  }
  return edge === head.pos ? undefined : edge;
}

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
        if (e.metaKey || e.ctrlKey || e.isComposing || !(selection instanceof TextSelection) || e.target !== view.dom)
          return reset();
        if (e.altKey) {
          reset();
          const deleting = e.key === "Backspace" || e.key === "Delete";
          if (
            !isMacHost() ||
            (!deleting && !e.key.startsWith("Arrow")) ||
            (deleting && (!view.editable || !selection.empty))
          )
            return false;
          const target = optionTarget(
            selection.$head,
            e.key === "ArrowRight" || e.key === "ArrowDown" || e.key === "Delete",
            e.key === "ArrowUp" || e.key === "ArrowDown",
            deleting,
          );
          if (target === undefined || (deleting && target === selection.head)) return false;
          e.preventDefault();
          const tr = view.state.tr;
          if (deleting) tr.delete(Math.min(selection.head, target), Math.max(selection.head, target));
          else tr.setSelection(TextSelection.create(doc, e.shiftKey ? selection.anchor : target, target));
          view.dispatch(tr.scrollIntoView());
          return true;
        }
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
                ? acrossBlock($head, forward)
                : undefined;
          if (!source(dest) || dest.node(-1).type.spec.tableRole) return false;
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
        // A folded fence or heading underline has no visible text for WebKit to
        // land on. Enter it by document position before measuring the new row.
        const { $head } = selection;
        const dest = acrossBlock($head, moving.down);
        if (dest && hasHiddenRows(dest) && source($head) && !$head.node(-1).type.spec.tableRole) {
          const edge = view.coordsAtPos(moving.down ? $head.end() : $head.start());
          const caret = view.coordsAtPos($head.pos);
          if (caret.top < edge.bottom && caret.bottom > edge.top) {
            e.preventDefault();
            view.dispatch(
              view.state.tr
                .setSelection(TextSelection.create(doc, moving.anchor ?? dest.pos, dest.pos))
                .scrollIntoView(),
            );
            return true;
          }
        }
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
      if (hasHiddenRows($head)) {
        if (down && head < $head.start()) row = $head.start();
        if (!down && head > $head.end()) row = $head.end();
      } else if ($head.parent.attrs.markdownSource) {
        const { text } = syntaxSpans($head.parent);
        const first = $head.parentOffset ? text.lastIndexOf("\n", $head.parentOffset - 1) + 1 : 0;
        const next = text.indexOf("\n", $head.parentOffset);
        const last = next < 0 ? text.length : next;
        if (down && head < $head.start() + first) row = $head.start() + first;
        if (!down && head > $head.start() + last) row = $head.start() + last;
      }
      const { top, bottom } = view.coordsAtPos(row);
      // The checkbox gutter is outside the editable paragraph. Hit-test at its
      // first character there, retaining the original column for subsequent rows.
      let left = column + view.dom.getBoundingClientRect().left;
      if (
        $head.node(-1).attrs.sourceItem ||
        $head.parent.attrs.sourceFence ||
        syntaxSpans($head.parent).spans.some((s) => s.tag === "quote")
      )
        left = Math.max(left, view.coordsAtPos($head.start()).left + 0.5);
      const at = view.posAtCoords({ left, top: (top + bottom) / 2 });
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
