import { afterEach, expect, it, vi } from "vitest";
import { commands } from "@/platform/ipc";
import * as services from "@/workbench/contributions";
import * as dialogs from "@/workbench/messages";
import { coordinateRelaunch, holdForUpdate, type UpdateWindow } from "../updateClose";

afterEach(() => {
  vi.restoreAllMocks();
  vi.useRealTimers();
});

function rehearsal() {
  const order: string[] = [];
  const peer = (id: string) => {
    const vote = {
      runs: "[17]",
      decide: vi.fn(async (jobs: boolean) => {
        order.push("ask " + id + (jobs ? " jobs" : ""));
        return true;
      }),
      save: vi.fn(async () => {
        order.push("save " + id);
        return true;
      }),
      check: vi.fn(async () => true),
    };
    const release = vi.fn();
    const hold = vi.fn(async (signal: AbortSignal) => {
      signal.addEventListener("abort", release);
      return vote;
    });
    return { id, vote, release, hold };
  };
  const a = peer("a"),
    b = peer("b");
  const members = vi.fn(async (): Promise<UpdateWindow[]> => [a, b]);
  const commit = vi.fn(() => {
    order.push("commit");
    return true;
  });
  const authorized = vi.fn(() => true);
  return {
    a,
    b,
    commit,
    authorized,
    members,
    order,
    start: () => coordinateRelaunch(members, authorized, commit, 1000),
  };
}

it("asks once about global jobs and waits for every decision before saving", async () => {
  const { start, order, a, b } = rehearsal();
  expect(await start()).toBe(true);
  expect(order).toEqual(["ask a jobs", "ask b", "save a", "save b", "commit"]);
  for (const p of [a, b]) expect(p.release).toHaveBeenCalledOnce();
});

it.each(["veto", "missing", "new window", "reload", "offer", "run", "edit", "save", "query"] as const)(
  "cancels and releases both holds on %s",
  async (reason) => {
    const { a, b, commit, start, members, authorized } = rehearsal();
    if (reason === "veto") b.vote.decide.mockResolvedValue(false);
    if (reason === "missing") members.mockResolvedValueOnce([a, b]).mockResolvedValue([a]);
    if (reason === "new window") members.mockResolvedValueOnce([a, b]).mockResolvedValue([a, b, { ...a, id: "c" }]);
    if (reason === "reload") members.mockResolvedValueOnce([a, b]).mockResolvedValue([a, { ...b, id: "different" }]);
    if (reason === "offer")
      b.vote.decide.mockImplementation(async () => {
        authorized.mockReturnValue(false);
        return true;
      });
    if (reason === "run") b.vote.runs = "[19]";
    if (reason === "edit") a.vote.check.mockResolvedValueOnce(true).mockResolvedValue(false);
    if (reason === "save") a.vote.save.mockRejectedValue(Error("read-only"));
    if (reason === "query")
      b.hold.mockImplementation(async (signal) => {
        signal.addEventListener("abort", b.release);
        throw Error("missing state");
      });
    expect(await start()).toBe(false);
    expect(commit).not.toHaveBeenCalled();
    if (reason !== "edit" && reason !== "save") expect(a.vote.save).not.toHaveBeenCalled();
    for (const p of [a, b]) expect(p.release).toHaveBeenCalledOnce();
  },
);

it("a timed out answer cannot enter the next attempt", async () => {
  vi.useFakeTimers();
  const { a, b, start, commit } = rehearsal();
  let reply!: (ok: boolean) => void;
  b.vote.decide.mockReturnValueOnce(new Promise<boolean>((resolve) => (reply = resolve)));
  const pending = start();
  expect(await start()).toBe(false);
  await vi.advanceTimersByTimeAsync(1000);
  expect(await pending).toBe(false);
  expect(a.release).toHaveBeenCalledOnce();
  expect(await start()).toBe(true);
  reply(true);
  await vi.advanceTimersByTimeAsync(1);
  expect(commit).toHaveBeenCalledOnce();
  expect(a.vote.save).toHaveBeenCalledOnce();
});

it("a real hold detects replacement of a job with the same name and restores input", async () => {
  const resume = vi.fn();
  const editor = {
    suspendAutoSave: () => resume,
    saveAll: vi.fn(),
    prepareClose: vi.fn(),
    openTabs: () => [],
    dirtyDocumentIds: () => [],
  };
  vi.spyOn(services, "maybeEditorService").mockReturnValue(editor as unknown as services.EditorService);
  vi.spyOn(commands, "windowCloseContext").mockResolvedValue({
    batch: false,
    windows: 2,
    quitting: false,
    hasDocumentWindows: false,
  });
  vi.spyOn(commands, "termList").mockResolvedValue([]);
  const job = { id: 1, pid: 111, name: "dev", running: true, configId: "dev", pty: false };
  const jobs = vi.spyOn(commands, "runList").mockResolvedValue([job]);
  vi.spyOn(dialogs, "ask").mockResolvedValue({ button: "terminate", checked: false });
  const abort = new AbortController();
  try {
    const hold = await holdForUpdate(abort.signal);
    expect(await hold.decide(true)).toBe(true);
    jobs.mockResolvedValue([{ ...job, id: 2, pid: 112 }]);
    expect(await hold.check()).toBe(false);
    expect(editor.prepareClose).not.toHaveBeenCalled();
    expect(document.body.hasAttribute("inert")).toBe(true);
  } finally {
    abort.abort();
  }
  expect(document.body.hasAttribute("inert")).toBe(false);
  expect(resume).toHaveBeenCalledOnce();
});
