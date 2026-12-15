/** Editable Markdown: only the presentation changes. Every position is still a source offset. */
import { syntaxTree } from "@codemirror/language";
import { Compartment, EditorSelection, StateEffect, type EditorState, type Range } from "@codemirror/state";
import { Decoration, ViewPlugin, WidgetType, type EditorView, type ViewUpdate } from "@codemirror/view";
import { useLayoutEffect } from "react";
import { useEditorRegistry } from "@/editor/api";
import { codeSoftWraps } from "@/editor/core/cm/prefs";

const hidden = Decoration.replace({});
const bullet = Decoration.replace({
  widget: new (class extends WidgetType {
    toDOM() {
      const span = document.createElement("span");
      span.textContent = "•";
      return span;
    }
    ignoreEvent() {
      return false;
    }
  })(),
});

function revealedLines({ doc, selection }: EditorState) {
  return EditorSelection.create(
    selection.ranges.map((r) => EditorSelection.range(doc.lineAt(r.from).from, doc.lineAt(r.to).to)),
  );
}

function decorations(view: EditorView, revealed: EditorSelection) {
  const { doc } = view.state;
  const ranges: Range<Decoration>[] = [];
  const tree = syntaxTree(view.state);
  function hide(from: number, to: number, replacement = hidden) {
    if (from >= to || revealed.ranges.some((r) => from <= r.to && to >= r.from)) return;
    // A view plugin may not replace line breaks. Leave multiline destinations editable.
    if (to <= doc.lineAt(from).to) ranges.push(replacement.range(from, to));
  }
  function line(at: number, cls: string) {
    ranges.push(Decoration.line({ class: cls }).range(doc.lineAt(at).from));
  }
  function mark(from: number, to: number, cls: string, attributes?: Record<string, string>) {
    if (from < to) ranges.push(Decoration.mark({ class: cls, attributes }).range(from, to));
  }
  for (const visible of view.visibleRanges) {
    tree.iterate({
      ...visible,
      enter(ref) {
        const { name, from, to } = ref;
        if (name === "FencedCode" || name === "CodeBlock") {
          const end = Math.min(to, visible.to);
          for (let pos = Math.max(from, visible.from); pos <= end; pos = doc.lineAt(pos).to + 1)
            line(pos, "md-code-block");
          for (const fence of ref.node.getChildren("CodeMark")) hide(fence.from, fence.to);
          const info = ref.node.getChild("CodeInfo");
          if (info) hide(info.from, info.to);
          return false;
        }
        if (name.startsWith("ATXHeading") || name.startsWith("SetextHeading")) {
          line(from, "md-heading md-h" + name.at(-1));
        } else if (name === "HeaderMark" || name === "QuoteMark") {
          if (name === "QuoteMark") line(from, "md-quote");
          hide(from, doc.sliceString(to, to + 1) === " " ? to + 1 : to);
        } else if (name === "ListMark" && ref.node.parent?.parent?.name === "BulletList") {
          hide(from, to, bullet);
        } else if (name === "StrongEmphasis") {
          mark(from, to, "md-bold");
        } else if (name === "Emphasis") {
          mark(from, to, "md-italic");
        } else if (name === "InlineCode") {
          mark(from, to, "md-code");
        } else if (name === "EmphasisMark" || name === "CodeMark") {
          hide(from, to);
        } else if (name === "Link" || name === "Autolink") {
          const [open, close] = ref.node.getChildren("LinkMark");
          // A bare [word] may be ordinary text or a task marker.
          const url = ref.node.getChild("URL");
          if (!open || !close || (!url && !ref.node.getChild("LinkLabel"))) return;
          mark(open.to, close.from, "md-link", url ? { "data-md-href": doc.sliceString(url.from, url.to) } : undefined);
          hide(from, open.to);
          hide(close.from, to);
        } else if (name === "HorizontalRule") {
          line(from, "md-rule");
          hide(from, to);
        }
      },
    });
  }
  return Decoration.set(ranges, true);
}

const preview = ViewPlugin.fromClass(
  class {
    revealed;
    decorations;
    constructor(view: EditorView) {
      this.revealed = revealedLines(view.state);
      this.decorations = decorations(view, this.revealed);
    }
    update(u: ViewUpdate) {
      const lines = u.docChanged || u.selectionSet ? revealedLines(u.state) : this.revealed;
      if (
        u.docChanged ||
        u.viewportChanged ||
        !lines.eq(this.revealed) ||
        syntaxTree(u.state) !== syntaxTree(u.startState)
      ) {
        this.revealed = lines;
        this.decorations = decorations(u.view, lines);
      }
    }
  },
  { decorations: (plugin) => plugin.decorations },
);

const compartment = new Compartment();

export function useFormattedSource(tabId: string, enabled: boolean) {
  const view = useEditorRegistry((s) => (enabled ? [...s.editors].find((ed) => ed.tabId === tabId)?.view : undefined));
  useLayoutEffect(() => {
    if (!view) return;
    const extension = [preview, codeSoftWraps(true, false)];
    const effects = compartment.get(view.state)
      ? compartment.reconfigure(extension)
      : StateEffect.appendConfig.of(compartment.of(extension));
    view.dispatch({ effects });
    return () => view.dispatch({ effects: compartment.reconfigure([]) });
  }, [view]);
}
