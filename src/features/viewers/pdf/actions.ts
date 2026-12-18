import type { Action } from "@/platform/actions";
import { maybeEditorService } from "@/workbench/contributions";
import { setContext } from "@/platform/context";
import { bindingsFor, isFindStroke, normalizeBinding } from "@/platform/keymap";

const titles = {
  find: "Find in PDF",
  next: "Find Next Occurrence",
  previous: "Find Previous Occurrence",
  zoomIn: "Zoom In",
  zoomOut: "Zoom Out",
  fit: "Fit to Width",
  preview: "Open in Preview",
} as const;

export type PdfCommands = Record<keyof typeof titles, () => void> & { canPreview: boolean };
let active: PdfCommands | null = null;

export function focusPdf(commands: PdfCommands, focused: boolean) {
  if (focused) active = commands;
  if (active === commands) setContext("pdfViewerFocus", focused);
}

export function releasePdf(commands: PdfCommands) {
  focusPdf(commands, false);
  if (active === commands) active = null;
}

function target(arg: unknown): PdfCommands | null {
  if (arg && typeof arg === "object" && "canPreview" in arg && "find" in arg && typeof arg.find === "function") {
    return arg as PdfCommands;
  }
  return maybeEditorService()?.activeInput?.()?.kind === "pdf" ? active : null;
}

export function pdfActions(): Action[] {
  return (Object.keys(titles) as (keyof typeof titles)[]).map((name) => ({
    id: `pdf.${name}`,
    title: titles[name],
    category: "PDF viewer",
    keyWhen: "pdfViewerFocus",
    enabled: ({ arg }) => {
      const commands = target(arg);
      return !!commands && (name !== "preview" || commands.canPreview);
    },
    run: ({ arg }) => target(arg)?.[name](),
  }));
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
