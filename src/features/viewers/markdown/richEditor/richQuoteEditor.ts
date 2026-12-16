import { closeHistory } from "@tiptap/pm/history";
import type { Node } from "@tiptap/pm/model";
import { Selection, type EditorState } from "@tiptap/pm/state";
import { Decoration, DecorationSet, type EditorView } from "@tiptap/pm/view";
import { tx } from "@/platform/i18n";
import type { sourceSnapshot } from "./liveSource";
import { serializeBlock } from "./markdownCodec";
import styles from "./MarkdownRichEditor.module.css";
import tokens from "./revealSyntax.module.css";

// A table's separator and the quote prefixes have no caret positions in the rendered tree.
function lineStart(dom: HTMLElement, y: number, raw: string) {
  const rows = Array.from(dom.querySelectorAll("p:not(td p, th p), tr, h1,h2,h3,h4,h5,h6,pre"));
  let row = rows.findIndex((el) => el.getBoundingClientRect().bottom >= y);
  let offset = 0;
  for (const line of raw.split("\n")) {
    const body = line.replace(/^(?: {0,3}>[ \t]?)+/, "").trim();
    if (body && !/^\|?\s*:?-+:?\s*\|[-:| \t]*$/.test(body) && row-- === 0) return offset;
    offset += line.length + 1;
  }
  return 0;
}

// Keep one native source field outside the document. Edits reach Save immediately,
// then form one undoable replacement when the user leaves the quote.
export function richQuoteEditor(
  source: () => ReturnType<typeof sourceSnapshot>,
  current: () => string,
  sync: (doc: Node, edit?: { node: Node; raw: string }) => void,
) {
  let active:
    | { doc: Node; layer: DecorationSet; finish: (direction?: number, cancel?: boolean, hit?: number) => void }
    | undefined;
  function open(view: EditorView, pos: number, y: number, event: Event) {
    const { doc } = view.state;
    if (active || !view.editable || pos < 0) return false;
    const node = doc.nodeAt(pos);
    if (node?.type.name !== "blockquote" || doc.resolve(pos).depth) return false;
    event.preventDefault();
    const raw = source().original(node) ?? serializeBlock(node.toJSON());
    const offset = lineStart(view.nodeDOM(pos) as HTMLElement, y, raw);
    const field = document.createElement("textarea");
    field.className = styles.rawTextarea + " " + tokens.quoteSource;
    field.setAttribute("aria-label", tx("Raw Markdown"));
    field.spellcheck = false;
    field.value = raw;
    const end = pos + node.nodeSize;
    const layer = DecorationSet.create(doc, [
      Decoration.node(pos, end, { class: tokens.hidden }),
      Decoration.widget(pos, field, { stopEvent: () => true, ignoreSelection: true }),
    ]);
    const finish = (direction?: number, cancel = false, hit?: number) => {
      if (active?.layer !== layer || view.isDestroyed || view.state.doc !== doc) return;
      active = undefined;
      const tr = view.state.tr;
      if (field.value !== raw) {
        if (cancel) sync(doc);
        else source().replaceQuote(closeHistory(tr), pos, end, field.value, current());
      }
      if (direction !== undefined) {
        const anchor = view.state.selection.head;
        const back = cancel && anchor > pos && anchor < end ? anchor : pos;
        const edge = hit !== undefined ? tr.mapping.map(hit) : direction === 1 ? tr.mapping.map(end) : back;
        tr.setSelection(Selection.near(tr.doc.resolve(edge), direction || 1)).scrollIntoView();
      }
      view.dispatch(tr);
      if (tr.docChanged) view.dispatch(closeHistory(view.state.tr));
      if (direction !== undefined) view.focus();
    };
    field.oninput = () => {
      field.rows = field.value.split("\n").length;
      sync(doc, { node, raw: field.value });
    };
    field.onblur = () => finish();
    field.onkeydown = (e) => {
      if (e.isComposing) return;
      const key = e.key;
      if (key === "Escape" || (key === "Enter" && (e.metaKey || e.ctrlKey))) {
        e.preventDefault();
        finish(0, key === "Escape");
      } else if (!e.shiftKey && !e.metaKey && !e.altKey && !e.ctrlKey && field.selectionStart === field.selectionEnd) {
        const at = field.selectionStart;
        const prev = (key === "ArrowLeft" && !at) || (key === "ArrowUp" && !field.value.slice(0, at).includes("\n"));
        const next =
          (key === "ArrowRight" && at === field.value.length) ||
          (key === "ArrowDown" && !field.value.slice(at).includes("\n"));
        if (prev || next) {
          e.preventDefault();
          finish(prev ? -1 : 1);
        }
      }
    };
    field.rows = raw.split("\n").length;
    active = { doc, layer, finish };
    view.dispatch(view.state.tr);
    field.focus();
    field.setSelectionRange(offset, offset);
    return true;
  }
  return {
    decorations(state: EditorState) {
      if (active && active.doc !== state.doc) active = undefined;
      return active?.layer;
    },
    mouse(view: EditorView, e: MouseEvent) {
      const el = e.target;
      if (e.button || !(el instanceof HTMLElement) || el instanceof HTMLTextAreaElement) return false;
      if (el.tagName === "BLOCKQUOTE" && e.clientX <= el.getBoundingClientRect().left + 16) {
        const y = e.clientY - el.getBoundingClientRect().top;
        active?.finish();
        return el.isConnected && open(view, view.posAtDOM(el, 0) - 1, y + el.getBoundingClientRect().top, e);
      }
      // Rendering the quote can move the click target. Map it through the replacement.
      const hit = active && view.posAtCoords({ left: e.clientX, top: e.clientY });
      if (!hit) return false;
      e.preventDefault();
      active?.finish(0, false, hit.pos);
      return true;
    },
    key(view: EditorView, e: KeyboardEvent) {
      if (
        e.key !== "ArrowLeft" ||
        e.target !== view.dom ||
        e.shiftKey ||
        e.altKey ||
        e.metaKey ||
        e.ctrlKey ||
        e.isComposing
      )
        return false;
      // A rapid second arrow can precede ProseMirror's selectionchange after Cmd+Left.
      const caret = view.dom.ownerDocument.getSelection();
      if (!caret?.isCollapsed || !caret.focusNode || !view.dom.contains(caret.focusNode)) return false;
      const at = view.state.doc.resolve(view.posAtDOM(caret.focusNode, caret.focusOffset));
      if (at.depth < 2 || at.node(1).type.name !== "blockquote" || at.parentOffset) return false;
      if (at.node(-1).type.spec.tableRole && at.index(-2)) return false;
      return open(view, at.before(1), view.coordsAtPos(at.pos).top, e);
    },
  };
}
