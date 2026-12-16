import { describe, expect, it } from "vitest";
import { getSchema } from "@tiptap/react";
import { AllSelection, EditorState, TextSelection } from "@tiptap/pm/state";
import { CellSelection } from "@tiptap/pm/tables";
import { selectionMarkdown, sourceSnapshot } from "./liveSource";
import { createMarkdownTipTapExtensions } from "./schema";

const schema = getSchema(createMarkdownTipTapExtensions());

function fixture(markdown: string) {
  const source = sourceSnapshot(markdown);
  const doc = schema.nodeFromJSON(source.doc);
  source.remember(doc);
  function at(label: string) {
    let start = -1;
    doc.descendants((node, pos) => {
      if (node.isText && node.text?.includes(label)) start = pos + node.text.indexOf(label);
    });
    if (start < 0) throw new Error(label);
    return start;
  }
  function copy(first: string, last = first) {
    const selection = TextSelection.create(doc, at(last) + last.length, at(first));
    return selectionMarkdown(EditorState.create({ doc, selection }), markdown, source);
  }
  return { source, doc, at, copy };
}

describe("Live Preview Markdown source", () => {
  it("balances partial, nested and linked marks in a backwards selection", () => {
    const { copy } = fixture(
      "## Plans\n\nA **long *walk* today** with [two **dogs**](https://example.org) and ``a`b``.\n",
    );
    expect(copy("Plans")).toBe("## Plans");
    expect(copy("ong")).toBe("**ong**");
    expect(copy("long", "today")).toBe("**long *walk* today**");
    expect(copy("two", "dogs")).toBe("[two **dogs**](https://example.org)");
    expect(copy("two")).toBe("[two](https://example.org)");
    expect(copy("a`b")).toBe("``a`b``");
  });

  it("keeps task states, numbering, quotations, table cells and language fences", () => {
    const { copy, doc, source, at } = fixture(
      [
        "5. Start\n6. Finish",
        "- [x] Cook\n- [ ] Serve",
        "> Done",
        "```js\nconst n = 1\n```",
        "| Name | Size |\n| --- | --- |\n| **Oak** | Tall |",
        "End",
      ].join("\n\n"),
    );
    expect(copy("Finish")).toBe("6. Finish");
    expect(copy("Cook", "Serve")).toBe("- [x] Cook\n- [ ] Serve");
    const line = TextSelection.create(doc, at("Cook"), at("Serve"));
    expect(selectionMarkdown(EditorState.create({ doc, selection: line }), "", source)).toBe("- [x] Cook");
    expect(copy("Serve")).toBe("- [ ] Serve");
    expect(copy("Done")).toBe("> Done");
    expect(copy("const n = 1")).toBe("```js\nconst n = 1\n```");
    expect(copy("n =")).toBe("n =");
    expect(copy("Oak")).toBe("**Oak**");
    const cells: number[] = [];
    doc.descendants((node, pos) => {
      if (node.type.spec.tableRole === "cell") cells.push(pos);
    });
    const selection = CellSelection.create(doc, cells[0]!, cells[1]!);
    expect(selectionMarkdown(EditorState.create({ doc, selection }), "", source)).toBe(
      "| **Oak** | Tall |\n| --- | --- |",
    );
  });

  it("preserves whitespace and delimiter spellings across edits, undo and Select All", () => {
    const md = "\n# Plans\n\n\nAt **nine** on __Monday__.\n\n* Pack\n* Walk\n\n";
    const { doc, source, at } = fixture(md);
    const state = EditorState.create({ doc, selection: new AllSelection(doc) });
    expect(selectionMarkdown(state, md, source)).toBe(md);
    const edited = state.tr.insertText("ten", at("nine"), at("nine") + 4).doc;
    expect(source.serialize(edited, true)).toBe(md.replace("nine", "ten"));
    expect(source.serialize(schema.nodeFromJSON(doc.toJSON()), true)).toBe(md);
  });
});
