import type { Editor } from "@tiptap/react";
import type { Node } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";

export function taskPrefix(checked: boolean) {
  return checked ? "- [x] " : "- [ ] ";
}

const taskPattern = /^[-+*][ \t]+\[[ xX]\](?:[ \t]|$)/;

export function taskMarker(paragraph: Node | null) {
  return taskPattern.exec(paragraph?.firstChild?.text ?? "")?.[0];
}

/** Keep TipTap's list structure, checkbox node view and undo history. The state
 * character in the first paragraph and the checkbox are two ways to edit one value. */
export function taskEditing(editor: Editor) {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        if (!view.editable || view.composing) return false;
        const { state } = view;
        const at = state.doc.resolve(from);
        if (!at.depth) return false;
        // Typing "- " already triggered the bullet rule. Finish converting the item
        // here, where the standalone task input rule can no longer wrap it.
        if (text === " " && at.node(-1).type.name === "listItem" && at.parentOffset === 3 && from === to) {
          const match = /^\[([ xX])\]/.exec(at.parent.textContent);
          if (match) {
            editor
              .chain()
              .deleteRange({ from: from - 3, to })
              .liftListItem("listItem")
              .toggleTaskList()
              .updateAttributes("taskItem", { checked: match[1] !== " " })
              .run();
            return true;
          }
        }
        if (!at.node(-1).attrs.sourceTask || at.index(-1)) return false;
        const marker = taskMarker(at.parent);
        if (!marker) return false;
        if (marker.endsWith("]") && at.parentOffset === marker.length && from === to && !/^\s/.test(text)) {
          view.dispatch(state.tr.insertText(" " + text, from).scrollIntoView());
          return true;
        }
        if (!/^[ xX]$/.test(text)) return false;
        const slot = at.start() + marker.indexOf("[") + 1;
        if (from < slot || to > slot + 1) return false;
        const tr = state.tr.insertText(text, slot, slot + 1);
        view.dispatch(tr.setSelection(TextSelection.create(tr.doc, slot + 1)).scrollIntoView());
        return true;
      },
      handleKeyDown(view, e) {
        if (!view.editable || e.isComposing || e.altKey || e.ctrlKey || e.metaKey || (e.shiftKey && e.key !== "Tab"))
          return false;
        const { state } = view;
        const { $from: at, to } = state.selection;
        if (!at.depth || !at.node(-1).attrs.sourceTask || at.index(-1)) return false;
        const marker = taskMarker(at.parent);
        if (!marker) return false;
        const slot = at.start() + marker.indexOf("[") + 1;
        if (e.key === "Backspace" || e.key === "Delete") {
          const start = at.pos === to && e.key === "Backspace" ? at.pos - 1 : at.pos;
          if (start === slot && to <= slot + 1 && marker[slot - at.start()] !== " ") {
            const tr = state.tr.insertText(" ", slot, slot + 1);
            view.dispatch(tr.setSelection(TextSelection.create(tr.doc, slot)));
            return true;
          }
        }
        if (at.pos !== to) return false;
        const empty = at.parent.content.size === marker.length;
        if (
          (e.key === "Enter" && empty) ||
          (e.key === "Backspace" && at.parentOffset === 0) ||
          (e.shiftKey && e.key === "Tab")
        ) {
          // A nested lift moves the task up a level. Only remove the marker
          // when the paragraph actually leaves the list, in the same undo step.
          return editor
            .chain()
            .liftListItem("taskItem")
            .command(({ tr }) => {
              const after = tr.selection.$from;
              if (!after.node(-1).attrs.sourceTask) tr.delete(after.start(), after.start() + marker.length);
              return true;
            })
            .run();
        }
        if (e.key === "Delete" && at.pos === at.end() && at.indexAfter(-1) === at.node(-1).childCount) {
          const next = at.node(-2).maybeChild(at.indexAfter(-2));
          const lead = next?.attrs.sourceTask && taskMarker(next.firstChild);
          if (lead) {
            const nextStart = at.after(-1) + 2;
            view.dispatch(state.tr.delete(at.pos, nextStart + lead.length).scrollIntoView());
            return true;
          }
        }
        if (e.key === "Enter" && at.parentOffset < marker.length) {
          return editor.chain().setTextSelection(at.start()).splitListItem("taskItem").run();
        }
        return false;
      },
    },
    appendTransaction(transactions, old, state) {
      if (!transactions.some((t) => t.docChanged)) return;
      const from = old.doc.content.findDiffStart(state.doc.content);
      if (from === null) return;
      const end = old.doc.content.findDiffEnd(state.doc.content)?.b ?? from;
      const tr = state.tr;
      state.doc.nodesBetween(from, Math.max(from, end), (node, pos) => {
        if (node.type.name !== "taskItem" || node.firstChild?.type.name !== "paragraph") return;
        const item = tr.mapping.map(pos);
        const start = item + 2;
        const marker = taskMarker(node.firstChild);
        if (!node.attrs.sourceTask) {
          // Enter, toolbar and input rules create structural items without text markers.
          tr.setNodeMarkup(item, undefined, { ...node.attrs, sourceTask: true });
          if (!marker) tr.insertText(taskPrefix(node.attrs.checked), start);
          return;
        }
        const checked = !!marker && /\[[xX]\]/.test(marker);
        if (checked === node.attrs.checked) return;
        const previous = pos < old.doc.content.size ? old.doc.nodeAt(pos) : null;
        if (
          marker &&
          previous?.type === node.type &&
          previous.attrs.checked !== node.attrs.checked &&
          previous.content.eq(node.content)
        ) {
          const slot = start + marker.indexOf("[") + 1;
          tr.insertText(node.attrs.checked ? "x" : " ", slot, slot + 1);
        } else {
          tr.setNodeMarkup(item, undefined, { ...node.attrs, checked });
        }
      });
      return tr.docChanged ? tr : null;
    },
  });
}
