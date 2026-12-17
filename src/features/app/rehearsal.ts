/** Transport for the isolated macOS rehearsal. Votes go directly to the native owner. */
import { getAllWindows, getCurrentWindow } from "@tauri-apps/api/window";
import { call, commands } from "@/platform/ipc";
import { useProject } from "@/platform/project";
import { t, tx } from "@/platform/i18n";
import { notifications } from "@/workbench/contributions";
import { coordinateRelaunch, holdForUpdate, type UpdateHold } from "./updateClose";

const native = (action: string, token: string, data = "") => call(commands.appLiteUpdate(action, token, data));
const label = getCurrentWindow().label;
const id = crypto.randomUUID();
const bus = new BroadcastChannel("lite-rehearsal");
const pending = new Map<string, (reply: Message) => void>();
let active:
  | {
      attempt: string;
      controller: AbortController;
      hold?: UpdateHold;
      from: string;
      phase: "hold" | "decide" | "save" | "vote" | "busy";
    }
  | undefined;

interface Message {
  to: string;
  from: string;
  request: string;
  op: "id" | "hold" | "decide" | "check" | "save" | "vote" | "abort" | "reply";
  peer?: string;
  attempt: string;
  confirm?: boolean;
  result?: string | boolean;
}

function send(msg: Message) {
  if (msg.to === label) queueMicrotask(() => void handle(msg));
  else bus.postMessage(msg);
}

async function receive(m: Message) {
  if (m.op === "id") return id;
  if (m.peer !== id) return false;
  const valid = async () => {
    await native("valid", m.attempt, JSON.stringify([m.from, id]));
  };
  if (m.op === "hold") {
    if (active) return false;
    const controller = new AbortController();
    active = { attempt: m.attempt, controller, from: m.from, phase: "hold" };
    const timer = setTimeout(() => controller.abort(), 125_000);
    controller.signal.addEventListener(
      "abort",
      () => {
        clearTimeout(timer);
        active = undefined;
        void native("abort", m.attempt).catch(() => {});
      },
      { once: true },
    );
    await valid();
    const hold = await holdForUpdate(controller.signal, valid);
    if (active?.controller !== controller) return false;
    active.hold = hold;
    active.phase = "decide";
    return hold.runs;
  }
  if (!active || active.attempt !== m.attempt || active.from !== m.from) return false;
  if (m.op === "abort") {
    active.controller.abort();
    return true;
  }
  const session = active;
  const { hold, phase } = session;
  if (!hold || (m.op !== phase && m.op !== "check")) return false;
  await valid();
  if (active !== session || session.phase !== phase) return false;
  if (m.op === "check") return hold.check();
  session.phase = "busy";
  if (m.op === "decide") {
    if (!(await hold.decide(!!m.confirm))) return false;
    session.phase = "save";
    return true;
  }
  if (m.op === "save") {
    if (!(await hold.save())) return false;
    session.phase = "vote";
    return true;
  }
  if (m.op !== "vote" || !(await hold.check())) return false;
  await native(
    "vote",
    m.attempt,
    JSON.stringify({
      id,
      root: useProject.getState().project?.root,
      runs: JSON.parse(hold.runs),
      docs: hold.revisions?.(),
    }),
  );
  return true;
}

async function handle(m: Message) {
  if (m.to !== label) return;
  if (m.op === "reply") {
    pending.get(m.request)?.(m);
    pending.delete(m.request);
    return;
  }
  const result = await receive(m).catch(() => false);
  if (m.op !== "abort") send({ ...m, op: "reply", to: m.from, from: label, result });
}

export function listen() {
  bus.onmessage = (event) => void handle(event.data);
  return () => {
    active?.controller.abort();
    bus.onmessage = null;
  };
}

async function relaunch(token: string) {
  let attempt = "";
  let committed = false;
  let stopped = false;
  let peers: Record<string, string> = {};
  const requests = new Set<string>();
  async function rpc(to: string, op: Message["op"], confirm?: boolean) {
    if (stopped) throw Error();
    const request = crypto.randomUUID();
    requests.add(request);
    const reply = new Promise<Message>((resolve) => pending.set(request, resolve));
    send({ to, from: label, request, op, attempt, peer: peers[to], confirm });
    const m = await reply;
    if (m.from !== to || stopped || !m.result) throw Error();
    return m.result;
  }
  const all = async () => {
    const names = (await getAllWindows()).map((w) => w.label).sort();
    if (names.some((name) => name !== "main" && !/^project-\d+$/.test(name))) throw Error();
    const ids = await Promise.all(names.map((name) => rpc(name, "id")));
    if (!attempt) {
      peers = Object.fromEntries(names.map((name, i) => [name, String(ids[i])]));
      attempt = await native("begin", token, JSON.stringify(peers));
    }
    return names.map((name, i) => ({
      id: String(ids[i]),
      async hold(signal: AbortSignal) {
        signal.throwIfAborted();
        const runs = String(await rpc(name, "hold"));
        return {
          runs,
          decide: async (confirm: boolean) => !!(await rpc(name, "decide", confirm)),
          check: async () => !!(await rpc(name, "check")),
          save: async () => !!(await rpc(name, "save")),
        };
      },
    }));
  };
  try {
    return await coordinateRelaunch(
      all,
      () => !stopped,
      async () => {
        await Promise.all(Object.keys(peers).map((name) => rpc(name, "vote")));
        if (stopped) return false;
        await native("commit", attempt);
        committed = true;
        return true;
      },
    );
  } finally {
    stopped = true;
    for (const key of requests) pending.delete(key);
    if (!committed && attempt) {
      for (const [to, peer] of Object.entries(peers))
        send({ to, peer, from: label, op: "abort", request: "", attempt });
      await native("abort", attempt);
    }
  }
}

let busy = false;
export function offer(token: string, version: string, userInitiated: boolean) {
  const key = "app.update";
  async function install(restart: boolean) {
    if (busy) return;
    busy = true;
    const show = (title: string) => notifications().notify({ level: "info", title, key, userInitiated: true });
    try {
      show(tx("Preparing update…"));
      await native("stage", token, restart ? "restart" : "quit");
      if (!restart) show(tx("Update ready for the next quit"));
      else if (!(await relaunch(token))) throw Error();
    } catch {
      show(tx("Update deferred. Check for updates again or quit normally."));
    } finally {
      busy = false;
    }
  }
  notifications().notify({
    level: "info",
    title: t("app.update.available", { version }),
    key,
    sticky: true,
    userInitiated,
    silent: true,
    system: false,
    actions: [
      { label: tx("Install on Quit"), run: () => void install(false) },
      { label: tx("Update and Relaunch"), run: () => void install(true) },
    ],
  });
}
