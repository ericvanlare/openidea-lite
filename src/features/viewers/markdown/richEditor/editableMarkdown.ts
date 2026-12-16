import { markdownLanguage } from "@codemirror/lang-markdown";
import type { Node as ProseMirrorNode } from "@tiptap/pm/model";
import { Extension, type Command, type JSONContent } from "@tiptap/react";
import { Plugin, TextSelection } from "@tiptap/pm/state";
import { Decoration, DecorationSet } from "@tiptap/pm/view";
import styles from "./revealSyntax.module.css";
import { serializeBlock, serializeInline, taskSources } from "./markdownCodec";
import { isAllowedMarkdownLinkUri } from "./schema";
import { taskEditing, taskMarker, taskPrefix } from "./editableTasks";

/** Store the editable source in prose. TipTap still owns block structure and rich atom views. */
export function editableDoc(doc: JSONContent, blocks: string[]) {
  function visit(node: JSONContent, raw?: string) {
    if (node.type === "paragraph" || node.type === "heading") {
      if (node.type === "heading" && raw && !/^#{1,6}[ \t]/.test(raw)) {
        node.attrs = { ...node.attrs, markdownSource: false };
        return;
      }
      const children = node.content ?? [];
      const atom = (child: JSONContent) => child.type !== "text" && child.type !== "hardBreak";
      if (children.some(atom)) {
        const result: JSONContent[] = [];
        if (node.type === "heading") result.push({ type: "text", text: "#".repeat(node.attrs?.level ?? 1) + " " });
        let start = 0;
        for (let i = 0; i <= children.length; i++) {
          const child = children[i];
          if (child && !atom(child)) continue;
          if (i > start) result.push(...sourceLines(serializeInline(children.slice(start, i))));
          if (child) result.push(child);
          start = i + 1;
        }
        node.content = result;
        return;
      }
      node.content = sourceLines(raw ?? serializeBlock(node));
    } else if (node.type !== "codeBlock") {
      const first = node.content?.[0];
      const task = taskSources.get(node);
      node.content?.forEach((child, i) => visit(child, i === 0 ? task?.label : undefined));
      if (node.type === "taskItem" && first?.type === "paragraph") {
        const text = task?.marker ?? taskPrefix(node.attrs?.checked);
        first.content = [{ type: "text", text }, ...(first.content ?? [])];
        node.attrs = { ...node.attrs, sourceTask: true };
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
      { types: ["paragraph", "heading"], attributes: { markdownSource: { default: true, rendered: false } } },
      { types: ["taskItem"], attributes: { sourceTask: { default: false, rendered: false, keepOnSplit: false } } },
      { types: ["taskList"], attributes: { loose: { default: false, rendered: false } } },
    ];
  },
  addCommands() {
    return {
      toggleBold: () => toggleSyntax("bold", "strong", "**"),
      toggleItalic: () => toggleSyntax("italic", "em", "*"),
      toggleCode: () => toggleSyntax("code", "code", "`"),
      toggleStrike: () => toggleSyntax("strike", "s", "~~"),
    };
  },
  addKeyboardShortcuts() {
    return {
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
      taskEditing(this.editor),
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
            return mapped.remove(mapped.find(start, stop)).add(state.doc, decorations(state.doc, start, stop));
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
          // An ATX prefix belongs to the text. Editing it changes the existing heading in place.
          state.doc.nodesBetween(state.selection.from, state.selection.to, (node, pos, parent) => {
            if (!node.attrs.markdownSource || parent !== state.doc) return;
            const match = /^(#{1,6})[ \t]/.exec(node.firstChild?.text ?? "");
            const level = match?.[1]?.length;
            if (level !== node.attrs.level) {
              const previous = pos < old.doc.content.size ? old.doc.nodeAt(pos) : null;
              if (
                previous?.attrs.markdownSource &&
                previous.attrs.level !== node.attrs.level &&
                previous.content.eq(node.content)
              ) {
                const prefix = node.attrs.level ? "#".repeat(node.attrs.level) + " " : "";
                const start = tr.mapping.map(pos + 1);
                tr.insertText(prefix, start, start + (match?.[0].length ?? 0));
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
  if (node.attrs.markdownSource && /[*_~`[#\\.:]/.test(text))
    markdownLanguage.parser.parse(text).iterate({
      enter({ name, from, to, node: syntax }) {
        if (name === "HeaderMark" && !from) {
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
    if (node.attrs.sourceTask && !taskMarker(node.firstChild))
      result.push(Decoration.node(pos, pos + node.nodeSize, { class: styles.unmarked }));
    if (!node.isTextblock) return;
    const base = pos + 1;
    const task = parent?.attrs.sourceTask && !index && taskMarker(node);
    if (task) {
      result.push(Decoration.inline(base, base + task.length, { class: styles.hidden, "data-md-token": "task" }));
      if (parent?.attrs.checked && node.content.size > task.length)
        result.push(Decoration.inline(base + task.length, base + node.content.size, { class: styles.done }));
    }
    for (const span of syntaxSpans(node).spans) {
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
