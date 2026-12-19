/**
 * Bidirectional CommonMark + GFM Markdown <-> TipTap ProseMirror JSON codec.
 *
 * Strictly scoped to constructs that serialize cleanly to standard Markdown files:
 * - Blocks: paragraphs, ATX headings (H1–H6), bullet/ordered/task lists (nested),
 *   blockquotes, fenced code blocks (with language), horizontal rules, GFM pipe
 *   tables (single-paragraph cells + column alignment, no merged cells), display
 *   TeX math (`$$...$$`), and verbatim preserved raw blocks (YAML front matter,
 *   reference link definitions, raw HTML blocks).
 * - Inline: bold, italic, strikethrough, inline code, links, images (including
 *   an HTML `img` with a pixel width after resizing), inline TeX
 *   math (`$...$`), hard breaks. No underline, highlight, text color, or paragraph
 *   alignment.
 */
import { Marked, type Token, type Tokens } from "marked";
import type { JSONContent } from "@tiptap/react";
import { mathExtension } from "@/editor/lsp/markdownMath";
import { escapeHtml, sizedImageTokenizer, sizedImageWidth } from "../render";

export type TableAlign = "left" | "center" | "right" | null;

interface MarkSpec {
  type: "bold" | "italic" | "strike" | "code" | "link";
  attrs?: Record<string, unknown>;
}

interface MathToken extends Tokens.Generic {
  type: "blockMath" | "inlineMath";
  raw: string;
  text: string;
  display: boolean;
}

const FRONT_MATTER_RE = /^(---[ \t]*\r?\n[\s\S]*?\r?\n(?:---|\.\.\.)[ \t]*)(?:\r?\n|$)/;
const INLINE_BR_RE = /^<br\s*\/?>$/i;

const lexer = new Marked({ gfm: true, breaks: false, tokenizer: sizedImageTokenizer }).use(mathExtension());

/** Extracts leading YAML front matter if present, returning it verbatim alongside the body. */
function splitFrontMatter(source: string): { frontMatter: string | null; body: string } {
  const match = FRONT_MATTER_RE.exec(source);
  if (!match) return { frontMatter: null, body: source };
  const raw = match[1]!;
  // Validate that at least one YAML key-value line exists inside the block so a leading `---` HR isn't misread.
  const lines = raw.split(/\r?\n/).slice(1, -1);
  const hasField = lines.some((l) => /^[^\s#:-][^:]*?:/.test(l));
  if (!hasField) return { frontMatter: null, body: source };
  return { frontMatter: raw, body: source.slice(match[0].length) };
}

function makeTextNode(text: string, marks: readonly MarkSpec[]): JSONContent | null {
  if (!text) return null;
  return marks.length ? { type: "text", text, marks: marks.map((m) => ({ ...m })) } : { type: "text", text };
}

function sameMarks(a?: readonly MarkSpec[], b?: readonly MarkSpec[]): boolean {
  const la = a?.length ?? 0;
  const lb = b?.length ?? 0;
  if (la !== lb) return false;
  for (let i = 0; i < la; i++) {
    const ma = a![i]!;
    const mb = b![i]!;
    if (ma.type !== mb.type) return false;
    if (JSON.stringify(ma.attrs ?? null) !== JSON.stringify(mb.attrs ?? null)) return false;
  }
  return true;
}

function mergeAdjacentText(nodes: JSONContent[]): JSONContent[] {
  const out: JSONContent[] = [];
  for (const node of nodes) {
    const prev = out.at(-1);
    if (
      prev &&
      prev.type === "text" &&
      node.type === "text" &&
      sameMarks(prev.marks as MarkSpec[] | undefined, node.marks as MarkSpec[] | undefined)
    ) {
      prev.text = `${prev.text ?? ""}${node.text ?? ""}`;
    } else {
      out.push(node);
    }
  }
  return out;
}

function convertInlineTokens(tokens: readonly Token[] | undefined, marks: readonly MarkSpec[] = []): JSONContent[] {
  if (!tokens?.length) return [];
  const out: JSONContent[] = [];
  for (const token of tokens) {
    switch (token.type) {
      case "checkbox":
        // In a loose list marked puts the checkbox inside the first paragraph.
        break;
      case "text": {
        const t = token as Tokens.Text;
        if (t.tokens?.length) {
          out.push(...convertInlineTokens(t.tokens, marks));
        } else {
          const node = makeTextNode(t.text, marks);
          if (node) out.push(node);
        }
        break;
      }
      case "escape": {
        const node = makeTextNode((token as Tokens.Escape).text, marks);
        if (node) out.push(node);
        break;
      }
      case "strong": {
        const t = token as Tokens.Strong;
        const nextMarks = marks.some((m) => m.type === "bold") ? marks : [...marks, { type: "bold" as const }];
        out.push(...convertInlineTokens(t.tokens, nextMarks));
        break;
      }
      case "em": {
        const t = token as Tokens.Em;
        const nextMarks = marks.some((m) => m.type === "italic") ? marks : [...marks, { type: "italic" as const }];
        out.push(...convertInlineTokens(t.tokens, nextMarks));
        break;
      }
      case "del": {
        const t = token as Tokens.Del;
        const nextMarks = marks.some((m) => m.type === "strike") ? marks : [...marks, { type: "strike" as const }];
        out.push(...convertInlineTokens(t.tokens, nextMarks));
        break;
      }
      case "codespan": {
        const t = token as Tokens.Codespan;
        const nextMarks = marks.some((m) => m.type === "code") ? marks : [...marks, { type: "code" as const }];
        const node = makeTextNode(t.text, nextMarks);
        if (node) out.push(node);
        break;
      }
      case "link": {
        const t = token as Tokens.Link;
        const linkMark: MarkSpec = {
          type: "link",
          attrs: { href: t.href, ...(t.title ? { title: t.title } : {}) },
        };
        const nextMarks = [...marks.filter((m) => m.type !== "link"), linkMark];
        const children = t.tokens?.length ? convertInlineTokens(t.tokens, nextMarks) : [];
        if (children.length) {
          out.push(...children);
        } else {
          const fallback = makeTextNode(t.text || t.href, nextMarks);
          if (fallback) out.push(fallback);
        }
        break;
      }
      case "image": {
        const t = token as Tokens.Image;
        const imageNode: JSONContent = {
          type: "markdownImage",
          attrs: {
            src: t.href ?? "",
            alt: t.text ?? "",
            title: t.title ?? null,
          },
          ...(marks.length ? { marks: marks.map((m) => ({ ...m })) } : {}),
        };
        out.push(imageNode);
        break;
      }
      case "inlineMath": {
        const t = token as MathToken;
        out.push({
          type: "inlineMath",
          attrs: { tex: t.text },
        });
        break;
      }
      case "br": {
        out.push({ type: "hardBreak" });
        break;
      }
      case "html": {
        const raw = (token as Tokens.HTML).raw ?? (token as Tokens.HTML).text ?? "";
        const width = sizedImageWidth(raw);
        if (width !== null) {
          // A template decodes entities without fetching the image. Only the
          // regular image NodeView may resolve the source or request consent.
          const template = document.createElement("template");
          template.innerHTML = raw;
          const img = template.content.firstElementChild!;
          out.push({
            type: "markdownImage",
            attrs: {
              src: img.getAttribute("src"),
              alt: img.getAttribute("alt"),
              title: img.getAttribute("title"),
              width,
            },
            ...(marks.length ? { marks: marks.map((m) => ({ ...m })) } : {}),
          });
        } else if (INLINE_BR_RE.test(raw.trim())) {
          out.push({ type: "hardBreak" });
        } else {
          const node = makeTextNode(raw, marks);
          if (node) out.push(node);
        }
        break;
      }
      default: {
        const fallbackText = "text" in token && typeof token.text === "string" ? token.text : token.raw;
        const node = makeTextNode(fallbackText, marks);
        if (node) out.push(node);
        break;
      }
    }
  }
  return mergeAdjacentText(out);
}

function paragraphFromInline(inline: JSONContent[]): JSONContent {
  return inline.length ? { type: "paragraph", content: inline } : { type: "paragraph" };
}

function convertListItemBlocks(item: Tokens.ListItem): JSONContent[] {
  const blocks: JSONContent[] = [];
  let pendingInline: JSONContent[] = [];

  const flushInline = () => {
    if (!pendingInline.length) return;
    // Strip trailing newline left by tight list items before a nested list.
    const last = pendingInline.at(-1);
    if (last?.type === "text" && last.text?.endsWith("\n")) {
      last.text = last.text.replace(/\n+$/, "");
      if (!last.text) pendingInline.pop();
    }
    if (pendingInline.length) blocks.push(paragraphFromInline(mergeAdjacentText(pendingInline)));
    pendingInline = [];
  };

  for (const token of item.tokens) {
    if (token.type === "checkbox" || token.type === "space") continue;
    if (token.type === "text") {
      const t = token as Tokens.Text;
      pendingInline.push(...(t.tokens?.length ? convertInlineTokens(t.tokens) : convertInlineTokens([t])));
      continue;
    }
    flushInline();
    blocks.push(...convertBlockToken(token));
  }
  flushInline();
  return blocks.length ? blocks : [{ type: "paragraph" }];
}

// Keep original spelling available for editable lists without changing the rich editor schema.
export const listSources = new WeakMap<JSONContent, { marker?: string; label?: string }>();

export const codeSources = new WeakMap<JSONContent, string>();

function convertListToken(list: Tokens.List): JSONContent[] {
  const out: JSONContent[] = [];
  let runKind: "task" | "ordered" | "bullet" | null = null;
  let runItems: JSONContent[] = [];
  let orderedStart = typeof list.start === "number" ? list.start : 1;
  let consumedOrdered = 0;

  const flushRun = () => {
    if (!runKind || !runItems.length) return;
    if (runKind === "task") {
      out.push({ type: "taskList", content: runItems });
    } else if (runKind === "ordered") {
      out.push({
        type: "orderedList",
        attrs: { start: orderedStart },
        content: runItems,
      });
      orderedStart += consumedOrdered;
      consumedOrdered = 0;
    } else {
      out.push({ type: "bulletList", content: runItems });
    }
    if (list.loose) {
      const node = out.at(-1)!;
      node.attrs = { ...node.attrs, loose: true };
    }
    runKind = null;
    runItems = [];
  };

  for (const item of list.items) {
    // A just-created empty task can lose its trailing space on save. Marked
    // otherwise reopens it as an ordinary bullet with literal escaped brackets.
    const emptyTask = !list.ordered && /^[-+*][ \t]+\[([ xX])\]\s*$/.exec(item.raw.trimStart());
    const kind: "task" | "ordered" | "bullet" = item.task || emptyTask ? "task" : list.ordered ? "ordered" : "bullet";
    if (runKind !== null && runKind !== kind) flushRun();
    runKind = kind;
    const content = emptyTask ? [{ type: "paragraph" }] : convertListItemBlocks(item);
    if (kind === "task") {
      const task = {
        type: "taskItem",
        attrs: { checked: emptyTask ? emptyTask[1] !== " " : Boolean(item.checked) },
        content,
      };
      const [checkbox, label] = item.tokens;
      listSources.set(task, {
        marker: item.raw.trimStart().match(/^[-+*][ \t]+\[[ xX]\](?:[ \t]+|(?=\n|$))/)?.[0],
        // The label token includes continuation lines, excluding any nested blocks.
        label:
          checkbox?.type === "checkbox" && label?.type === "text"
            ? label.text
            : checkbox?.type === "paragraph"
              ? checkbox.text.replace(/^\[[ xX]\][ \t]+/, "")
              : undefined,
      });
      runItems.push(task);
    } else {
      if (kind === "ordered") consumedOrdered++;
      const entry = { type: "listItem", content };
      const label = item.tokens[0];
      listSources.set(entry, {
        marker: item.raw.trimStart().match(/^(?:[-+*]|\d{1,9}[.)])(?:[ \t]+|(?=\n|$))/)?.[0],
        label: label?.type === "text" || label?.type === "paragraph" ? label.text : undefined,
      });
      runItems.push(entry);
    }
  }
  flushRun();
  return out;
}

function convertTableToken(table: Tokens.Table): JSONContent {
  const colCount = Math.max(table.header.length, table.align.length);
  const alignOf = (col: number): TableAlign => table.align[col] ?? null;

  const headerCells: JSONContent[] = Array.from({ length: colCount }, (_, col) => {
    const cell = table.header[col];
    const inline = cell ? convertInlineTokens(cell.tokens) : [];
    return {
      type: "tableHeader",
      attrs: { align: alignOf(col) },
      content: [paragraphFromInline(inline)],
    };
  });

  const rows: JSONContent[] = [{ type: "tableRow", content: headerCells }];
  for (const row of table.rows) {
    const cells: JSONContent[] = Array.from({ length: colCount }, (_, col) => {
      const cell = row[col];
      const inline = cell ? convertInlineTokens(cell.tokens) : [];
      return {
        type: "tableCell",
        attrs: { align: alignOf(col) },
        content: [paragraphFromInline(inline)],
      };
    });
    rows.push({ type: "tableRow", content: cells });
  }

  return { type: "table", content: rows };
}

function convertBlockToken(token: Token): JSONContent[] {
  switch (token.type) {
    case "space":
      return [];
    case "heading": {
      const t = token as Tokens.Heading;
      const level = Math.max(1, Math.min(6, t.depth));
      const inline = convertInlineTokens(t.tokens);
      return [{ type: "heading", attrs: { level }, ...(inline.length ? { content: inline } : {}) }];
    }
    case "paragraph": {
      const t = token as Tokens.Paragraph;
      return [paragraphFromInline(convertInlineTokens(t.tokens))];
    }
    case "blockquote": {
      const t = token as Tokens.Blockquote;
      const inner = t.tokens.flatMap(convertBlockToken);
      return [{ type: "blockquote", content: inner.length ? inner : [{ type: "paragraph" }] }];
    }
    case "list":
      return convertListToken(token as Tokens.List);
    case "code": {
      const t = token as Tokens.Code;
      const language = t.lang?.trim() ?? "";
      const code = {
        type: "codeBlock",
        attrs: { language: language || null },
        ...(t.text ? { content: [{ type: "text", text: t.text }] } : {}),
      };
      codeSources.set(code, t.raw.replace(/\n+$/, ""));
      return [code];
    }
    case "hr":
      return [{ type: "horizontalRule" }];
    case "table":
      return [convertTableToken(token as Tokens.Table)];
    case "blockMath": {
      const t = token as MathToken;
      return [{ type: "blockMath", attrs: { tex: t.text.trim() } }];
    }
    case "html":
    case "def": {
      const raw = token.raw.replace(/\n+$/, "");
      if (!raw.trim()) return [];
      return [{ type: "markdownRawBlock", attrs: { raw, kind: token.type === "def" ? "reference" : "html" } }];
    }
    default: {
      const raw = token.raw.replace(/\n+$/, "");
      if (!raw.trim()) return [];
      return [{ type: "markdownRawBlock", attrs: { raw, kind: "raw" } }];
    }
  }
}

/** Parses CommonMark + GFM, optionally recording the source of each single-node block. */
export function markdownToTipTapDoc(source: string, sourceBlocks?: string[]): JSONContent {
  const normalized = source.replace(/\r\n/g, "\n");
  const { frontMatter, body } = splitFrontMatter(normalized);
  const content: JSONContent[] = [];

  if (frontMatter) {
    sourceBlocks?.push(frontMatter);
    content.push({
      type: "markdownRawBlock",
      attrs: { raw: frontMatter, kind: "frontmatter" },
    });
  }

  const tokens = lexer.lexer(body);
  for (const token of tokens) {
    const nodes = convertBlockToken(token);
    // A mixed task/bullet list produces separate runs. Record each run to keep the
    // original gap between them when editing a label or marker.
    if (sourceBlocks && nodes.length > 1 && token.type === "list") {
      let item = 0;
      for (const [i, node] of nodes.entries()) {
        const end = item + (node.content?.length ?? 0);
        sourceBlocks[content.length + i] = (token as Tokens.List).items
          .slice(item, end)
          .map((entry) => entry.raw)
          .join("")
          .replace(/\n+$/, "");
        item = end;
      }
    }
    if (sourceBlocks && nodes.length === 1) sourceBlocks[content.length] = token.raw.replace(/\n+$/, "");
    content.push(...nodes);
  }

  if (!content.length) {
    content.push({ type: "paragraph" });
  }
  return { type: "doc", content };
}

// ---------------------------------------------------------------------------
// TipTap JSON -> CommonMark + GFM Markdown serializer
// ---------------------------------------------------------------------------

function formatInlineCode(text: string): string {
  let maxRun = 0;
  for (const match of text.matchAll(/`+/g)) {
    if (match[0].length > maxRun) maxRun = match[0].length;
  }
  const fence = "`".repeat(maxRun + 1);
  const needsPad =
    text.startsWith("`") || text.endsWith("`") || (text.startsWith(" ") && text.endsWith(" ") && /\S/.test(text));
  return needsPad ? `${fence} ${text} ${fence}` : `${fence}${text}${fence}`;
}

function formatDestination(url: string): string {
  const trimmed = url.trim();
  if (!trimmed) return "";
  if (/[\s()]/.test(trimmed)) return `<${trimmed}>`;
  return trimmed;
}

function formatTitle(title: string | null | undefined): string {
  if (!title) return "";
  return ` "${title.replace(/\\/g, "\\\\").replace(/"/g, '\\"')}"`;
}

function imageAttribute(value: string): string {
  // Keep links, GFM table cells and line breaks outside the tag intact.
  return escapeHtml(value).replace(/[\\[\]|\r\n]/g, (c) => `&#${c.charCodeAt(0)};`);
}

function formatImage(node: JSONContent): string {
  const src = String(node.attrs?.src ?? "");
  const alt = String(node.attrs?.alt ?? "");
  const title = typeof node.attrs?.title === "string" ? node.attrs.title : null;
  const width = node.attrs?.width;
  if (Number.isSafeInteger(width) && width > 0) {
    const tooltip = title === null ? "" : ` title="${imageAttribute(title)}"`;
    return `<img src="${imageAttribute(src)}" alt="${imageAttribute(alt)}"${tooltip} width="${width}">`;
  }
  return `![${alt.replace(/([\\[\]])/g, "\\$1")}](${formatDestination(src)}${formatTitle(title)})`;
}

function escapeMarkdownText(text: string): string {
  // An example typed as prose must not turn into a real image on reload.
  return text.replace(/[\\*_~`[\]<]/g, (c, offset: number) =>
    c === "<" && sizedImageWidth(text.slice(offset)) === null ? c : `\\${c}`,
  );
}

/**
 * Escapes line-leading CommonMark/GFM block markers in serialized paragraph text so
 * plain prose like `> note`, `# tag`, `- item`, `1. item`, `---`, `<div>`, `$$`, or
 * four leading spaces cannot re-parse as a different block on reload.
 */
function escapeParagraphLineStart(line: string): string {
  if (sizedImageWidth(line) !== null) return line;
  if (/^(?: {4}| {0,3}\t)/.test(line)) {
    return line[0] === "\t" ? `&#9;${line.slice(1)}` : `&#32;${line.slice(1)}`;
  }
  return line
    .replace(/^([ ]{0,3})(#{1,6})(?=[ \t]|$)/, "$1\\$2")
    .replace(/^([ ]{0,3})>/, "$1\\>")
    .replace(/^([ ]{0,3})-(?=[ \t]|$)/, "$1\\-")
    .replace(/^([ ]{0,3})(-[ \t-]*)$/, "$1\\$2")
    .replace(/^([ ]{0,3})\+(?=[ \t]|$)/, "$1\\+")
    .replace(/^([ ]{0,3})(=+[ \t]*)$/, "$1\\$2")
    .replace(/^([ ]{0,3})(\d{1,9})([.)])(?=[ \t]|$)/, "$1$2\\$3")
    .replace(/^([ ]{0,3})</, "$1\\<")
    .replace(/^([ ]{0,3})\$\$/, "$1\\$\\$")
    .replace(/^([ ]{0,3})\|/, "$1\\|")
    .replace(/^([ ]{0,3}):(?=-)/, "$1\\:");
}

function escapeParagraphBlockStarts(text: string): string {
  if (!text) return text;
  return text.split("\n").map(escapeParagraphLineStart).join("\n");
}

function escapeTableCellPipes(text: string): string {
  let out = "";
  for (let i = 0; i < text.length; i++) {
    const ch = text[i]!;
    if (ch === "\\" && i + 1 < text.length) {
      out += ch + text[i + 1]!;
      i++;
      continue;
    }
    out += ch === "|" ? "\\|" : ch;
  }
  return out;
}

/** One delimiter pair per run, even when nested formatting splits it into several text nodes. */
export function inlineDelimiters(nodes: readonly JSONContent[], original?: string) {
  const edges = nodes.map(() => ({ open: "", close: "" }));
  // Collect the ends in reverse so an outer mark opens first, independent of schema order.
  type Run = { end: number; open: string; close: string };
  const spans: Run[][] = nodes.map(() => []);
  for (let i = nodes.length - 1; i >= 0; i--) {
    const node = nodes[i]!;
    for (const mark of node.marks ?? []) {
      if (node.type !== "text" && !(node.type === "markdownImage" && mark.type === "link")) continue;
      let open: string;
      let close: string;
      switch (mark.type) {
        case "bold":
          open = close = "**";
          break;
        case "italic":
          open = close = "*";
          break;
        case "strike":
          open = close = "~~";
          break;
        case "code": {
          const text = node.text ?? "";
          const code = formatInlineCode(text);
          const pad = (code.length - text.length) / 2;
          edges[i]!.open = code.slice(0, pad);
          edges[i]!.close = code.slice(-pad);
          continue;
        }
        case "link": {
          open = "[";
          const href = formatDestination(String(mark.attrs?.href ?? ""));
          close = `](${href}${formatTitle(mark.attrs?.title)})`;
          break;
        }
        default:
          continue;
      }
      const next = spans[i + 1]?.find((run) => run.close === close);
      spans[i]!.push(next ?? { open, close, end: i });
    }
  }
  const active: Run[] = [];
  for (const [i, here] of spans.entries()) {
    // Split crossing marks at the outer boundary.
    let keep = 0;
    while (keep < active.length && active[keep]!.end >= i) keep++;
    active.length = keep;
    let opening = "";
    for (const run of here.sort((a, b) => b.end - a.end)) {
      if (active.includes(run)) continue;
      const end = Math.min(run.end, ...active.map((outer) => outer.end));
      opening += run.open;
      edges[end]!.close = run.close + edges[end]!.close;
      active.push(run);
    }
    edges[i]!.open = opening + edges[i]!.open;
  }
  // TipTap stores emphasis semantically. Retain unambiguous alternate spellings on existing text.
  if (original?.includes("_")) {
    let cursor = 0;
    for (const [i, node] of nodes.entries()) {
      if (!node.text) continue;
      const start = original.indexOf(node.text, cursor);
      if (start < 0) continue;
      cursor = start + node.text.length;
      const edge = edges[i]!;
      if (edge.open !== edge.close || !/^\*{1,3}$/.test(edge.open)) continue;
      const alt = "_".repeat(edge.open.length);
      if (original.slice(start - alt.length, start) === alt && original.startsWith(alt, cursor))
        edge.open = edge.close = alt;
    }
  }
  return edges;
}

export function serializeInline(
  nodes: readonly JSONContent[] | undefined,
  inTableCell = false,
  original?: string,
  literal = false,
): string {
  if (!nodes?.length) return "";
  let out = "";
  const edges = inlineDelimiters(nodes, original);
  for (const [i, node] of nodes.entries()) {
    out += edges[i]!.open;
    switch (node.type) {
      case "text": {
        const raw = node.text ?? "";
        const marks = (node.marks as MarkSpec[] | undefined) ?? [];
        const hasCode = marks.some((m) => m.type === "code");
        const content = hasCode || literal ? raw : escapeMarkdownText(raw);
        out += content;
        break;
      }
      case "hardBreak": {
        out += inTableCell ? "<br>" : literal ? "\n" : "  \n";
        break;
      }
      case "markdownImage": {
        out += formatImage(node);
        break;
      }
      case "inlineMath": {
        const tex = String(node.attrs?.tex ?? "").trim();
        if (tex) out += `$${tex}$`;
        break;
      }
      default:
        break;
    }
    out += edges[i]!.close;
  }
  return inTableCell ? escapeTableCellPipes(out.replace(/\r?\n/g, "<br>")) : out;
}

function serializeCodeBlock(node: JSONContent): string {
  const lang = typeof node.attrs?.language === "string" ? node.attrs.language.trim() : "";
  const text = (node.content ?? []).map((c) => c.text ?? "").join("");
  let maxBackticks = 2;
  for (const match of text.matchAll(/`{3,}/g)) {
    if (match[0].length > maxBackticks) maxBackticks = match[0].length;
  }
  const fence = "`".repeat(maxBackticks + 1);
  return `${fence}${lang}\n${text}\n${fence}`;
}

function serializeListItem(item: JSONContent, marker: string): string {
  // Indent continuation lines by the current prefix, excluding the checkbox.
  const prefix = item.attrs?.sourceItem
    ? item.content?.[0]?.content?.[0]?.text?.match(/^(?:[-+*]|\d{1,9}[.)])[ \t]+/)?.[0]
    : undefined;
  const indent = " ".repeat(prefix?.length ?? (item.attrs?.sourceItem ? 2 : marker.length));
  if (item.attrs?.sourceItem) marker = "";
  const blocks = item.content ?? [{ type: "paragraph" }];
  const rendered: string[] = [];

  for (let i = 0; i < blocks.length; i++) {
    const child = blocks[i]!;
    const blockMd = serializeBlock(child);
    if (i === 0) {
      const lines = blockMd.split("\n");
      rendered.push(
        lines.map((line, idx) => (idx === 0 ? `${marker}${line}` : line ? `${indent}${line}` : "")).join("\n"),
      );
    } else {
      const lines = blockMd.split("\n");
      const indented = lines.map((line) => (line ? `${indent}${line}` : "")).join("\n");
      const isNestedList = child.type === "bulletList" || child.type === "orderedList" || child.type === "taskList";
      rendered.push(isNestedList ? `\n${indented}` : `\n\n${indented}`);
    }
  }
  return rendered.join("");
}

function delimiterForAlign(align: TableAlign): string {
  switch (align) {
    case "left":
      return ":---";
    case "center":
      return ":---:";
    case "right":
      return "---:";
    default:
      return "---";
  }
}

function serializeTable(node: JSONContent): string {
  const rows = node.content ?? [];
  if (!rows.length) return "";
  const colCount = Math.max(...rows.map((r) => r.content?.length ?? 0), 1);
  const alignments: TableAlign[] = Array.from({ length: colCount }, (_, col) => {
    const firstCell = rows[0]?.content?.[col];
    const align = firstCell?.attrs?.align;
    return align === "left" || align === "center" || align === "right" ? align : null;
  });

  const formatRow = (row: JSONContent): string => {
    const cells = Array.from({ length: colCount }, (_, col) => {
      const cell = row.content?.[col];
      const para = cell?.content?.[0];
      const text = para ? serializeInline(para.content, true, undefined, para.attrs?.markdownSource).trim() : "";
      return ` ${text} `;
    });
    return `|${cells.join("|")}|`;
  };

  const out: string[] = [];
  out.push(formatRow(rows[0]!));
  out.push(`|${alignments.map((a) => ` ${delimiterForAlign(a)} `).join("|")}|`);
  for (let i = 1; i < rows.length; i++) {
    out.push(formatRow(rows[i]!));
  }
  return out.join("\n");
}

export function serializeBlock(node: JSONContent, original?: string): string {
  if (node.attrs?.markdownSource) return serializeInline(node.content, false, undefined, true);
  switch (node.type) {
    case "paragraph":
      return escapeParagraphBlockStarts(serializeInline(node.content, false, original));
    case "heading": {
      const level = Math.max(1, Math.min(6, Number(node.attrs?.level ?? 1)));
      const text = serializeInline(node.content, false, original);
      return `${"#".repeat(level)} ${text}`.trimEnd();
    }
    case "blockquote": {
      const inner = (node.content ?? []).map((child) => serializeBlock(child)).join("\n\n");
      return inner
        .split("\n")
        .map((line) => (line ? `> ${line}` : ">"))
        .join("\n");
    }
    case "bulletList": {
      return (node.content ?? []).map((item) => serializeListItem(item, "- ")).join(node.attrs?.loose ? "\n\n" : "\n");
    }
    case "orderedList": {
      const start = typeof node.attrs?.start === "number" ? node.attrs.start : 1;
      return (node.content ?? [])
        .map((item, idx) => serializeListItem(item, `${start + idx}. `))
        .join(node.attrs?.loose ? "\n\n" : "\n");
    }
    case "taskList": {
      return (node.content ?? [])
        .map((item) => serializeListItem(item, item.attrs?.checked ? "- [x] " : "- [ ] "))
        .join(node.attrs?.loose ? "\n\n" : "\n");
    }
    case "codeBlock":
      if (node.attrs?.sourceFence) return (node.content ?? []).map((child) => child.text ?? "").join("");
      return serializeCodeBlock(node);
    case "horizontalRule":
      return "---";
    case "table":
      return serializeTable(node);
    case "blockMath": {
      const tex = String(node.attrs?.tex ?? "").trim();
      return `$$\n${tex}\n$$`;
    }
    case "markdownRawBlock":
      return String(node.attrs?.raw ?? "");
    default:
      return serializeInline(node.content);
  }
}

/** Keep literal commands intact when escaping them would not change how they parse. */
function serializeDraftBlock(block: JSONContent): string {
  const markdown = serializeBlock(block);
  const only = block.type === "paragraph" && block.content?.length === 1 ? block.content[0] : undefined;
  if (!only?.text || only.marks?.length || only.text === markdown) return markdown;
  const parsed = markdownToTipTapDoc(only.text).content;
  return parsed?.length === 1 && serializeBlock(parsed[0]!) === markdown ? only.text : markdown;
}

/** Keep the precise whitespace around draft blocks while editing their contents in place. */
export function draftSpacing(source: string, blocks: string[], doc: JSONContent) {
  const types = doc.content?.map((block) => block.type) ?? [];
  if (blocks.length !== types.length) return;
  const gaps: string[] = [];
  let offset = 0;
  for (const block of blocks) {
    if (!block) return;
    const start = source.indexOf(block, offset);
    if (start < 0 || source.slice(offset, start).trim()) return;
    gaps.push(source.slice(offset, start));
    offset = start + block.length;
  }
  const end = source.slice(offset);
  if (end.trim()) return;
  return { types, gaps, end };
}

/** Reuse unchanged blocks and preserve original gaps when the block structure is stable. */
export function tipTapDocToMarkdown(
  doc: JSONContent,
  trailingNewline = true,
  originalBlock?: (index: number, block: JSONContent) => string | undefined,
  spacing?: ReturnType<typeof draftSpacing>,
): string {
  const blocks = doc.content ?? [];
  if (blocks.length === 1 && blocks[0]?.type === "paragraph" && !blocks[0].content?.length) {
    return "";
  }
  const rendered = blocks.map((block, i) =>
    originalBlock ? (originalBlock(i, block) ?? serializeDraftBlock(block)) : serializeBlock(block),
  );
  if (spacing && blocks.length === spacing.types.length && blocks.every((b, i) => b.type === spacing.types[i])) {
    return rendered.map((block, i) => spacing.gaps[i]! + block).join("") + spacing.end;
  }
  const body = rendered.join("\n\n");
  if (!body) return "";
  return trailingNewline ? `${body}\n` : body;
}

/** Computes the minimal UTF-16 replacement range turning `prev` into `next`, or `null` when equal. */
export function minimalTextDiff(prev: string, next: string): { from: number; to: number; insert: string } | null {
  if (prev === next) return null;
  let from = 0;
  const maxPrefix = Math.min(prev.length, next.length);
  while (from < maxPrefix && prev.charCodeAt(from) === next.charCodeAt(from)) from++;

  let prevEnd = prev.length;
  let nextEnd = next.length;
  while (prevEnd > from && nextEnd > from && prev.charCodeAt(prevEnd - 1) === next.charCodeAt(nextEnd - 1)) {
    prevEnd--;
    nextEnd--;
  }
  return { from, to: prevEnd, insert: next.slice(from, nextEnd) };
}
