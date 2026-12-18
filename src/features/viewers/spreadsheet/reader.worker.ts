import { failure, parse } from "./parse";
import type { Reply } from "./model";

self.onmessage = async ({ data }: MessageEvent<ArrayBuffer>) => {
  let reply: Reply;
  try {
    const hash = await crypto.subtle?.digest("SHA-256", data);
    const fingerprint = hash ? Array.from(new Uint8Array(hash), (n) => n.toString(16).padStart(2, "0")).join("") : "";
    reply = { book: { ...parse(new Uint8Array(data)), fingerprint } };
  } catch (error) {
    reply = { error: failure(error) };
  }
  self.postMessage(reply);
};
