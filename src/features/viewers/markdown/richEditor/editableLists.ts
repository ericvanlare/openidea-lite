import type { Editor } from "@tiptap/react";
import type { Node } from "@tiptap/pm/model";
import { Plugin, TextSelection } from "@tiptap/pm/state";

export function taskPrefix(checked: boolean) {
  return checked ? "- [x] " : "- [ ] ";
}

const taskPattern = /^[-+*][ \t]+\[[ xX]\](?:[ \t]|$)/;
const listPattern = /^(?:[-+*]|\d{1,9}[.)])(?:[ \t]|$)/;

export function itemMarker(item: Node) {
  const pattern = item.type.name === "taskItem" ? taskPattern : listPattern;
  return pattern.exec(item.firstChild?.firstChild?.text ?? "")?.[0];
}

function newMarker(list: Node, index: number, typed: string) {
  const previous = index && itemMarker(list.child(index - 1));
  if (previous) return previous.replace(/^\d+/, (n) => String(Number(n) + 1));
  if (/^(?:[-+*]|\d{1,9}[.)])$/.test(typed.trimEnd())) return typed.trimEnd() + " ";
  const next = list.maybeChild(index + 1);
  const following = next && itemMarker(next);
  if (following) return following;
  return list.type.name === "orderedList" ? String(list.attrs.start + index) + ". " : "- ";
}

/** Keep the list structure and editable prefixes in a single undo history.
 * Typing in a checkbox and clicking its node view both edit the same state. */
export function listEditing(editor: Editor) {
  return new Plugin({
    props: {
      handleTextInput(view, from, to, text) {
        if (!view.editable || view.composing) return false;
        const { state } = view;
        const at = state.doc.resolve(from);
        if (!at.depth) return false;
        if (
          text === " " &&
          from === to &&
          at.depth === 1 &&
          at.parent.type.name === "paragraph" &&
          at.pos === at.end() &&
          /^\d{1,9}\)$/.test(at.parent.textContent)
        ) {
          editor
            .chain()
            .command(({ tr }) => {
              tr.insertText(" ");
              return true;
            })
            .wrapInList("orderedList", { start: parseInt(at.parent.textContent, 10) })
            .run();
          return true;
        }
        // Typing "- " already triggered the bullet rule. Finish converting the item
        // here, where the standalone task input rule can no longer wrap it.
        const item = at.node(-1);
        if (!item.attrs.sourceItem || at.index(-1)) return false;
        const marker = itemMarker(item);
        if (!marker) return false;
        if (text === " " && item.type.name === "listItem" && at.parentOffset === marker.length + 3 && from === to) {
          const match = /^[-+*][ \t]+\[([ xX])\]/.exec(at.parent.textContent);
          if (match) {
            editor
              .chain()
              .liftListItem("listItem")
              .command(({ tr }) => {
                const start = tr.selection.$from.start();
                tr.delete(start, start + at.parentOffset);
                return true;
              })
              .toggleTaskList()
              .updateAttributes("taskItem", { checked: match[1] !== " " })
              .run();
            return true;
          }
        }
        if (!/\s$/.test(marker) && at.parentOffset === marker.length && from === to && !/^\s/.test(text)) {
          view.dispatch(state.tr.insertText(" " + text, from).scrollIntoView());
          return true;
        }
        if (item.type.name !== "taskItem" || !/^[ xX]$/.test(text)) return false;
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
        if (!at.depth || !at.node(-1).attrs.sourceItem || at.index(-1)) return false;
        const type = at.node(-1).type.name;
        const marker = itemMarker(at.node(-1));
        if (!marker) return false;
        const slot = at.start() + marker.indexOf("[") + 1;
        if (type === "taskItem" && (e.key === "Backspace" || e.key === "Delete")) {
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
            .liftListItem(type)
            .command(({ tr }) => {
              const after = tr.selection.$from;
              if (!after.node(-1).attrs.sourceItem) tr.delete(after.start(), after.start() + marker.length);
              return true;
            })
            .run();
        }
        if (e.key === "Delete" && at.pos === at.end() && at.indexAfter(-1) === at.node(-1).childCount) {
          const next = at.node(-2).maybeChild(at.indexAfter(-2));
          const lead = next?.attrs.sourceItem && itemMarker(next);
          if (lead) {
            const nextStart = at.after(-1) + 2;
            view.dispatch(state.tr.delete(at.pos, nextStart + lead.length).scrollIntoView());
            return true;
          }
        }
        if (e.key === "Enter" && at.parentOffset < marker.length) {
          return editor.chain().setTextSelection(at.start()).splitListItem(type).run();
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
      state.doc.nodesBetween(from, Math.max(from, end), (node, pos, parent, index) => {
        const task = node.type.name === "taskItem";
        if (!parent || (!task && node.type.name !== "listItem") || node.firstChild?.type.name !== "paragraph") return;
        const item = tr.mapping.map(pos);
        const start = item + 2;
        const marker = itemMarker(node);
        if (!node.attrs.sourceItem) {
          // Enter, toolbar and input rules create structural items without text markers.
          tr.setNodeMarkup(item, undefined, { ...node.attrs, sourceItem: true });
          if (!marker) {
            const prefix = task
              ? taskPrefix(node.attrs.checked)
              : newMarker(parent, index, old.selection.$from.parent.textContent);
            tr.insertText(prefix, start);
          }
          return;
        }
        if (!task) return;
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
