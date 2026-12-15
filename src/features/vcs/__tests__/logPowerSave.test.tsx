import { act, render, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LogQuery } from "@/bindings";
import { useProject } from "@/platform/project";
import { LogView } from "../GitLog";
import { DEFAULT_LOG_OPTIONS, useLogOptions } from "../logOptions";
import { emptyFilters, loadMore, PAGE, reloadLog, useGitLog } from "../logStore";
import { commitKey, type RepoCommit } from "../multiRoot";
import { branchLines, useVcs } from "../store";

const api = vi.hoisted(() => ({ read: vi.fn(), cancel: vi.fn() }));
vi.mock("@/platform/ipc", async (original) => {
  const real = await original<typeof import("@/platform/ipc")>();
  const read =
    (name: string) =>
    (...args: unknown[]) =>
      api.read(name, ...args);
  return {
    ...real,
    commands: {
      ...real.commands,
      vcsBranches: read("branches"),
      vcsLog: read("log"),
      vcsLogRefs: read("refs"),
      vcsTags: read("tags"),
      vcsConfigGet: read("config"),
      cancelRequest: api.cancel,
    },
  };
});

const roots = Array.from({ length: 144 }, (_, i) => "/project/r" + i);
const ok = (data: unknown) => ({ status: "ok", data });
const commit = (id: string) => ({
  id,
  shortId: id,
  parents: [],
  refs: [],
  author: "a",
  email: "",
  summary: id,
  message: id,
  timeMs: 0,
});
const settings = useProject.getState().settings;
beforeEach(() => {
  useProject.setState({ settings: { general: { powerSaveMode: true } } });
  useVcs.setState({
    root: "/project",
    repo: roots[0],
    roots,
    available: true,
    branchesLoaded: true,
    branches: [],
    branch: null,
  });
  useGitLog.setState({
    shownLog: "log",
    tab: "log",
    logTabs: [],
    commits: [],
    filters: emptyFilters(),
    selection: [],
    selected: null,
    done: false,
    loading: false,
    error: null,
    branchScope: "/project",
    generation: useGitLog.getState().generation + 1,
  });
  useLogOptions.setState({ ...DEFAULT_LOG_OPTIONS, showBranches: true, showDetails: false });
  api.read.mockReset();
  api.cancel.mockReset().mockResolvedValue(undefined);
});
afterEach(() => useProject.setState({ settings }));

it("shares one limit across the mounted log, filters and branch tree and keeps every root", async () => {
  let pending = 0,
    peak = 0;
  api.read.mockImplementation(async (name: string) => {
    peak = Math.max(peak, ++pending);
    await Promise.resolve();
    --pending;
    return ok(name === "log" ? [commit("tip")] : name === "refs" ? {} : name === "config" ? null : []);
  });
  render(<LogView />);
  await waitFor(() => expect(useGitLog.getState().commits.map(commitKey)).toEqual(roots.map((r) => r + "\0tip")));
  expect(peak).toBe(2);
  expect(api.read.mock.calls.filter(([op]) => op === "branches")).toHaveLength(roots.length);
  await act(async () => {
    await branchLines(roots[0]!);
  });
  expect(api.read.mock.calls.filter(([op]) => op === "branches")).toHaveLength(roots.length + 1);
});

it("does not limit or share reads with Power Save Mode off", async () => {
  useProject.setState({ settings: { general: { powerSaveMode: false } } });
  api.read.mockResolvedValue(ok([]));
  const jobs = [...roots, roots[0]!].map((root) => branchLines(root));
  expect(api.read).toHaveBeenCalledTimes(jobs.length);
  await Promise.all(jobs);
});

it.each(["mixed", "one busy root"])(
  "reuses only visible identities while paging and rereads them on refresh (%s)",
  async (shape) => {
    useVcs.setState({ roots: roots.slice(0, 8) });
    let prefix = "first";
    api.read.mockImplementation(async (op: string, repo: string, arg: LogQuery | string) => {
      if (op === "config") return ok(prefix + repo + arg);
      if (op !== "log") return ok([]);
      return ok(
        Array.from({ length: PAGE }, (_, i) => {
          const seq = i + (arg as LogQuery).skip;
          return { ...commit(String(seq)), timeMs: shape === "mixed" ? 1000 - seq : 0 };
        }),
      );
    });
    await reloadLog();
    api.read.mockClear();
    prefix = "second";
    await loadMore();
    const queried = new Set(api.read.mock.calls.filter(([op]) => op === "config").map(([, root]) => root));
    expect(queried).toEqual(new Set(shape === "mixed" ? [] : roots.slice(1, 8)));
    const rows = () => useGitLog.getState().commits as RepoCommit[];
    expect(rows()).toHaveLength(2 * PAGE);
    expect(rows().every((c) => c.user === "first" + c.repo + "user.email")).toBe(true);
    expect(new Set(rows().map(commitKey)).size).toBe(2 * PAGE);
    await reloadLog();
    expect(rows().every((c) => c.user === "second" + c.repo + "user.email")).toBe(true);
  },
);

it("releases failed reads and keeps successful roots in order", async () => {
  api.read.mockImplementation(async (op: string, repo: string) => {
    if (op === "log" && repo === roots[1]) throw new Error("unavailable");
    return ok(op === "log" ? [commit("tip")] : op === "config" ? null : []);
  });
  await reloadLog();
  expect(useGitLog.getState().error).toContain("unavailable");
  expect(useGitLog.getState().commits.map(commitKey)).toEqual(
    roots.filter((r) => r !== roots[1]).map((r) => r + "\0tip"),
  );
});

it("cancels running history and skips queued calls when a new filter replaces it", async () => {
  let release!: () => void;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });
  const started: number[] = [];
  api.read.mockImplementation(async (op: string, _repo: string, q: LogQuery) => {
    if (op !== "log") return ok(op === "config" ? null : []);
    if (!q.text) {
      started.push(q.request!);
      await hold;
    }
    return ok([commit(q.text || "old")]);
  });
  const first = reloadLog();
  await vi.waitFor(() => expect(started).toHaveLength(2));
  useGitLog.setState({ filters: { ...emptyFilters(), text: "new" } });
  const second = reloadLog();
  release();
  await Promise.all([first, second]);
  expect(started).toHaveLength(2);
  expect(api.cancel.mock.calls.map(([id]) => id)).toEqual(started);
  expect(useGitLog.getState().commits.map((c) => c.id)).toEqual(roots.map(() => "new"));
});
