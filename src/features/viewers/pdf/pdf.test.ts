import { afterEach, describe, expect, it, vi } from "vitest";
import { commands, type Settings } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { executeAction } from "@/platform/actions";
import * as fileManager from "@/platform/fileManager";
import { usePlatform } from "@/platform/platformInfo";
import { resolveMenuItems } from "@/ui";
import { publishPdf } from "./actions";
import { menuGroupItems, opensExternally, resolveFileEditor } from "@/workbench/contributions";
import { activate } from "../index";
import { readPreviewBytes } from "../previewMedia";
import { recall, remember } from "./position";

afterEach(() => {
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("PDF routing", () => {
  it("uses a stable read-only input ahead of hex, respecting explicit external associations", async () => {
    const old = useProject.getState().settings;
    const off = activate();
    try {
      const path = "/p/Guide.PDF";
      const probe = vi.spyOn(commands, "fsProbe");
      expect((await resolveFileEditor(path))?.input).toEqual({ kind: "pdf", key: "pdf:" + path, path });
      expect(probe).not.toHaveBeenCalled();
      useProject.setState({ settings: { files: { associatedApplications: ["*.xlsx"] } } as Settings });
      expect(opensExternally("/p/Guide.pdf")).toBe(false);
      expect(opensExternally("/p/table.xlsx")).toBe(true);
      useProject.setState({ settings: { files: { associatedApplications: ["*.pdf"] } } as Settings });
      expect(opensExternally("/p/Guide.pdf")).toBe(true);
    } finally {
      off();
      useProject.setState({ settings: old });
    }
  });
});

describe("PDF position", () => {
  const pos = { pageNumber: 3, left: 0, top: 636.5, zoom: 1.4 };
  it("keeps position and fit mode per document, ignoring pages a shorter revision lost", () => {
    remember("first", pos);
    remember("second", { ...pos, zoom: "page-width" });
    expect(recall("first", 3)).toEqual(pos);
    expect(recall("first", 2)).toBeUndefined();
    expect(recall("second", 3)?.zoom).toBe("page-width");
  });
  it("bounds stored entries and ignores invalid or corrupt data", () => {
    for (let i = 0; i < 65; i++) remember(String(i), pos);
    expect(recall("0", 3)).toBeUndefined();
    expect(recall("64", 3)).toEqual(pos);
    remember("bad", { ...pos, zoom: -1 });
    expect(recall("bad", 3)).toBeUndefined();
    localStorage.setItem("openidea.pdf.positions", "{");
    expect(recall("64", 3)).toBeUndefined();
  });
});

describe("preview reads", () => {
  it("assembles multiple ranges at byte offsets and preserves non-UTF8 data", async () => {
    const chunk = 1024 * 1024;
    const total = chunk + 2;
    const read = vi.spyOn(commands, "fsReadRange").mockImplementation(async (_path, offset, len) => ({
      status: "ok",
      data: { offset, total, data: btoa(offset ? "\xff\x00" : "A".repeat(len)) },
    }));
    const bytes = await readPreviewBytes("/p/doc.pdf", total);
    expect(read.mock.calls).toEqual([
      ["/p/doc.pdf", 0, chunk],
      ["/p/doc.pdf", chunk, 2],
    ]);
    expect([...bytes.slice(-3)]).toEqual([65, 255, 0]);
  });
  it.each([
    { offset: 0, total: 1, data: btoa("AB") },
    { offset: 0, total: 2, data: btoa("A") },
    { offset: 1, total: 1, data: btoa("A") },
  ])("rejects a mismatched range %o", async (data) => {
    vi.spyOn(commands, "fsReadRange").mockResolvedValueOnce({ status: "ok", data });
    await expect(readPreviewBytes("/p/a.pdf", 1)).rejects.toThrow("changed");
  });
  it("rejects a short range and never starts cancelled reads", async () => {
    const read = vi
      .spyOn(commands, "fsReadRange")
      .mockResolvedValue({ status: "ok", data: { offset: 0, total: 2, data: "AA==" } });
    await expect(readPreviewBytes("/p/a.pdf", 2)).rejects.toThrow("changed");
    const cancel = new AbortController();
    cancel.abort();
    await expect(readPreviewBytes("/p/a.pdf", 2, cancel.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(read).toHaveBeenCalledTimes(1);
  });
});

describe("PDF actions", () => {
  it("offers Preview for one local Mac PDF, using the selected path independently of the active tab", async () => {
    const platform = usePlatform.getState().os;
    const allowed = vi.spyOn(fileManager, "canOpenWithSystemApp").mockReturnValue(true);
    const open = vi.spyOn(commands, "fsOpenInPreview").mockResolvedValue({ status: "ok", data: null });
    const off = activate();
    const path = "/p/Manual.PDF";
    try {
      usePlatform.setState({ os: "macos" });
      const items = (paths: string[], dirs?: boolean[]) => resolveMenuItems(menuGroupItems("openIn", { paths, dirs }));
      const preview = items([path]).find((item) => item.label === "Preview");
      expect(preview?.disabled).toBe(false);
      preview?.run?.();
      expect(open).toHaveBeenCalledWith(path);
      for (const selection of [
        items([]),
        items([path], [true]),
        items([path, "/p/other.pdf"]),
        items(["/p/file.md"]),
      ]) {
        expect(selection.some((item) => item.label === "Preview")).toBe(false);
      }
      usePlatform.setState({ os: "linux" });
      expect(items([path]).some((item) => item.label === "Preview")).toBe(false);
      usePlatform.setState({ os: "macos" });
      allowed.mockReturnValue(false);
      expect(items([path]).some((item) => item.label === "Preview")).toBe(false);
      expect(await executeAction("pdf.preview", { path })).toBe(false);
      expect(open).toHaveBeenCalledTimes(1);
    } finally {
      usePlatform.setState({ os: platform });
      off();
    }
  });

  it("keeps commands tab-local and disables navigation outside the available range", async () => {
    const off = activate();
    const zoom = vi.fn();
    const tab = {
      path: "/p/a.pdf",
      view: { page: 1, pages: 1, fit: false, scale: 5, width: 640 },
      zoom,
      find: vi.fn(),
      next: vi.fn(),
      previous: vi.fn(),
      goToPage: vi.fn(),
      previewError: vi.fn(),
    };
    const close = publishPdf("first", tab);
    const other = publishPdf("second", { ...tab, view: { ...tab.view, pages: 3, scale: 0.1 }, zoom: vi.fn() });
    try {
      expect(await executeAction("pdf.goToPage", "first")).toBe(false);
      expect(await executeAction("pdf.zoomIn", "first")).toBe(false);
      expect(await executeAction("pdf.zoomOut", "second")).toBe(false);
      expect(await executeAction("pdf.zoom75", "first")).toBe(true);
      expect(zoom).toHaveBeenCalledWith(0.75);
      expect(await executeAction("pdf.goToPage", "second")).toBe(true);
      expect(tab.goToPage).toHaveBeenCalledOnce();
      close();
      expect(await executeAction("pdf.zoom75", "first")).toBe(false);
      expect(await executeAction("pdf.zoom75", "second")).toBe(true);
      expect(zoom).toHaveBeenCalledOnce();
    } finally {
      close();
      other();
      off();
    }
  });
});
