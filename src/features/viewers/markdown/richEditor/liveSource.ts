import { copyInline, editableDoc, syntaxSpans } from "./editableMarkdown";
import { itemMarker } from "./editableLists";
import type { JSONContent } from "@tiptap/react";
import { Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState, type Transaction } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  draftSpacing,
  markdownToTipTapDoc,
  serializeBlock,
  serializeInline,
  tipTapDocToMarkdown,
} from "./markdownCodec";

/** Snapshot the actual Markdown at open/reload. TipTap shares unchanged nodes between transactions. */
export function sourceSnapshot(text: string, draft = false, reveal = false) {
  const blocks: string[] = [];
  const doc = markdownToTipTapDoc(text, blocks);
  if (reveal) editableDoc(doc, blocks);
  const spacing = draftSpacing(text, blocks, doc);
  let quoteSpacing: typeof spacing;
  const originals = new WeakMap<ProseMirrorNode, string>();
  let baseline: ProseMirrorNode | undefined;
  return {
    doc,
    reveal,
    remember(root: ProseMirrorNode) {
      baseline = root;
      root.forEach((node, _offset, i) => {
        const raw = blocks[i];
        if (raw !== undefined) originals.set(node, raw);
      });
    },
    serialize(root: ProseMirrorNode, trailing: boolean, edit?: { node: ProseMirrorNode; raw: string }) {
      if (!edit && baseline?.eq(root)) return text;
      return tipTapDocToMarkdown(
        root.toJSON(),
        trailing,
        (i, block) => {
          const node = root.child(i);
          if (edit?.node === node) return edit.raw;
          const raw = originals.get(node) ?? (baseline?.maybeChild(i)?.eq(node) ? blocks[i] : undefined);
          if (raw !== undefined || draft) return raw;
          const rendered = serializeBlock(block, blocks[i]);
          originals.set(node, rendered);
          return rendered;
        },
        quoteSpacing?.types.length === root.childCount ? quoteSpacing : spacing,
      );
    },
    replaceQuote(tr: Transaction, pos: number, end: number, raw: string, markdown: string) {
      if (!raw) return tr.delete(pos, end);
      const parts: string[] = [];
      const parsed = markdownToTipTapDoc(raw, parts);
      editableDoc(parsed, parts);
      const fragment = tr.doc.type.schema.nodeFromJSON(parsed).content;
      fragment.forEach((node, _, i) => {
        if (parts[i] !== undefined) originals.set(node, parts[i]);
      });
      tr.replaceWith(pos, end, fragment);
      // Removing one marker can split a list in two without introducing a blank line.
      const lines: string[] = [];
      tr.doc.forEach((node) => lines.push(originals.get(node) ?? serializeBlock(node.toJSON())));
      quoteSpacing = draftSpacing(markdown, lines, tr.doc.toJSON());
    },
    original(node: ProseMirrorNode) {
      return originals.get(node);
    },
    // A changed paragraph can keep its emphasis spelling, never its stale contents.
    hint(node: ProseMirrorNode, index?: number) {
      return originals.get(node) ?? (index === undefined ? undefined : blocks[index]);
    },
  };
}

type SourceSnapshot = ReturnType<typeof sourceSnapshot>;

export function selectionMarkdown(state: EditorState, current: string, source: SourceSnapshot): string {
  const { doc } = state;
  const selection = includeListMarker(state.selection);
  const { $from, $to, from, to } = selection;
  if (selection.empty) return "";
  if (selection.ranges.length === 1 && from <= Selection.atStart(doc).from && to >= Selection.atEnd(doc).to) {
    return current;
  }
  if ($from.sameParent($to) && $from.parent.isTextblock) {
    const full = !$from.parentOffset && $to.parentOffset === $from.parent.content.size;
    if (!full || $from.node(-1).type.spec.tableRole) {
      if ($from.parent.type.spec.code) return doc.textBetween(from, to);
      if ($from.parent.attrs.markdownSource) return copyInline($from.parent, $from.parentOffset, $to.parentOffset);
      return serializeInline(
        doc.slice(from, to).content.toJSON(),
        false,
        source.hint($from.parent, $from.depth === 1 ? $from.index(0) : undefined),
      );
    }
  }
  // Shift+Down often ends at column zero. Do not copy an empty heading or list item.
  const previous =
    selection instanceof TextSelection && !$to.parentOffset && !$from.sameParent($to)
      ? Selection.findFrom(doc.resolve($to.before()), -1, true)
      : null;
  const slice =
    previous && previous.to > from ? TextSelection.create(doc, from, previous.to).content() : selection.content();
  let content: JSONContent[] = slice.content.toJSON() ?? [];
  if (content[0]?.type === "tableRow") content = [{ type: "table", content }];
  if (content[0]?.type === "orderedList" && $from.depth > 0) {
    content[0].attrs = { ...content[0].attrs, start: Number(content[0].attrs?.start ?? 1) + $from.index(1) };
  }
  return content
    .map((block, i) => {
      const node = doc.maybeChild($from.index(0) + i);
      if (node?.attrs.markdownSource) {
        if (i === 0 && $from.parent === node && $from.parentOffset)
          return copyInline(node, $from.parentOffset, node.content.size);
        if ($to.parent === node && $to.parentOffset < node.content.size) return copyInline(node, 0, $to.parentOffset);
      }
      const original = node?.eq(slice.content.child(i)) ? source.original(node) : undefined;
      return original ?? serializeBlock(block);
    })
    .join("\n\n");
}

// A drag over a whole rendered item can start just after its hidden marker.
function includeListMarker(selection: Selection) {
  const { $from, $to } = selection;
  if (
    selection instanceof TextSelection &&
    !selection.empty &&
    $from.node(-1).attrs.sourceItem &&
    !$from.index(-1) &&
    $from.parentOffset === itemMarker($from.node(-1))?.length &&
    $to.pos >= $from.end()
  )
    return TextSelection.create($from.doc, $from.start(), $to.pos);
  return selection;
}

export function markdownClipboard(view: EditorView, event: ClipboardEvent, current: string, source: SourceSnapshot) {
  const data = event.clipboardData;
  if (!data || event.target instanceof HTMLInputElement || event.target instanceof HTMLTextAreaElement) return false;
  const markdown = selectionMarkdown(view.state, current, source);
  if (!markdown) return false;
  event.preventDefault();
  data.clearData();
  data.setData("text/plain", markdown);
  data.setData("text/markdown", markdown);
  if (event.type === "cut" && view.editable) {
    view.dispatch(view.state.tr.deleteSelection().scrollIntoView().setMeta("uiEvent", "cut"));
  }
  return true;
}

/** Reopen Markdown copied from Live Preview as formatted content. Leave normal and code pastes alone. */
export function pasteMarkdown(view: EditorView, event: ClipboardEvent, reveal: boolean): boolean {
  const markdown = event.clipboardData?.getData("text/markdown");
  if (
    !markdown ||
    markdown !== event.clipboardData?.getData("text/plain") ||
    view.state.selection.$from.parent.type.spec.code
  )
    return false;
  const { state } = view;
  const { $from, $to } = state.selection;
  const parsed = state.schema.nodeFromJSON(sourceSnapshot(markdown, false, reveal).doc);
  const inline = parsed.childCount === 1 && parsed.firstChild?.type.name === "paragraph";
  const slice = inline ? Slice.maxOpen(parsed.content) : new Slice(parsed.content, 0, 0);
  const tr = state.tr;
  if (
    reveal &&
    parsed.childCount === 1 &&
    parsed.firstChild?.type === $from.node(-2)?.type &&
    $from.depth >= 3 &&
    $from.depth === $to.depth &&
    $from.node(-2) === $to.node(-2) &&
    $from.node(-1).attrs.sourceItem &&
    !$from.index(-1) &&
    !$to.index(-1) &&
    (!$from.parentOffset || ($from.parentOffset === itemMarker($from.node(-1))?.length && $to.pos >= $from.end()))
  ) {
    // Replace list items at their existing depth, including the empty item after Enter.
    tr.setSelection(TextSelection.create(state.doc, $from.start(), $to.pos)).replaceSelection(
      new Slice(parsed.content, 3, 3),
    );
  } else if (inline && $from.sameParent($to) && $from.parent.attrs.markdownSource) {
    const outer = syntaxSpans(parsed.firstChild!).spans.find((s) => s.from === 0 && s.to === markdown.length);
    const existing =
      outer &&
      syntaxSpans($from.parent).spans.find(
        (s) => s.tag === outer.tag && s.start === $from.parentOffset && s.end === $to.parentOffset,
      );
    if (existing) {
      tr.replaceRange($from.start() + existing.from, $from.start() + existing.to, slice);
    } else tr.replaceSelection(slice);
  } else tr.replaceSelection(slice);
  view.dispatch(tr.scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"));
  return true;
}
