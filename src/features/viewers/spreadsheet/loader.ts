import { fromBase64 } from "@/platform/base64";
import { call, commands } from "@/platform/ipc";
import { FILE_LIMIT, type Reply } from "./model";

const CHUNK = 1024 * 1024;

export async function loadSpreadsheet(path: string, signal: AbortSignal): Promise<Reply> {
  const { size } = await call(commands.fsProbe(path));
  if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
  if (size > FILE_LIMIT) return { error: "large" };
  if (!size) return { error: "invalid" };
  const bytes = new Uint8Array(size);
  for (let offset = 0; offset < size; offset += CHUNK) {
    const len = Math.min(CHUNK, size - offset);
    // oxlint-disable-next-line no-await-in-loop -- one bounded range in flight per tab
    const range = await call(commands.fsReadRange(path, offset, len));
    if (signal.aborted) throw new DOMException("Cancelled", "AbortError");
    const chunk = fromBase64(range.data);
    if (range.offset !== offset || range.total !== size || chunk.length !== len) return { error: "invalid" };
    bytes.set(chunk, offset);
  }
  return new Promise<Reply>((resolve) => {
    const worker = new Worker(new URL("./reader.worker.ts", import.meta.url), { type: "module" });
    function finish(result: Reply) {
      signal.removeEventListener("abort", cancel);
      clearTimeout(timer);
      worker.terminate();
      resolve(result);
    }
    const cancel = () => finish({ error: "invalid" });
    const timer = setTimeout(() => finish({ error: "timeout" }), 20000);
    signal.addEventListener("abort", cancel, { once: true });
    worker.onmessage = (event: MessageEvent<Reply>) => finish(event.data);
    worker.onerror = worker.onmessageerror = cancel;
    worker.postMessage(bytes.buffer, [bytes.buffer]);
  });
}
