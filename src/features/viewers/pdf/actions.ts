import { create } from "zustand";
import { executeAction, getAction, isActionEnabled, type Action } from "@/platform/actions";
import { getContext } from "@/platform/context";
import { canOpenWithSystemApp } from "@/platform/fileManager";
import { call, commands } from "@/platform/ipc";
import { bindingsFor, isFindStroke, normalizeBinding, shortcutLabel } from "@/platform/keymap";
import { usePlatform } from "@/platform/platformInfo";
import type { MenuItem } from "@/ui";
import { notifications, type MenuGroupContext } from "@/workbench/contributions";
import type { Reader, View } from "./reader";

const titles = {
  find: "Find in PDF",
  next: "Find Next Occurrence",
  previous: "Find Previous Occurrence",
  goToPage: "Go to Page…",
  zoomIn: "Zoom In",
  zoomOut: "Zoom Out",
  fit: "Fit to Width",
} as const;

const presets = [
  [75, "Zoom to 75%"],
  [100, "Zoom to 100%"],
  [125, "Zoom to 125%"],
  [150, "Zoom to 150%"],
] as const;

export interface PdfTab {
  path: string;
  view?: View;
  find(): void;
  next(): void;
  previous(): void;
  goToPage(): void;
  zoom: Reader["zoom"];
  previewError(failed: boolean): void;
}

// A split can have two independent views of the same path.
export const usePdfTabs = create<{ tabs: Record<string, PdfTab> }>(() => ({ tabs: {} }));

export function publishPdf(tabId: string, tab: PdfTab) {
  usePdfTabs.setState(({ tabs }) => ({ tabs: { ...tabs, [tabId]: tab } }));
  return () =>
    usePdfTabs.setState(({ tabs }) => {
      if (tabs[tabId] !== tab) return { tabs };
      const next = { ...tabs };
      delete next[tabId];
      return { tabs: next };
    });
}

function target(arg: unknown) {
  const id = arg ?? getContext().editorTabId;
  return typeof id === "string" ? usePdfTabs.getState().tabs[id] : undefined;
}

export function canPreviewPdf() {
  return usePlatform.getState().os === "macos" && canOpenWithSystemApp();
}

function previewPath(arg: unknown) {
  const path = arg && typeof arg === "object" && "path" in arg ? arg.path : target(arg)?.path;
  return typeof path === "string" && /[^/]\.pdf$/i.test(path) ? path : undefined;
}

export function pdfOpenIn({ paths, dirs }: MenuGroupContext): MenuItem[] {
  const arg = { path: paths[0] };
  if (paths.length !== 1 || dirs?.[0] || !previewPath(arg) || !canPreviewPdf()) return [];
  return [{ kind: "action", action: "pdf.preview", label: "Preview", arg }];
}

export function pdfActions(): Action[] {
  const base = { category: "PDF viewer", keyWhen: "pdfViewerFocus" };
  const action = (
    name: string,
    title: string,
    run: (tab: PdfTab) => void,
    available?: (view: View) => boolean,
  ): Action => ({
    ...base,
    id: `pdf.${name}`,
    title,
    enabled: ({ arg }) => {
      const view = target(arg)?.view;
      return !!view && (!available || available(view));
    },
    run: ({ arg }) => {
      const tab = target(arg);
      if (tab?.view) run(tab);
    },
  });
  return [
    action("find", titles.find, (t) => t.find()),
    action("next", titles.next, (t) => t.next()),
    action("previous", titles.previous, (t) => t.previous()),
    action(
      "goToPage",
      titles.goToPage,
      (t) => t.goToPage(),
      (v) => v.pages > 1,
    ),
    action(
      "zoomIn",
      titles.zoomIn,
      (t) => t.zoom("in"),
      (v) => v.scale < 5,
    ),
    action(
      "zoomOut",
      titles.zoomOut,
      (t) => t.zoom("out"),
      (v) => v.scale > 0.1,
    ),
    action("fit", titles.fit, (t) => t.zoom("fit")),
    ...presets.map(([percent, title]) => action(`zoom${percent}`, title, (t) => t.zoom(percent / 100))),
    {
      ...base,
      id: "pdf.preview",
      title: "Open in Preview",
      enabled: ({ arg }) => canPreviewPdf() && !!previewPath(arg),
      run: async ({ arg }) => {
        const path = previewPath(arg);
        if (!path) return;
        const tab = target(arg);
        tab?.previewError(false);
        try {
          await call(commands.fsOpenInPreview(path));
        } catch {
          if (tab) tab.previewError(true);
          else notifications().notify({ level: "error", title: "Could not open this PDF in Preview." });
        }
      },
    },
  ];
}

const bindings = {
  next: "find.next",
  previous: "find.previous",
  zoomIn: "image.zoomIn",
  zoomOut: "image.zoomOut",
} as const;

export function pdfShortcut(stroke: string) {
  if (isFindStroke(stroke)) return "find";
  return (Object.keys(bindings) as (keyof typeof bindings)[]).find((name) =>
    bindingsFor(bindings[name]).some((binding) => normalizeBinding(binding) === stroke),
  );
}

function shortcutItem(tabId: string, name: "find" | "zoomIn" | "zoomOut"): MenuItem {
  const action = getAction(`pdf.${name}`)!;
  return {
    label: action.title,
    shortcut: shortcutLabel(action.id) ?? shortcutLabel(name === "find" ? "find.inFile" : bindings[name]),
    disabled: !isActionEnabled(action, undefined, tabId),
    run: () => void executeAction(action.id, tabId),
  };
}

export function zoomItems(tabId: string, view: View): MenuItem[] {
  return [
    { kind: "action", action: "pdf.fit", arg: tabId, checked: view.fit },
    ...presets.map(([percent]): MenuItem => ({
      kind: "action",
      action: `pdf.zoom${percent}`,
      arg: tabId,
      label: `${percent}%`,
      checked: !view.fit && view.scale === percent / 100,
    })),
    { kind: "separator" },
    shortcutItem(tabId, "zoomIn"),
    shortcutItem(tabId, "zoomOut"),
  ];
}

export function pdfTabMenu(tabId: string): MenuItem[] {
  const view = target(tabId)?.view;
  if (!view) return [];
  const items: MenuItem[] = [];
  if (view.pages > 1) items.push({ kind: "action", action: "pdf.goToPage", arg: tabId });
  items.push({ label: "Zoom", submenu: zoomItems(tabId, view) }, shortcutItem(tabId, "find"));
  return items;
}
