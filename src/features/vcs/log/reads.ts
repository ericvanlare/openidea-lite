import { isPowerSaveMode } from "@/platform/editorSettings";
import { call, commands } from "@/platform/ipc";
import type { RepoCommit } from "../multiRoot";

// Startup discovery, the log and its panels share one budget for bulk Git reads.
const LIMIT = 2;
let active = 0;
const waiting: (() => void)[] = [];

export async function logRead<T>(read: () => Promise<T>, current?: () => boolean): Promise<T> {
  if (!isPowerSaveMode()) return read();
  if (active < LIMIT) active++;
  else await new Promise<void>((resume) => waiting.push(resume));
  try {
    if (current && !current()) throw new DOMException("Log read superseded", "AbortError");
    return await read();
  } finally {
    const next = waiting.shift();
    if (next) next();
    else active--;
  }
}

export function logConfig(repo: string | null, key: string, current?: () => boolean) {
  return logRead(() => call(commands.vcsConfigGet(repo, key)), current).catch(() => null);
}

// Only reuse a complete identity from the repository's visible rows while paging.
export function logIdentity(repo: string | null, previous: RepoCommit | undefined, current: () => boolean) {
  if (isPowerSaveMode() && previous?.user && previous.userName) return [previous.user, previous.userName] as const;
  return Promise.all([logConfig(repo, "user.email", current), logConfig(repo, "user.name", current)]);
}
