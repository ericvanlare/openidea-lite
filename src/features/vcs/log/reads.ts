import { isPowerSaveMode } from "@/platform/editorSettings";

// The log, branch tree and filters run together. Share one budget across their IPC calls.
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
