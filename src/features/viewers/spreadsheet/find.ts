import { useLayoutEffect, useRef } from "react";
import { registerActions } from "@/platform/actions";
import { setContext, useContextKeys } from "@/platform/context";
import { bindingsFor, isFindStroke, normalizeBinding } from "@/platform/keymap";
import { useEditorTabId } from "@/workbench/contributions";

export function workbookShortcut(stroke: string): 0 | 1 | -1 | undefined {
  if (isFindStroke(stroke)) return 0;
  const bound = (id: string) => bindingsFor(id).some((b) => normalizeBinding(b) === stroke);
  if (bound("find.next")) return 1;
  if (bound("find.previous")) return -1;
  return undefined;
}

/** Route the standard menu actions to the focused tab, even for two views of one path. */
export function useWorkbookFind(find: (direction: 0 | 1 | -1) => void) {
  const id = useEditorTabId();
  const active = useContextKeys((s) => !!id && s.editorTabId === id);
  const handler = useRef(find);
  useLayoutEffect(() => {
    handler.current = find;
  });
  useLayoutEffect(() => {
    if (!active) return;
    const off = registerActions([
      { id: "spreadsheet.find", title: "Find in workbook", hidden: true, run: () => handler.current(0) },
      { id: "spreadsheet.next", title: "Find Next Occurrence", hidden: true, run: () => handler.current(1) },
      { id: "spreadsheet.previous", title: "Find Previous Occurrence", hidden: true, run: () => handler.current(-1) },
    ]);
    setContext("editorFindAction", "spreadsheet.find");
    setContext("editorFindNextAction", "spreadsheet.next");
    setContext("editorFindPreviousAction", "spreadsheet.previous");
    return () => {
      setContext("editorFindAction", null);
      setContext("editorFindNextAction", null);
      setContext("editorFindPreviousAction", null);
      off();
    };
  }, [active]);
}
