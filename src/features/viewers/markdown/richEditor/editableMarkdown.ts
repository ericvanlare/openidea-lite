import { markdownLanguage } from "@codemirror/lang-markdown";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Extension, type Command, type JSONContent } from "@tiptap/react";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import styles from "./revealSyntax.module.css";
import { serializeBlock, serializeInline, listSources, codeSources } from "./markdownCodec";
import { isAllowedMarkdownLinkUri } from "./schema";
import { decorateFence, fenceEditing, fenceParts, toggleFence } from "./editableFences";
import { listEditing, itemMarker, taskPrefix } from "./editableLists";

const quote = /^(?: {0,3}>[ \t]?)+/;
const underline = /\n {0,3}(?:=+|-+)[ \t]*$/;
const atom = (child: JSONContent) => child.type !== "text" && child.type !== "hardBreak";

// Keep lists, diagrams and other rich nodes inside structural blockquotes.
function proseQuote(node: JSONContent): boolean {
  if (node.type === "paragraph") return !node.content?.some(atom);
  return node.type === "blockquote" && !!node.content?.every(proseQuote);
}

/** Store the editable source in prose. TipTap still owns block structure and rich atom views. */
export function editableDoc(doc: JSONContent, blocks: string[]) {
  function visit(node: JSONContent, raw?: string) {
    if (node.type === "blockquote" && raw) {
      const only = node.content?.length === 1 ? node.content[0] : undefined;
      const heading = only?.type === "heading" && !only.content?.some(atom);
      if (heading || proseQuote(node)) {
        node.type = heading ? "heading" : "paragraph";
        if (heading) node.attrs = only.attrs;
        node.content = sourceLines(raw);
        return;
      }
      // Different Markdown spellings can render identically. Keep them distinct for undo.
      node.attrs = { ...node.attrs, quoteSource: raw };
    }
    if (node.type === "paragraph" || node.type === "heading") {
      const children = node.content ?? [];
      if (children.some(atom)) {
        const result: JSONContent[] = [];
        const suffix = node.type === "heading" && raw?.match(underline)?.[0];
        if (node.type === "heading" && !suffix)
          result.push({ type: "text", text: "#".repeat(node.attrs?.level ?? 1) + " " });
        let start = 0;
        for (let i = 0; i <= children.length; i++) {
          const child = children[i];
          if (child && !atom(child)) continue;
          if (i > start) result.push(...sourceLines(serializeInline(children.slice(start, i))));
          if (child) result.push(child);
          start = i + 1;
        }
        if (suffix) result.push(...sourceLines(suffix));
        node.content = result;
        return;
      }
      node.content = sourceLines(raw ?? serializeBlock(node));
    } else if (node.type === "codeBlock") {
      const text = raw ?? codeSources.get(node);
      if (text && fenceParts(text)) {
        node.content = [{ type: "text", text }];
        node.attrs = { ...node.attrs, sourceFence: true };
      }
    } else {
      const first = node.content?.[0];
      const entry = listSources.get(node);
      node.content?.forEach((child, i) => visit(child, i === 0 ? entry?.label : undefined));
      if (entry && first?.type === "paragraph") {
        const text = entry.marker ?? taskPrefix(node.attrs?.checked);
        first.content = [{ type: "text", text }, ...(first.content ?? [])];
        node.attrs = { ...node.attrs, sourceItem: true };
      }
    }
  }
  doc.content?.forEach((child, i) => visit(child, blocks[i]));
}

function sourceLines(text: string) {
  // WebKit may rewrite a newline as a BR on Backspace. Keep both forms one source offset wide.
  const content: JSONContent[] = [];
  for (const [i, line] of text.split("\n").entries()) {
    if (i) content.push({ type: "hardBreak" });
    if (line) content.push({ type: "text", text: line });
  }
  return content;
}

// Keep the keyboard shortcuts and the optional toolbar editing the same characters as the caret.
function toggleSyntax(mark: string, tag: string, delimiter: string): Command {
  return ({ tr, commands, dispatch }) => {
    const { $from, $to, from, to } = tr.selection;
    if (!$from.sameParent($to) || !$from.parent.attrs.markdownSource) return commands.toggleMark(mark);
    if (!dispatch) return true;
    const span = syntaxSpans($from.parent).spans.find(
      (s) => s.tag === tag && $from.parentOffset >= s.start && $to.parentOffset <= s.end,
    );
    if (span) {
      const start = $from.start();
      tr.delete(start + span.end, start + span.to).delete(start + span.from, start + span.start);
    } else {
      tr.insertText(delimiter, to).insertText(delimiter, from);
      tr.setSelection(TextSelection.create(tr.doc, from + delimiter.length, to + delimiter.length));
    }
    return true;
  };
}

export const editableMarkdown = Extension.create({
  name: "editableMarkdown",
  addGlobalAttributes() {
    return [
      { types: ["blockquote"], attributes: { quoteSource: { default: null, rendered: false, keepOnSplit: false } } },
      { types: ["codeBlock"], attributes: { sourceFence: { default: false, rendered: false } } },
      { types: ["paragraph", "heading"], attributes: { markdownSource: { default: true, rendered: false } } },
      {
        types: ["taskItem", "listItem"],
        attributes: { sourceItem: { default: false, rendered: false, keepOnSplit: false } },
      },
      { types: ["taskList", "orderedList", "bulletList"], attributes: { loose: { default: false, rendered: false } } },
    ];
  },
  addCommands() {
    return {
      toggleBlockquote:
        () =>
        ({ tr, commands, dispatch }) => {
          const { $from, $to } = tr.selection;
          if ($from.depth !== 1 || !$from.sameParent($to) || !$from.parent.attrs.markdownSource)
            return commands.toggleWrap("blockquote");
          if (!dispatch) return true;
          const { text } = syntaxSpans($from.parent);
          const remove = quote.test(text);
          let pos = $from.end();
          for (const line of text.split("\n").reverse()) {
            pos -= line.length;
            const marker = /^ {0,3}>[ \t]?/.exec(line);
            if (!remove) tr.insertText("> ", pos);
            else if (marker) tr.delete(pos, pos + marker[0].length);
            pos--;
          }
          return true;
        },
      toggleCodeBlock: (attrs) => toggleFence(attrs),
      toggleBold: () => toggleSyntax("bold", "strong", "**"),
      toggleItalic: () => toggleSyntax("italic", "em", "*"),
      toggleCode: () => toggleSyntax("code", "code", "`"),
      toggleStrike: () => toggleSyntax("strike", "s", "~~"),
    };
  },
  addKeyboardShortcuts() {
    return {
      Enter: () => {
        const { state, view } = this.editor;
        const { empty, $from: at } = state.selection;
        if (!empty || at.depth !== 1 || !at.parent.attrs.markdownSource) return false;
        const { text, spans } = syntaxSpans(at.parent);
        if (spans.some((s) => s.tag === "setext" && s.from === at.parentOffset))
          return this.editor.chain().setTextSelection(at.end()).splitBlock().run();
        const line = at.parentOffset ? text.lastIndexOf("\n", at.parentOffset - 1) + 1 : 0;
        const lead = quote.exec(text.slice(line))?.[0];
        if (!lead || at.parentOffset < line + lead.length) return false;
        if (line + lead.length === text.length) {
          const chain = this.editor.chain().deleteRange({ from: at.start() + Math.max(0, line - 1), to: at.pos });
          return line ? chain.splitBlock().run() : chain.run();
        }
        view.dispatch(
          state.tr.replaceSelectionWith(state.schema.nodes.hardBreak!.create()).insertText(lead).scrollIntoView(),
        );
        return true;
      },
      "Shift-Enter": () => {
        const { state, view } = this.editor;
        if (!state.selection.$from.parent.attrs.markdownSource) return false;
        view.dispatch(
          state.tr.insertText("  ").replaceSelectionWith(state.schema.nodes.hardBreak!.create()).scrollIntoView(),
        );
        return true;
      },
    };
  },
  addProseMirrorPlugins() {
    return [
      listEditing(this.editor),
      fenceEditing(this.editor),
      new Plugin<DecorationSet>({
        state: {
          init(_, state) {
            return DecorationSet.create(state.doc, decorations(state.doc));
          },
          apply(tr, existing, old, state) {
            if (!tr.docChanged) return existing;
            const from = old.doc.content.findDiffStart(state.doc.content);
            if (from === null) return existing;
            const to = old.doc.content.findDiffEnd(state.doc.content)?.b ?? from;
            const first = state.doc.resolve(from);
            const start = first.posAtIndex(first.index(0), 0);
            const end = state.doc.resolve(Math.max(from, to));
            const stop = end.depth ? end.after(1) : end.pos;
            const mapped = existing.map(tr.mapping, state.doc);
            // find() also returns the blockquote wrapper touching either edge of the edit.
            return mapped
              .remove(mapped.find(start, stop).filter((d) => d.from < stop && d.to > start))
              .add(state.doc, decorations(state.doc, start, stop));
          },
        },
        props: {
          decorations(state) {
            return this.getState(state);
          },
        },
        appendTransaction(transactions, old, state) {
          if (!transactions.some((tr) => tr.docChanged)) return;
          const tr = state.tr;
          // Both heading styles belong to the text. Editing a marker changes the heading in place.
          state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos, parent) => {
            if (!node.attrs.markdownSource || parent !== state.doc) return;
            const { text, spans } = syntaxSpans(node);
            const indent = quote.exec(text)?.[0].length ?? 0;
            const match = /^(#{1,6})[ \t]/.exec(text.slice(indent));
            const suffix = spans.find((s) => s.tag === "setext");
            const level = suffix ? (text.slice(suffix.from).includes("=") ? 1 : 2) : match?.[1]?.length;
            if (level !== node.attrs.level) {
              const previous = pos < old.doc.content.size ? old.doc.nodeAt(pos) : null;
              if (
                previous?.attrs.markdownSource &&
                previous.attrs.level !== node.attrs.level &&
                previous.content.eq(node.content)
              ) {
                const prefix = node.attrs.level ? "#".repeat(node.attrs.level) + " " : "";
                const start = tr.mapping.map(pos + 1);
                if (suffix) tr.delete(start + suffix.from, start + suffix.to);
                tr.insertText(prefix, start + indent, start + indent + (match?.[0].length ?? 0));
              } else {
                tr.setNodeMarkup(
                  tr.mapping.map(pos),
                  level ? state.schema.nodes.heading : state.schema.nodes.paragraph,
                  { level },
                );
              }
            }
            return false;
          });
          return tr.docChanged ? tr : null;
        },
      }),
    ];
  },
});

interface Span {
  from: number;
  start: number;
  end: number;
  to: number;
  tag: string;
  href?: string;
}

const cache = new WeakMap<ProseMirrorNode, { text: string; spans: Span[] }>();
const tags: Record<string, string> = {
  StrongEmphasis: "strong",
  Emphasis: "em",
  Strikethrough: "s",
  InlineCode: "code",
  Link: "a",
};

export function syntaxSpans(node: ProseMirrorNode) {
  const cached = cache.get(node);
  if (cached) return cached;
  const text = node.textBetween(0, node.content.size, "", (leaf) => (leaf.type.name === "hardBreak" ? "\n" : "\ufffc"));
  const spans: Span[] = [];
  if (node.attrs.markdownSource && /[*_~`[#\\.:>\n]/.test(text))
    markdownLanguage.parser.parse(text).iterate({
      enter({ name, from, to, node: syntax }) {
        if (
          name === "HeaderMark" &&
          syntax.parent?.name.startsWith("SetextHeading") &&
          syntax.parent.to === text.length
        ) {
          const line = text.lastIndexOf("\n", from);
          if (line >= 0)
            spans.push({ from: line, start: text.length, end: text.length, to: text.length, tag: "setext" });
        }
        if (name === "QuoteMark" && quote.test(text)) {
          const start = to + (/[ \t]/.test(text[to] ?? "") ? 1 : 0);
          spans.push({ from, start, end: start, to: start, tag: "quote" });
        }
        if (name === "HeaderMark" && (!from || from === quote.exec(text)?.[0].length)) {
          const start = to + (text[to] === " " ? 1 : 0);
          spans.push({ from, start, end: start, to: start, tag: "" });
        }
        if (name === "Escape") {
          spans.push({ from, start: from + 1, end: from + 1, to: from + 1, tag: "" });
        }
        if (name === "URL" && !["Link", "Image"].includes(syntax.parent?.name ?? "")) {
          const href = text.slice(from, to);
          if (isAllowedMarkdownLinkUri(href)) spans.push({ from, start: from, end: to, to, tag: "a", href });
        }
        const tag = tags[name];
        if (!tag) return;
        const start = syntax.firstChild!.to;
        let end = syntax.lastChild!.from;
        let href: string | undefined;
        if (name === "Link") {
          const closing = syntax.getChildren("LinkMark")[1];
          const url = syntax.getChild("URL");
          if (!closing || !url) return;
          href = text.slice(url.from, url.to).replace(/^<|>$/g, "");
          if (!isAllowedMarkdownLinkUri(href)) return;
          end = closing.from;
        }
        spans.push({ from, start, end, to, tag, href });
      },
    });
  const value = { text, spans };
  cache.set(node, value);
  return value;
}

/** A partial copy carries the matching delimiters even if only the formatted word was selected. */
export function copyInline(node: ProseMirrorNode, from: number, to: number) {
  const { text, spans } = syntaxSpans(node);
  if (from && (to === text.length || text[to] === "\n")) {
    const start = text.lastIndexOf("\n", from - 1) + 1;
    if (quote.exec(text.slice(start))?.[0].length === from - start) from = start;
  }
  if (!from && spans.some((s) => s.tag === "setext" && s.from === to)) to = text.length;
  let open = "",
    close = "";
  for (const span of spans) {
    if (from >= span.end || to <= span.start) continue;
    if (from >= span.start) open += text.slice(span.from, span.start);
    if (to <= span.end) close = text.slice(span.end, span.to) + close;
  }
  return open + serializeInline(node.content.cut(from, to).toJSON(), false, undefined, true) + close;
}

// Keep formatting and hidden source ranges mapped between edits. Cursor motion touches only the selected lines.
function decorations(doc: ProseMirrorNode, from = 0, to = doc.content.size) {
  const result: Decoration[] = [];
  doc.nodesBetween(from, to, (node, pos, parent, index) => {
    if (node.attrs.sourceItem) {
      const marker = itemMarker(node);
      if (!marker) result.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.unmarked }));
      else if (node.type.name === "listItem") {
        const number = parseInt(marker, 10);
        result.push(
          Decoration.node(
            pos,
            pos + node.nodeSize,
            Number.isNaN(number) ? { class: styles.bullet } : { class: styles.numbered, value: String(number) },
          ),
        );
      }
    }
    if (!node.isTextblock) return;
    const base = pos + 1;
    if (node.attrs.sourceFence) {
      decorateFence(node.textContent, base, result);
      return false;
    }
    const marker = parent?.attrs.sourceItem && !index && itemMarker(parent);
    if (marker) {
      result.push(
        Decoration.inline(base, base + marker.length, {
          class: styles.hidden,
          "data-md-token": parent?.type.name === "taskItem" ? "task" : "list",
        }),
      );
      if (parent?.attrs.checked && node.content.size > marker.length)
        result.push(Decoration.inline(base + marker.length, base + node.content.size, { class: styles.done }));
    }
    const { spans } = syntaxSpans(node);
    if (spans.some((s) => s.tag === "quote"))
      result.push(Decoration.node(pos, pos + node.nodeSize, { nodeName: "blockquote" }));
    for (const span of spans) {
      const attrs = { class: styles.hidden, "data-md-token": span.tag };
      if (span.start > span.from) result.push(Decoration.inline(base + span.from, base + span.start, attrs));
      if (span.end > span.start) {
        const style: Record<string, string> = { nodeName: span.tag };
        if (span.href) style.href = span.href;
        result.push(Decoration.inline(base + span.start, base + span.end, style));
      }
      if (span.to > span.end) result.push(Decoration.inline(base + span.end, base + span.to, attrs));
    }
    return false;
  });
  return result;
}
