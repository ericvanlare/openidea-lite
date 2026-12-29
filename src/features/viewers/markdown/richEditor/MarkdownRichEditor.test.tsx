import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { EditorState } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { Editor } from "@tiptap/react";
import type { Settings } from "@/bindings";
import { _addEditor, _removeEditor, type TextEditorHandle } from "@/editor/api";
import { useProject } from "@/platform/project";
import { imageUrl } from "../../previewImages";
import { SELECTION_MATCH_HIGHLIGHT } from "../highlight";
import { useLiveMarkdown } from "../live";
import { renderMermaidSvg } from "../mermaid";
import { PREVIEW_SOURCE_EDIT_DELAY } from "../previewTasks";
import { MarkdownRichEditor } from "./MarkdownRichEditor";

vi.mock("../mermaid", () => ({
  renderMermaidSvg: vi.fn(async (src: string) => ({
    svg: `<svg data-test-mermaid="1"><text>${src.trim()}</text></svg>`,
  })),
}));

vi.mock("../../previewImages", () => ({
  imageUrl: vi.fn(),
}));

const PATH = "/project/docs/guide.md";
const handles: TextEditorHandle[] = [];

function mountBackedEditor(initialDoc: string, readOnly = false) {
  const host = document.createElement("div");
  document.body.append(host);
  const view = new EditorView({
    state: EditorState.create({
      doc: initialDoc,
      extensions: [EditorState.readOnly.of(readOnly)],
    }),
    parent: host,
  });
  const handle: TextEditorHandle = {
    view,
    ctx: { doc: 1, path: PATH, language: "markdown", uiMode: "Markdown", readOnly },
    tabId: "tab-1",
  };
  _addEditor(handle);
  handles.push(handle);
  useLiveMarkdown.setState({
    [PATH]: {
      text: view.state.doc,
      topLine: 0,
      sourceAtEnd: false,
      scrollSeq: 0,
      fontZoom: 0,
      caretLine: 0,
      caretSeq: 0,
      previewTop: 0,
    },
  });
  const rendered = render(<MarkdownRichEditor path={PATH} filePath={PATH} tabId="tab-1" />);
  return { view, rendered };
}

afterEach(() => {
  cleanup();
  while (handles.length) {
    const h = handles.pop()!;
    _removeEditor(h);
    const parent = h.view.dom.parentElement;
    h.view.destroy();
    parent?.remove();
  }
  useLiveMarkdown.setState({}, true);
  useProject.setState({ settings: null });
  window.getSelection()?.removeAllRanges();
  vi.clearAllMocks();
  vi.useRealTimers();
});

describe("MarkdownRichEditor (TipTap strictly-Markdown WYSIWYG)", () => {
  it("accepts the first edit in a loaded empty file", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const { view } = mountBackedEditor("");
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      editor.commands.insertContent("First line");
    });
    expect(view.state.doc.toString()).toBe("First line\n");
  });

  it("keeps actual delimiters editable at the beginning of a link and a task", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "[Walk](https://example.org)\n\n- [x] **Pack** bags\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const { editor } = prose;
    expect(prose.querySelector("a")?.getAttribute("href")).toBe("https://example.org");
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("A ", 1));
    });
    expect(view.state.doc.toString()).toBe("A " + md);
    let start = 0;
    editor.state.doc.descendants((n, p) => {
      if (n.text?.includes("**Pack")) start = p + n.text.indexOf("**Pack");
    });
    expect(start).toBeGreaterThan(0);
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("First ", start));
    });
    expect(view.state.doc.toString()).toBe("A " + md.replace("**Pack", "First **Pack"));
    expect(prose.querySelector("strong")?.textContent).toBe("Pack");
    expect(prose.querySelector("input[type=checkbox]")).toBeChecked();
  });

  it.each([
    ["* [X] __Parent__\n  * [ ] **Child**\n* [ ] Next\n", 1],
    ["- [ ] First\n  second line\n  third **line**\n- [ ] Next\n", 0],
    ["- [ ] First\n\n  Another paragraph\n\n- [ ] Next\n", 0],
    ["- [x] Done\n- [ ]\n- [ ] Next\n", 1],
  ] as const)("preserves the rest of the list when toggling a task in %s", (md, index) => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const check = prose.querySelectorAll("input[type=checkbox]")[index]!;
    fireEvent.click(check);
    expect(check).toBeChecked();
    expect(view.state.doc.toString()).toBe(md.replace("[ ]", "[x]"));
    act(() => {
      prose.editor.commands.undo();
    });
    expect(check).not.toBeChecked();
    expect(view.state.doc.toString()).toBe(md);
  });

  it("copies the full task from its visible label and replaces it without nesting or losing children", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "- [x] Parent\n  - [ ] Child\n- [ ] Next\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      prose.editor.commands.setTextSelection({ from: 9, to: 15 });
    });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn(), getData: () => "- [ ] Updated" };
    fireEvent.copy(prose, { clipboardData });
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", "- [x] Parent");
    fireEvent.paste(prose, { clipboardData });
    expect(view.state.doc.toString()).toBe(md.replace("[x] Parent", "[ ] Updated"));
    expect(prose.querySelector("input")).not.toBeChecked();
    act(() => {
      prose.editor.commands.undo();
    });
    expect(view.state.doc.toString()).toBe(md);
  });

  it("round-trips a selection ending inside the next checklist label", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "- [x] First\n- [ ] Last\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      prose.editor.commands.setTextSelection({ from: 3, to: 25 });
    });
    const data = new Map<string, string>();
    const clipboardData = {
      clearData: () => data.clear(),
      getData: (key: string) => data.get(key) ?? "",
      setData: (key: string, value: string) => data.set(key, value),
    };
    fireEvent.copy(prose, { clipboardData });
    expect(data.get("text/plain")).toBe("- [x] First\n- [ ] L");
    fireEvent.paste(prose, { clipboardData });
    expect(view.state.doc.toString()).toBe(md);
    expect(prose.querySelectorAll("input")).toHaveLength(2);
    expect(prose.editor.state.selection.head).toBe(25);
  });

  it("leaves an incomplete task marker editable, including undo, and respects read-only mode", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "- [x] Pack\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      prose.editor.view.dispatch(prose.editor.state.tr.delete(3, 9));
    });
    expect(view.state.doc.toString()).toBe("Pack\n");
    act(() => {
      prose.editor.commands.undo();
    });
    expect(view.state.doc.toString()).toBe(md);
    act(() => {
      prose.editor.setEditable(false);
    });
    fireEvent.click(prose.querySelector("input")!);
    expect(view.state.doc.toString()).toBe(md);
    expect(prose.querySelector("input")).toBeChecked();
  });

  it("keeps mixed bullets and tasks together and copies the prefix from a rendered label", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "- [ ] Plan\n- __Read__\n- [x] Done\n";
    const { view } = mountBackedEditor(md);
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const start = editor.state.doc.firstChild!.nodeSize + 3;
    act(() => {
      editor.commands.setTextSelection({ from: start + 2, to: start + 10 });
    });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    fireEvent.copy(editor.view.dom, { clipboardData });
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", "- __Read__");
    act(() => {
      editor.view.dispatch(editor.state.tr.delete(start, start + 2));
    });
    expect(view.state.doc.toString()).toBe(md.replace("- __", "__"));
    act(() => {
      editor.commands.undo();
    });
    expect(view.state.doc.toString()).toBe(md);
  });

  it("preserves longer backtick fences with inner fences, and copies just the selected code", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "````md title\n```\ncode\n```\n`````\n\nTail\n";
    const { view } = mountBackedEditor(md);
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const start = 1 + md.indexOf("code");
    act(() => {
      editor.commands.setTextSelection({ from: start, to: start + 4 });
    });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    fireEvent.copy(editor.view.dom, { clipboardData });
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", "code");
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("example"));
    });
    expect(view.state.doc.toString()).toBe(md.replace("code", "example"));
    act(() => {
      editor.commands.undo();
    });
    expect(view.state.doc.toString()).toBe(md);
  });

  it("renders only the body of editable Mermaid fences and respects language edits", async () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "~~~mermaid\ngraph LR\nA-->B\n~~~\n";
    const { view, rendered } = mountBackedEditor(md);
    await waitFor(() =>
      expect(rendered.container.querySelector("[data-test-mermaid]")?.textContent).toBe("graph LR\nA-->B"),
    );
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      editor.view.dispatch(editor.state.tr.insertText("js", 4, 11));
    });
    expect(view.state.doc.toString()).toBe(md.replace("mermaid", "js"));
    await waitFor(() => expect(rendered.container.querySelector("[data-test-mermaid]")).toBeNull());
  });

  it("toggles a real fence through the formatting command", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const { view } = mountBackedEditor("Example\n");
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      editor.commands.toggleCodeBlock({ language: "js" });
    });
    expect(editor.state.doc.firstChild?.textContent).toBe("```js\nExample\n```");
    expect(view.state.doc.toString()).toBe("```js\nExample\n```\n");
    act(() => {
      editor.commands.toggleCodeBlock();
    });
    expect(view.state.doc.toString()).toBe("Example\n");
  });

  it("copies rendered titles and quote lines with their original markers and edits them with toolbar commands", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "Title\n=====\n\n> One\n> Two\n";
    const { view } = mountBackedEditor(md);
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const copy = (from: number, to: number, expected: string) => {
      act(() => {
        editor.commands.setTextSelection({ from, to });
      });
      const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
      fireEvent.copy(editor.view.dom, { clipboardData });
      expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", expected);
    };
    copy(1, 6, "Title\n=====");
    const start = editor.state.doc.firstChild!.nodeSize + 1;
    copy(start + 2, start + 5, "> One");
    act(() => {
      editor.commands.toggleBlockquote();
    });
    expect(view.state.doc.toString()).toBe("Title\n=====\n\nOne\nTwo\n");
    act(() => {
      editor.commands.toggleBlockquote();
    });
    expect(view.state.doc.toString()).toBe(md);
    act(() => {
      editor.commands.setTextSelection(1);
      editor.commands.setHeading({ level: 2 });
    });
    expect(view.state.doc.toString()).toBe("## Title\n\n> One\n> Two\n");
  });

  it("balances both ends of a copy across source paragraphs", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const md = "**Morning**\n\n[Evening](#last)\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const { editor } = prose;
    act(() => {
      editor.commands.setTextSelection({ from: 6, to: editor.state.doc.firstChild!.nodeSize + 5 });
    });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    fireEvent.copy(prose, { clipboardData });
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", "**ning**\n\n[Eve](#last)");
    expect(view.state.doc.toString()).toBe(md);
  });

  it("keeps formatting commands and pasting in sync with editable source", () => {
    useProject.setState({ settings: { lite: { markdownFormattingToolbar: true } } as Settings });
    const { view } = mountBackedEditor("Start **here**\n");
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const { editor } = prose;
    act(() => {
      editor.commands.setTextSelection({ from: 9, to: 13 });
    });
    fireEvent.paste(prose, { clipboardData: { getData: () => "**there**" } });
    expect(view.state.doc.toString()).toBe("Start **there**\n");
    act(() => {
      editor.commands.setTextSelection({ from: 9, to: 14 });
      editor.commands.toggleBold();
    });
    expect(view.state.doc.toString()).toBe("Start there\n");
    act(() => {
      editor.commands.toggleBold();
    });
    expect(view.state.doc.toString()).toBe("Start **there**\n");
    act(() => {
      editor.commands.setHeading({ level: 2 });
    });
    expect(view.state.doc.toString()).toBe("## Start **there**\n");
    act(() => {
      editor.commands.setParagraph();
    });
    expect(view.state.doc.toString()).toBe("Start **there**\n");
  });

  it("keeps Markdown on cut and undo with reveal disabled, including pasting back into Live Preview", () => {
    useProject.setState({ settings: { lite: { markdownSyntaxReveal: false } } as Settings });
    const md = "A **word** here.\n\n* Keep __this__\n";
    const { view } = mountBackedEditor(md);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const { editor } = prose;
    act(() => {
      editor.commands.setTextSelection({ from: 3, to: 7 });
    });
    expect(prose.querySelector("[data-md-open]")).toBeNull();
    const data = new Map<string, string>();
    const clipboardData = {
      clearData: () => data.clear(),
      getData: (key: string) => data.get(key) ?? "",
      setData: (key: string, value: string) => data.set(key, value),
    };
    fireEvent.cut(prose, { clipboardData });
    expect(data.get("text/plain")).toBe("**word**");
    expect(view.state.doc.toString()).toBe(md.replace("**word**", ""));
    act(() => {
      editor.commands.undo();
    });
    expect(view.state.doc.toString()).toBe(md);
    act(() => {
      editor.commands.setTextSelection({ from: 8, to: 12 });
    });
    fireEvent.paste(prose, { clipboardData });
    expect(view.state.doc.toString()).toBe(md.replace("here", "**word**"));
  });

  it("copies read-only Markdown without deleting the selection on cut", () => {
    const md = "Hello **there**";
    const { view } = mountBackedEditor(md, true);
    const prose = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    act(() => {
      prose.editor.commands.selectAll();
    });
    const clipboardData = { clearData: vi.fn(), setData: vi.fn() };
    fireEvent.cut(prose, { clipboardData });
    expect(clipboardData.setData).toHaveBeenCalledWith("text/plain", md);
    expect(prose.textContent).toBe("Hello there");
    expect(view.state.doc.toString()).toBe(md);
  });

  it("hides the formatting bar in Lite unless enabled, keeping the same editor and source", () => {
    useProject.setState({ settings: { lite: {} } as Settings });
    const doc = "# Notes\n\n- [ ] Pack lunch\n";
    const { view } = mountBackedEditor(doc);
    const editor = screen.getByRole("textbox", { name: "Rich Markdown editor" });
    const toolbar = () => screen.queryByRole("toolbar", { name: "Markdown formatting" });
    expect(toolbar()).toBeNull();
    for (const enabled of [true, false]) {
      act(() => {
        useProject.setState({ settings: { lite: { markdownFormattingToolbar: enabled } } as Settings });
      });
      expect(Boolean(toolbar())).toBe(enabled);
      expect(screen.getByRole("textbox", { name: "Rich Markdown editor" })).toBe(editor);
      expect(view.state.doc.toString()).toBe(doc);
    }
  });

  it("renders rich Markdown without exposing raw syntax tokens and omits non-Markdown toolbar controls", () => {
    const doc = "# Getting started\n\nSome **bold** and *italic* text.\n";
    const { view, rendered } = mountBackedEditor(doc);

    const toolbar = screen.getByRole("toolbar", { name: "Markdown formatting" });
    expect(toolbar).toBeInTheDocument();

    // Strictly Markdown-only toolbar: no underline, highlight, text color, subscript, superscript, or paragraph alignment.
    expect(
      screen.queryByRole("button", { name: /Underline|Highlight|Superscript|Subscript|Text color|Justify/i }),
    ).toBeNull();
    expect(screen.getByRole("button", { name: "Bold" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Italic" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Strikethrough" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Inline code" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Task list" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Insert Table" })).toBeInTheDocument();

    // Heading renders cleanly without `# ` syntax in the DOM.
    const h1 = rendered.container.querySelector("h1");
    expect(h1?.textContent).toBe("Getting started");
    expect(rendered.container.textContent).not.toContain("# Getting started");
    expect(rendered.container.textContent).not.toContain("**bold**");

    // Opening in Live Preview does not dirty or rewrite the backing document.
    expect(view.state.doc.toString()).toBe(doc);
  });

  it("toggles task list checkboxes and syncs the updated GFM Markdown back to the backing CodeMirror document", async () => {
    const doc = "- [ ] Buy milk\n- [x] Ship PR\n";
    const { view, rendered } = mountBackedEditor(doc);

    const checkboxes = rendered.container.querySelectorAll<HTMLInputElement>(
      'ul[data-type="taskList"] input[type="checkbox"]',
    );
    expect(checkboxes).toHaveLength(2);
    expect(checkboxes[0]!.checked).toBe(false);
    expect(checkboxes[1]!.checked).toBe(true);

    act(() => {
      fireEvent.click(checkboxes[0]!);
    });

    await waitFor(() => {
      expect(view.state.doc.toString()).toBe("- [x] Buy milk\n- [x] Ship PR\n");
    });
  });

  it("renders KaTeX math, Mermaid diagrams, and data-URL images inline", async () => {
    const pixel = "data:image/gif;base64,R0lGODlhAQABAAAAACw=";
    const doc = [
      `Inline $x^2$ and ![dot](${pixel}).`,
      "",
      "$$",
      "E = mc^2",
      "$$",
      "",
      "```mermaid",
      "graph LR",
      "  A --> B",
      "```",
      "",
    ].join("\n");
    const { rendered } = mountBackedEditor(doc);

    await waitFor(() => {
      expect(rendered.container.querySelector('[data-md-math="inline"] .katex')).not.toBeNull();
      expect(rendered.container.querySelector('[data-md-math="display"] .katex')).not.toBeNull();
      const img = rendered.container.querySelector<HTMLImageElement>("img");
      expect(img?.alt).toBe("dot");
      expect(img?.getAttribute("src")).toBe(pixel);
      expect(rendered.container.querySelector('[data-test-mermaid="1"]')).not.toBeNull();
    });
  });

  it("keeps the current Mermaid SVG through debounce and a failed render", async () => {
    const first = "graph LR\nA --> B";
    const invalid = "graph LR\nA -->";
    const fixed = "graph LR\nA --> C";
    const { rendered } = mountBackedEditor(`\`\`\`mermaid\n${first}\n\`\`\`\n`);
    const svg = () => rendered.container.querySelector("svg[data-test-mermaid]");
    await waitFor(() => expect(svg()?.textContent).toBe(first));
    const original = svg();
    const { editor } = screen.getByLabelText("Rich Markdown editor") as HTMLElement & { editor: Editor };
    const edit = (before: string, after: string) =>
      act(() => editor.view.dispatch(editor.state.tr.insertText(after, 1, 1 + before.length)));
    vi.useFakeTimers();
    vi.mocked(renderMermaidSvg).mockResolvedValueOnce({ error: "Invalid diagram" });

    edit(first, invalid);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_SOURCE_EDIT_DELAY - 1));
    expect(renderMermaidSvg).toHaveBeenCalledTimes(1);
    expect(svg()).toBe(original);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByRole("alert")).toHaveTextContent("Invalid diagram");
    expect(svg()).toBe(original);

    edit(invalid, fixed);
    expect(svg()).toBe(original);
    await act(() => vi.advanceTimersByTimeAsync(PREVIEW_SOURCE_EDIT_DELAY));
    expect(svg()?.textContent).toBe(fixed);
    expect(screen.queryByRole("alert")).toBeNull();
  });

  it.each([
    { label: "Inline math TeX", initial: "Formula $x^2$.\n", updated: "Formula $y^3$.\n", mode: "inline" },
    { label: "Display math TeX", initial: "$$\nx^2\n$$\n", updated: "$$\ny^3\n$$\n", mode: "display" },
  ])(
    "focuses $label and keeps the last valid render until a new result is ready",
    async ({ label, initial, updated, mode }) => {
      const { view, rendered } = mountBackedEditor(initial);
      const equation = () => rendered.container.querySelector(`[data-md-math="${mode}"]`);
      const displayedSource = () => equation()?.querySelector('annotation[encoding="application/x-tex"]')?.textContent;
      await waitFor(() => expect(displayedSource()).toBe("x^2"));
      vi.useFakeTimers();
      fireEvent.click(equation()!);

      const input = screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
      expect(input).toHaveFocus();
      expect([input.value, input.selectionStart, input.selectionEnd]).toEqual(["x^2", 3, 3]);
      fireEvent.change(input, { target: { value: "\\frac{" } });
      await act(() => vi.advanceTimersByTimeAsync(PREVIEW_SOURCE_EDIT_DELAY));
      expect(displayedSource()).toBe("x^2");

      fireEvent.change(input, { target: { value: "y^3" } });
      await act(() => vi.advanceTimersByTimeAsync(PREVIEW_SOURCE_EDIT_DELAY - 1));
      expect(displayedSource()).toBe("x^2");
      await act(() => vi.advanceTimersByTimeAsync(1));
      expect(displayedSource()).toBe("y^3");

      fireEvent.keyDown(input, { key: "Escape" });
      expect(equation()?.closest("button")).toHaveFocus();
      fireEvent.click(equation()!);
      const reopened = screen.getByLabelText<HTMLInputElement | HTMLTextAreaElement>(label);
      expect(reopened.value).toBe("x^2");
      expect(displayedSource()).toBe("x^2");

      fireEvent.change(reopened, { target: { value: "y^3" } });
      fireEvent.keyDown(reopened, { key: "Enter", metaKey: mode === "display" });
      expect(equation()?.closest("button")).toHaveFocus();
      expect(view.state.doc.toString()).toBe(updated);
    },
  );

  it("loads a local relative image once without re-triggering imageUrl in a render loop", async () => {
    const svgDataUrl = "data:image/svg+xml;base64,PHN2Zy8+";
    const resolved = Promise.resolve(svgDataUrl);
    vi.mocked(imageUrl).mockReturnValue(resolved);

    const doc = "![Architecture](./diagram.svg)\n";
    const { rendered } = mountBackedEditor(doc);

    await waitFor(() => {
      const img = rendered.container.querySelector<HTMLImageElement>("img:not(.ProseMirror-separator)");
      expect(img?.alt).toBe("Architecture");
      expect(img?.getAttribute("src")).toBe(svgDataUrl);
    });

    // Allow any stray microtasks/effects to settle and ensure imageUrl is not re-invoked.
    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(imageUrl).toHaveBeenCalledTimes(1);
    expect(imageUrl).toHaveBeenCalledWith("/project/docs/diagram.svg");
  });

  it("renders a fallback once when a local relative image fails to load", async () => {
    vi.mocked(imageUrl).mockRejectedValue(new Error("ENOENT"));

    const doc = "![Missing](./missing.png)\n";
    const { rendered } = mountBackedEditor(doc);

    await waitFor(() => {
      expect(rendered.container.textContent).toContain("Missing (./missing.png)");
    });

    await act(async () => {
      await new Promise((resolve) => setTimeout(resolve, 25));
    });

    expect(imageUrl).toHaveBeenCalledTimes(1);
    expect(imageUrl).toHaveBeenCalledWith("/project/docs/missing.png");
  });

  it("discards edited inline math on Escape even when blur fires right after", async () => {
    const doc = "Formula $x^2$.\n";
    const { view, rendered } = mountBackedEditor(doc);

    const math = await waitFor(() => {
      const el = rendered.container.querySelector<HTMLElement>('[data-md-math="inline"]');
      expect(el).not.toBeNull();
      return el!;
    });
    fireEvent.click(math);

    const input = screen.getByLabelText("Inline math TeX");
    fireEvent.change(input, { target: { value: "y^3" } });
    fireEvent.keyDown(input, { key: "Escape" });
    fireEvent.blur(input);

    expect(view.state.doc.toString()).toBe(doc);
  });

  it("applies Preview Only natural-width sizing to SVG images in Live Preview", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 1540 1112" width="1540" height="1112"></svg>';
    const svgDataUrl = `data:image/svg+xml;base64,${btoa(svg)}`;
    vi.mocked(imageUrl).mockReturnValue(Promise.resolve(svgDataUrl));

    const { rendered } = mountBackedEditor("![Sidecar](./arch.excalidraw.svg)\n");

    await waitFor(() => {
      const img = rendered.container.querySelector<HTMLImageElement>("img:not(.ProseMirror-separator)");
      expect(img?.getAttribute("src")).toBe(svgDataUrl);
      const wrap = img?.closest<HTMLElement>("[data-natural-width]");
      expect(wrap).not.toBeNull();
      expect(wrap?.style.getPropertyValue("--image-width")).toBe("1540px");
    });
  });

  it("previews a drag at the displayed zoom, cancels cleanly, and commits only on release", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"></svg>';
    vi.mocked(imageUrl).mockResolvedValue(`data:image/svg+xml;base64,${btoa(svg)}`);
    const source = '![Diagram](./flow.svg "Steps")\n';
    const { view } = mountBackedEditor(source);
    const handle = await screen.findByRole("slider", { name: "Image width (px)" });
    const image = screen.getByRole("img", { name: "Diagram" });
    const wrap = image.closest<HTMLElement>("[data-natural-width]")!;
    // The 800px original is fitted to a 400px column, then zoomed to 150%.
    vi.spyOn(image, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 600, 300));
    Object.defineProperty(image.closest("p")!, "clientWidth", { value: 400 });
    handle.style.setProperty("--markdown-zoom-scale", "1.5");
    handle.setPointerCapture = vi.fn();
    const start = { pointerId: 1, button: 0, clientX: 600, clientY: 300 };
    const end = { ...start, clientX: 450, clientY: 225 };

    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, end);
    expect(wrap.style.getPropertyValue("--image-width")).toBe("300px");
    expect(view.state.doc.toString()).toBe(source);
    fireEvent.pointerCancel(handle, end);
    expect(wrap.style.getPropertyValue("--image-width")).toBe("800px");
    expect(view.state.doc.toString()).toBe(source);

    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, { ...start, clientX: 900 });
    fireEvent.pointerUp(handle, { ...start, clientX: 900 });
    expect(view.state.doc.toString()).toBe(source);

    fireEvent.pointerDown(handle, start);
    fireEvent.pointerMove(handle, end);
    fireEvent.pointerUp(handle, end);
    expect(view.state.doc.toString()).toBe('<img src="./flow.svg" alt="Diagram" title="Steps" width="300">\n');
    expect(imageUrl).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByRole("button", { name: "Undo" }));
    expect(view.state.doc.toString()).toBe(source);
  });

  it("shows saved widths without enabling edits or loading remote images in read-only files", async () => {
    const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="400"></svg>';
    vi.mocked(imageUrl).mockResolvedValue(`data:image/svg+xml;base64,${btoa(svg)}`);
    const source = [
      '<img src="diagram.svg" alt="Diagram" width="200">',
      "",
      '<img src="https://example.com/cover.png" alt="Cover" width="160">',
      "",
    ].join("\n");
    const { view } = mountBackedEditor(source, true);
    const image = await screen.findByRole("img", { name: "Diagram" });
    expect(image.closest<HTMLElement>("[data-natural-width]")?.style.getPropertyValue("--image-width")).toBe("200px");
    expect(screen.queryByRole("slider")).toBeNull();
    expect(screen.queryByRole("img", { name: "Cover" })).toBeNull();
    expect(screen.getByRole("button", { name: "Load image from example.com" })).toBeInTheDocument();
    expect(view.state.doc.toString()).toBe(source);
  });

  it("highlights matching occurrences when selecting a word in Live Preview according to highlightSelection", async () => {
    const doc = "Across yolo, mango, and ops.\n\nSee yolo/lib/blobfile and yolo/lib/boostedblob.\n";
    const { rendered } = mountBackedEditor(doc);

    const paragraphs = rendered.container.querySelectorAll("p");
    const firstText = paragraphs[0]?.firstChild;
    expect(firstText?.nodeType).toBe(Node.TEXT_NODE);

    const range = document.createRange();
    range.setStart(firstText!, 7);
    range.setEnd(firstText!, 11); // "yolo"
    const sel = window.getSelection()!;
    sel.removeAllRanges();
    sel.addRange(range);
    act(() => {
      document.dispatchEvent(new Event("selectionchange"));
    });

    const registry = (globalThis as unknown as { CSS: { highlights: Map<string, Set<Range>> } }).CSS.highlights;
    expect([...(registry.get(SELECTION_MATCH_HIGHLIGHT) ?? [])].map((r) => r.toString())).toEqual(["yolo", "yolo"]);

    // Respects disabling editor.codeEditing.highlightSelection.
    act(() => {
      useProject.setState({ settings: { editor: { codeEditing: { highlightSelection: false } } } as never });
    });
    expect([...(registry.get(SELECTION_MATCH_HIGHLIGHT) ?? [])]).toEqual([]);
  });

  it("strips disallowed javascript: link hrefs when rendering and rejects them in the Link toolbar", async () => {
    const doc = "Check [bad](javascript:alert(1)) and [ok](https://example.com).\n";
    const { rendered } = mountBackedEditor(doc);

    await waitFor(() => {
      const anchors = [...rendered.container.querySelectorAll<HTMLAnchorElement>("a")];
      expect(anchors).toHaveLength(2);
      expect(anchors[0]!.getAttribute("href")).toBe("");
      expect(anchors[1]!.getAttribute("href")).toBe("https://example.com");
    });

    // Submitting a disallowed scheme via the toolbar popover leaves no javascript: link in the DOM.
    fireEvent.click(screen.getByRole("button", { name: "Link" }));
    const urlInput = screen.getByLabelText("Link URL");
    fireEvent.change(urlInput, { target: { value: "javascript:alert(2)" } });
    fireEvent.keyDown(urlInput, { key: "Enter" });
    expect(rendered.container.querySelector('a[href^="javascript:"]')).toBeNull();
  });

  it("disables formatting mutations in read-only mode", () => {
    const doc = "# Committed heading\n\nRead-only text.\n";
    mountBackedEditor(doc, true);

    expect(screen.getByRole("button", { name: "Bold" })).toBeDisabled();
    expect(screen.getByRole("button", { name: "Insert Table" })).toBeDisabled();
    expect(screen.getByRole("textbox", { name: "Rich Markdown editor" })).toHaveAttribute("aria-readonly", "true");
  });

  it("closes the heading dropdown on Escape and outside pointer down", () => {
    mountBackedEditor("Hello\n");

    const trigger = screen.getByRole("button", { name: "Text style" });
    fireEvent.click(trigger);
    expect(screen.getByRole("menu", { name: "Text style" })).toBeInTheDocument();

    fireEvent.keyDown(document, { key: "Escape" });
    expect(screen.queryByRole("menu", { name: "Text style" })).not.toBeInTheDocument();

    fireEvent.click(trigger);
    expect(screen.getByRole("menu", { name: "Text style" })).toBeInTheDocument();

    fireEvent.mouseDown(document.body);
    expect(screen.queryByRole("menu", { name: "Text style" })).not.toBeInTheDocument();
  });
});
