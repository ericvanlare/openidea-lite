import { afterEach, expect, it, vi } from "vitest";
import { IpcError } from "@/platform/ipc";
import { resolveFileEditor } from "@/workbench/contributions";

const call = vi.hoisted(() => vi.fn());
vi.mock("@/platform/ipc", async (importOriginal) => {
  const ipc = await importOriginal<typeof import("@/platform/ipc")>();
  return { ...ipc, call, commands: { ...ipc.commands, fsProbe: vi.fn() } };
});

const { activate } = await import("./index");

afterEach(() => vi.restoreAllMocks());

it("leaves a file that doesn't exist yet to the text editor without a provider warning", async () => {
  call.mockRejectedValue(new IpcError({ kind: "notFound", message: "missing", data: null }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const off = activate();
  try {
    expect(await resolveFileEditor("/p/src/new.cpp")).toBeNull();
    expect(warn).not.toHaveBeenCalled();
  } finally {
    off();
  }
});

it("still reports other probe failures", async () => {
  call.mockRejectedValue(new IpcError({ kind: "permissionDenied", message: "denied", data: null }));
  const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  const off = activate();
  try {
    expect(await resolveFileEditor("/p/src/locked.bin")).toBeNull();
    expect(warn).toHaveBeenCalledWith("file editor provider viewers.hex failed", expect.any(IpcError));
  } finally {
    off();
  }
});

it("routes supported workbooks before the binary fallback and leaves text tables alone", async () => {
  call.mockClear().mockResolvedValue({ size: 12, binary: false, tooLarge: false });
  const off = activate();
  try {
    const books = ["xlsx", "xls", "xlsm", "xlsb", "ods", "NuMbErS"].map((ext) => "/p/view." + ext);
    const resolved = await Promise.all(books.map((path) => resolveFileEditor(path)));
    expect(resolved.map((r) => r?.input.path)).toEqual(books);
    expect(resolved.every((r) => r?.input.kind === "spreadsheet")).toBe(true);
    expect(call).not.toHaveBeenCalled();
    expect(await resolveFileEditor("/p/a.tsv")).toBeNull();
    expect(await resolveFileEditor("/p/a.csv")).toBeNull();
  } finally {
    off();
  }
});
