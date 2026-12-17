/** Explicit update relaunch. Ordinary Quit keeps its own close policy. */
import { usePairedHost } from "@/platform/hostCommands";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { isRemoteWindow, useRemoteProgress } from "@/platform/remote";
import {
  maybeAgentsService,
  maybeEditorService,
  runningAgentTasks,
  runningProcesses,
  useDebugRunSessions,
} from "@/workbench/contributions";
import { ask } from "@/workbench/messages";
import {
  closing,
  dirtyDocumentIds,
  freezeInput,
  raiseWindowForPrompts,
  terminatePrompt,
  unsavedPrompt,
} from "./closeGuard";

export interface UpdateHold {
  runs: string;
  revisions?(): Record<number, [number, boolean]>;
  decide(confirmRuns: boolean): Promise<boolean>;
  check(): Promise<boolean>;
  save(): Promise<boolean>;
}

export interface UpdateWindow {
  /** Unique for the life of this webview, including across reloads of the same label. */
  id: string;
  hold(signal: AbortSignal): Promise<UpdateHold>;
}

let pending = false;

/** All effects except explicitly approved saves belong to a single native handoff.
 * The caller must recheck the ready offer, window generation and work at that boundary. */
export async function coordinateRelaunch(
  windows: () => Promise<UpdateWindow[]>,
  current: () => boolean,
  handoff: () => boolean | Promise<boolean>,
  timeout = 120_000,
): Promise<boolean> {
  if (pending || !current()) return false;
  pending = true;
  const attempt = new AbortController();
  const { signal } = attempt;
  const timer = setTimeout(() => attempt.abort(), timeout);
  const stop = new Promise<false>((resolve) => signal.addEventListener("abort", () => resolve(false)));
  async function prepare() {
    const peers = await windows();
    const ids = new Set(peers.map((w) => w.id));
    if (!ids.size || ids.size !== peers.length || signal.aborted) return false;
    const holds = await Promise.all(peers.map((w) => w.hold(signal)));
    if (holds.some((h) => h.runs !== holds[0]!.runs)) return false;
    const valid = async () => {
      if (signal.aborted || !current()) return false;
      const checked = await Promise.all(holds.map((h) => h.check()));
      const live = (await windows()).map((w) => w.id);
      return (
        !signal.aborted &&
        current() &&
        checked.every(Boolean) &&
        live.length === ids.size &&
        live.every((id) => ids.has(id)) &&
        new Set(live).size === ids.size
      );
    };
    // One visible dialog at a time. No peer can release another window's hold.
    for (const h of holds) {
      // oxlint-disable-next-line no-await-in-loop
      if (signal.aborted || !current() || !(await h.decide(h === holds[0]))) return false;
    }
    if (!(await valid())) return false;
    for (const h of holds) {
      // oxlint-disable-next-line no-await-in-loop
      if (signal.aborted || !current() || !(await h.save())) return false;
    }
    if (!(await valid()) || signal.aborted || !current()) return false;
    return handoff();
  }
  try {
    return await Promise.race([prepare(), stop]);
  } catch {
    return false;
  } finally {
    clearTimeout(timer);
    attempt.abort();
    pending = false;
  }
}

let held = false;

/** Reserve local text editors and known native runs. Never call prepareClose on a notebook
 * during a vote. Unidentified work, active terminals, agents and remote sessions defer to Quit. */
export async function holdForUpdate(signal: AbortSignal, authorize?: () => Promise<void>): Promise<UpdateHold> {
  signal.throwIfAborted();
  const editor = maybeEditorService();
  if (held || closing || !editor?.suspendAutoSave || document.body.inert) throw Error("Window busy");
  const saveAll = editor.saveAll.bind(editor);
  const resume = editor.suspendAutoSave();
  held = true;
  let thaw: (() => void) | undefined;
  signal.addEventListener(
    "abort",
    () => {
      held = false;
      thaw?.();
      resume();
    },
    { once: true },
  );
  const revisions = () => editor.updateRevisions?.();
  const project = useProject.getState().project;
  async function snapshot() {
    signal.throwIfAborted();
    const s = useProject.getState();
    if (
      closing ||
      s.opening ||
      s.project !== project ||
      isRemoteWindow() ||
      useRemoteProgress.getState().location ||
      usePairedHost.getState() ||
      !maybeAgentsService()?.readyForUpdate?.() ||
      maybeEditorService() !== editor ||
      useDebugRunSessions.getState().sessions.length ||
      editor?.untitledDirtyDocumentIds?.().length ||
      editor?.openTabs?.().some((tab) => tab.input.kind !== "file")
    )
      throw Error("Use normal quit");
    const [ctx, terms, runs, debug, tasks, providers, docs] = await Promise.all([
      commands.windowCloseContext(),
      commands.termList(),
      commands.runList(),
      call(commands.debugSessions()),
      runningAgentTasks(),
      runningProcesses(),
      Promise.all(
        [...dirtyDocumentIds()].map(async (id) => {
          const { version, dirty } = await call(commands.docSnapshot(id));
          if (!dirty) throw Error("Edit pending");
          return [id, version];
        }),
      ),
    ]);
    signal.throwIfAborted();
    const live = runs.filter((r) => r.running).sort((a, b) => a.id - b.id);
    if (
      ctx.batch ||
      ctx.hasDocumentWindows ||
      ctx.quitting ||
      terms.length ||
      debug.length ||
      tasks.length ||
      live.some((r) => r.pid === null) ||
      providers.some((p) => !live.some((r) => r.name === p.name))
    )
      throw Error("Use normal quit");
    const local = revisions();
    if (!local || docs.some(([id, version]) => !local.some(([doc, v]) => doc === id && v === version)))
      throw Error("Edit pending");
    return { local, runs: live.map(({ id, pid, name }) => ({ id, pid, name })), docs };
  }
  const original = await snapshot();
  let save = false;
  const check = async () => JSON.stringify(await snapshot()) === JSON.stringify(original);
  return {
    check,
    runs: JSON.stringify(original.runs),
    revisions() {
      editor?.flushSession?.();
      return Object.fromEntries(
        original.local.map(([doc, version]) => [doc!, [version!, original.docs.some(([id]) => doc === id)]]),
      );
    },
    async decide(confirmRuns) {
      signal.throwIfAborted();
      if ((confirmRuns && original.runs.length) || original.docs.length) await raiseWindowForPrompts();
      if (confirmRuns && original.runs.length) {
        const prompt = terminatePrompt(original.runs.map((r) => r.name));
        if ((await ask({ ...prompt, checkbox: undefined, signal })).button !== "terminate") return false;
      }
      if (original.docs.length) {
        const { button } = await ask({ ...unsavedPrompt(original.docs.length, project?.name ?? null), signal });
        if (button !== "save" && button !== "discard") return false;
        save = button === "save";
      }
      signal.throwIfAborted();
      thaw = freezeInput();
      return check();
    },
    async save() {
      if (save) {
        if (!(await check())) return false;
        signal.throwIfAborted();
        await authorize?.();
        signal.throwIfAborted();
        if (JSON.stringify(revisions()) !== JSON.stringify(original.local)) return false;
        await saveAll();
        original.docs = [];
      }
      return check();
    },
  };
}
