import type { JSONContent } from "@tiptap/react";
import { Slice, type Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Selection, TextSelection, type EditorState } from "@tiptap/pm/state";
import type { EditorView } from "@tiptap/pm/view";
import {
  draftSpacing,
  markdownToTipTapDoc,
  serializeBlock,
  serializeInline,
  tipTapDocToMarkdown,
} from "./markdownCodec";

/** Snapshot the actual Markdown at open/reload. TipTap shares unchanged nodes between transactions. */
export function sourceSnapshot(text: string, draft = false) {
  const blocks: string[] = [];
  const doc = markdownToTipTapDoc(text, blocks);
  const spacing = draftSpacing(text, blocks, doc);
  const originals = new WeakMap<ProseMirrorNode, string>();
  let baseline: ProseMirrorNode | undefined;
  return {
    doc,
    remember(root: ProseMirrorNode) {
      baseline = root;
      root.forEach((node, _offset, i) => {
        const raw = blocks[i];
        if (raw !== undefined) originals.set(node, raw);
      });
    },
    serialize(root: ProseMirrorNode, trailing: boolean) {
      if (baseline?.eq(root)) return text;
      return tipTapDocToMarkdown(
        root.toJSON(),
        trailing,
        (i, block) => {
          const node = root.child(i);
          const raw = originals.get(node) ?? (baseline?.maybeChild(i)?.eq(node) ? blocks[i] : undefined);
          if (raw !== undefined || draft) return raw;
          const rendered = serializeBlock(block, blocks[i]);
          originals.set(node, rendered);
          return rendered;
        },
        spacing,
      );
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
  const { doc, selection } = state;
  const { $from, $to, from, to } = selection;
  if (selection.empty) return "";
  if (selection.ranges.length === 1 && from <= Selection.atStart(doc).from && to >= Selection.atEnd(doc).to) {
    return current;
  }
  if ($from.sameParent($to) && $from.parent.isTextblock) {
    const full = !$from.parentOffset && $to.parentOffset === $from.parent.content.size;
    if (!full || $from.node(-1).type.spec.tableRole) {
      if ($from.parent.type.spec.code) return doc.textBetween(from, to);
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
      const original = node?.eq(slice.content.child(i)) ? source.original(node) : undefined;
      return original ?? serializeBlock(block);
    })
    .join("\n\n");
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
export function pasteMarkdown(view: EditorView, event: ClipboardEvent): boolean {
  const markdown = event.clipboardData?.getData("text/markdown");
  if (
    !markdown ||
    markdown !== event.clipboardData?.getData("text/plain") ||
    view.state.selection.$from.parent.type.spec.code
  )
    return false;
  const parsed = view.state.schema.nodeFromJSON(markdownToTipTapDoc(markdown));
  const inline = parsed.childCount === 1 && parsed.firstChild?.type.name === "paragraph";
  const slice = inline ? Slice.maxOpen(parsed.content) : new Slice(parsed.content, 0, 0);
  view.dispatch(
    view.state.tr.replaceSelection(slice).scrollIntoView().setMeta("paste", true).setMeta("uiEvent", "paste"),
  );
  return true;
}
