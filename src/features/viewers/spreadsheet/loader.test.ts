import { afterEach, expect, it, vi } from "vitest";
import { loadSpreadsheet } from "./loader";
import { FILE_LIMIT } from "./model";

const { probe, range } = vi.hoisted(() => ({ probe: vi.fn(), range: vi.fn() }));
vi.mock("@/platform/ipc", () => ({
  commands: { fsProbe: probe, fsReadRange: range },
  call: (result: unknown) => result,
}));
const path = "/work/Records.xlsx";

afterEach(() => {
  vi.resetAllMocks();
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

it("checks file size before any reads and detects a changed or short range", async () => {
  const { signal } = new AbortController();
  probe.mockResolvedValueOnce({ size: FILE_LIMIT + 1 }).mockResolvedValue({ size: 2 });
  expect(await loadSpreadsheet(path, signal)).toEqual({ error: "large" });
  expect(range).not.toHaveBeenCalled();
  range
    .mockResolvedValueOnce({ offset: 0, total: 3, data: "AQI=" })
    .mockResolvedValueOnce({ offset: 0, total: 2, data: "AQ==" });
  expect(await loadSpreadsheet(path, signal)).toEqual({ error: "invalid" });
  expect(await loadSpreadsheet(path, signal)).toEqual({ error: "invalid" });
});

it("cancels between chunks", async () => {
  const ctrl = new AbortController();
  probe.mockResolvedValue({ size: FILE_LIMIT });
  range.mockImplementation(() => {
    ctrl.abort();
    return Promise.resolve({});
  });
  await expect(loadSpreadsheet(path, ctrl.signal)).rejects.toMatchObject({ name: "AbortError" });
  expect(range).toHaveBeenCalledExactlyOnceWith(path, 0, 1024 * 1024);
});

it("terminates workers on close and timeout", async () => {
  vi.useFakeTimers();
  const close = vi.fn();
  vi.stubGlobal(
    "Worker",
    class {
      terminate = close;
      postMessage() {}
    },
  );
  probe.mockResolvedValue({ size: 2 });
  range.mockResolvedValue({ offset: 0, total: 2, data: "AQI=" });
  const ctrl = new AbortController();
  const first = loadSpreadsheet(path, ctrl.signal);
  await vi.advanceTimersByTimeAsync(1);
  ctrl.abort();
  await first;
  expect(close).toHaveBeenCalledTimes(1);
  const second = loadSpreadsheet(path, new AbortController().signal);
  await vi.advanceTimersByTimeAsync(20000);
  expect(await second).toEqual({ error: "timeout" });
  expect(close).toHaveBeenCalledTimes(2);
  expect(vi.getTimerCount()).toBe(0);
});
