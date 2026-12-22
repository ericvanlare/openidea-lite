import { act, render, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { LogQuery } from "@/bindings";
import { useProject } from "@/platform/project";
import { deferred } from "@/test/deferred";
import { menuGroupItems } from "@/workbench/contributions";
import { trackFileHistory } from "../fileRevisions";
import { registerOpenOnRemote } from "../openOnRemote";
import { LogView } from "../GitLog";
import { DEFAULT_LOG_OPTIONS, useLogOptions } from "../logOptions";
import { emptyFilters, loadMore, PAGE, reloadLog, useGitLog } from "../logStore";
import { commitKey, type RepoCommit } from "../multiRoot";
import { branchLines, clearGitRefCaches, knownGitBranches, useVcs } from "../store";
import { useBranchWorktrees } from "../worktrees";
import { WorktreesPanel } from "../WorktreesPanel";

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
      vcsRemotes: read("remotes"),
      vcsRevisionFiles: read("files"),
      vcsBranches: read("branches"),
      vcsWorktrees: read("worktrees"),
      vcsLog: read("log"),
      vcsLogRefs: read("refs"),
      vcsLogUsers: read("users"),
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
    branchRoot: roots[0],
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

it("shares startup slots and reads remote links once when roots and upstream arrive together", async () => {
  let pending = 0,
    peak = 0;
  api.read.mockImplementation(async (op: string) => {
    peak = Math.max(peak, ++pending);
    await Promise.resolve();
    --pending;
    return ok(op === "remotes" ? [{ name: "origin", url: "https://github.com/org/app" }] : []);
  });
  useVcs.setState({ roots: [], statusLoaded: false });
  const stopLinks = registerOpenOnRemote();
  const stopHistory = trackFileHistory();
  try {
    useVcs.setState({ roots });
    useVcs.setState({ branch: { upstream: "origin/main" } as never, statusLoaded: true });
    await Promise.resolve();
    await branchLines(roots[0]!);
    expect(peak).toBe(2);
    for (const name of ["remotes", "files"]) {
      expect(api.read.mock.calls.filter(([op]) => op === name).map(([, root]) => root)).toEqual(roots);
    }
  } finally {
    stopHistory();
    stopLinks();
    useVcs.setState({ statusLoaded: false });
  }
});

it("keeps the selected remote link when the previous upstream replies last", async () => {
  const root = roots[0]!;
  const preview = (repo = root) =>
    menuGroupItems("copyPath", { paths: [repo + "/a.ts"] }).find(
      (item) => "id" in item && item.id === "vcs.copyRemoteLink",
    );
  const remotes = ok([
    { name: "origin", url: "https://github.com/org/old" },
    { name: "fork", url: "https://github.com/org/new" },
  ]);
  let finish!: () => void;
  const old = new Promise<typeof remotes>((resolve) => {
    finish = () => resolve(remotes);
  });
  api.read.mockReturnValueOnce(old).mockResolvedValue(remotes);
  useVcs.setState({ roots: roots.slice(0, 2), branch: { upstream: "origin/main" } as never });
  const stop = registerOpenOnRemote();
  try {
    await waitFor(() => expect(api.read).toHaveBeenCalledWith("remotes", root));
    useVcs.setState({ branch: { upstream: "fork/topic" } as never });
    const latest = { preview: "https://github.com/org/new/blob/topic/a.ts" };
    await waitFor(() => expect(preview()).toMatchObject(latest));
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(preview()).toMatchObject(latest);
    // Switching between repositories tracking the same branch changes which uses the fork.
    useVcs.setState({ repo: roots[1], branchRoot: roots[1] });
    await waitFor(() => expect(preview(roots[1])).toMatchObject(latest));
  } finally {
    finish();
    stop();
  }
});

it("shares one limit across the mounted log, filters and branch tree and keeps every root", async () => {
  useVcs.setState({ branchesLoaded: false });
  let pending = 0,
    peak = 0;
  api.read.mockImplementation(async (name: string) => {
    peak = Math.max(peak, ++pending);
    await Promise.resolve();
    --pending;
    if (name === "branches") return ok([{ name: "main", current: true, remote: false, commit: "tip" }]);
    return ok(name === "log" ? [commit("tip")] : name === "refs" ? {} : name === "config" ? null : []);
  });
  render(<LogView />);
  await waitFor(() => expect(useGitLog.getState().commits.map(commitKey)).toEqual(roots.map((r) => r + "\0tip")));
  expect(peak).toBe(2);
  expect(api.read.mock.calls.filter(([op]) => op === "worktrees").map(([, repo]) => repo)).toEqual(roots);
  expect(api.read.mock.calls.filter(([op]) => op === "branches")).toHaveLength(roots.length);
  await act(async () => {
    await branchLines(roots[0]!);
  });
  expect(api.read.mock.calls.filter(([op]) => op === "branches")).toHaveLength(roots.length + 1);
});

it.each(["branch tree", "worktrees panel"])("skips queued worktree lookups after the %s closes", async (viewName) => {
  api.read.mockResolvedValue(ok([]));
  const view = viewName === "branch tree" ? renderHook(() => useBranchWorktrees()) : render(<WorktreesPanel />);
  view.unmount();
  // A later read drains the shared queue, including any obsolete worktree requests.
  await branchLines(roots[0]!);
  expect(api.read.mock.calls.filter(([op]) => op === "worktrees")).toHaveLength(2);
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

it("skips author history when a filter is replaced during config reads", async () => {
  const hold = deferred<void>();
  const selected = roots.slice(0, 3);
  useVcs.setState({ roots: selected });
  useGitLog.setState({ filters: { ...emptyFilters(), authors: ["old"] } });
  api.read.mockImplementation(async (op: string) => {
    if (op === "config") await hold.promise;
    return ok(op === "log" ? [commit("tip")] : op === "config" ? null : []);
  });
  const first = reloadLog();
  await vi.waitFor(() => expect(api.read).toHaveBeenCalledWith("config", roots[0], "user.email"));
  useGitLog.setState({ filters: emptyFilters() });
  const second = reloadLog();
  hold.resolve();
  await Promise.all([first, second]);
  expect(api.read.mock.calls.filter(([op]) => op === "users")).toHaveLength(0);
  expect(useGitLog.getState().commits.map(commitKey)).toEqual(selected.map((r) => r + "\0tip"));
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

// Opt in after building the lite_git_log example. No Tauri process or existing checkouts.
it.runIf(process.env.LITE_GIT_LOG_BENCH === "1")(
  "compares the same log on generated Git roots",
  async () => {
    const { spawn } = await import("node:child_process");
    const { appendFileSync } = await import("node:fs");
    const { resolve } = await import("node:path");
    const { createInterface } = await import("node:readline");
    const { setTimeout: delay } = await import("node:timers/promises");
    const binary = resolve(process.env.CARGO_TARGET_DIR ?? "target", "release/examples/lite_git_log");
    const child = spawn(binary, [], {
      stdio: ["pipe", "pipe", "inherit"],
      env: {
        PATH: process.env.PATH,
        TMPDIR: process.env.TMPDIR,
        GIT_CONFIG_GLOBAL: "/dev/null",
        GIT_CONFIG_NOSYSTEM: "1",
        GIT_TERMINAL_PROMPT: "0",
      },
    });
    const pending = new Map<number, (data: unknown) => void>();
    let id = 0;
    const done = new Promise<void>((resolve, reject) => {
      child.on("error", reject);
      child.stdin.on("error", reject);
      child.on("close", (code) =>
        code === 0 && !pending.size ? resolve() : reject(new Error("Git benchmark stopped with code " + code)),
      );
    });
    createInterface({ input: child.stdout }).on("line", (line) => {
      const [num, data] = JSON.parse(line);
      pending.get(num)!(data);
      pending.delete(num);
    });
    const selected = roots.slice(0, 16);
    const send = (name: string, repo = selected[0]!, query: unknown = null) =>
      new Promise<unknown>((resolve) => {
        pending.set(++id, resolve);
        child.stdin.write(JSON.stringify([id, name, selected.indexOf(repo), query]) + "\n");
      });
    useVcs.setState({ roots: selected });
    let expected: string | undefined;
    const run = async (powerSaveMode: boolean, round: number) => {
      useProject.setState({ settings: { general: { powerSaveMode } } });
      clearGitRefCaches();
      useVcs.setState({ branchesLoaded: false, branches: [] });
      useGitLog.setState({
        commits: [],
        done: false,
        loading: false,
        error: null,
        generation: useGitLog.getState().generation + 1,
      });
      const counts: Record<string, number> = {};
      let peak = 0;
      api.read.mockImplementation(async (op: string, repo: string, query: unknown) => {
        counts[op] = (counts[op] ?? 0) + 1;
        const reply = send(op, repo, query);
        peak = Math.max(peak, pending.size);
        return ok(await reply);
      });
      await send("start");
      const view = render(<LogView />);
      try {
        const until = Date.now() + 10000;
        while (pending.size || useGitLog.getState().loading) {
          if (Date.now() > until) throw new Error("Git Log did not settle");
          // oxlint-disable-next-line no-await-in-loop -- flush effects including automatic pagination
          await act(async () => {
            await delay(2);
          });
        }
        const stats = await send("end");
        const rows = useGitLog.getState().commits as RepoCommit[];
        // The fixture interleaves 15 histories by timestamp. Root 15 follows root 0 on ties.
        const ordered = rows.every((c, i) => {
          const repo = i % 16 === 15 ? 15 : 14 - (i % 16);
          return c.repo === selected[repo] && c.summary === `Commit ${95 - Math.floor(i / 16)} repository ${repo % 15}`;
        });
        // Power Save can leave refBranches lazy. Compare the branches visible to the commit menu.
        const visible = JSON.stringify(
          rows.map((c) => ({
            ...c,
            refBranches:
              c.refBranches ??
              knownGitBranches(c.repo ?? null)?.filter((b) => b.commit === c.id && c.refs.includes(b.name)) ??
              [],
          })),
        );
        expected ??= visible;
        const matches = useGitLog.getState().error === null && visible === expected;
        const unique = new Set(rows.map(commitKey)).size;
        const result = { round, powerSaveMode, stats, peak, counts, rows: rows.length, unique, ordered, matches };
        if (process.env.LITE_GIT_LOG_REPORT)
          appendFileSync(process.env.LITE_GIT_LOG_REPORT, JSON.stringify(result) + "\n");
        expect(rows).toHaveLength(PAGE * 2);
        expect(unique).toBe(rows.length);
        expect(ordered && matches).toBe(true);
        console.log("RESULT", JSON.stringify(result));
      } finally {
        view.unmount();
      }
      await delay(180);
    };
    try {
      for (let round = 0; round <= 6; round++) {
        const first = round % 2 === 1;
        // oxlint-disable-next-line no-await-in-loop -- alternate in pairs with a warmup pair first
        await Promise.race([done, run(first, round).then(() => run(!first, round))]);
      }
    } finally {
      child.stdin.end();
      await done;
    }
  },
  // Allow for fixture setup and 14 trials on shared runners. Each load still has a 10 s deadline.
  180_000,
);
