import { isTauri } from "./ipc";
import { useProject } from "./project";
import { isWebMode } from "./webBridge";

// A window's native host is fixed at startup, before any late IPC adapters are installed.
const native = isTauri();

/** Standalone windows and failed settings loads must also stay free of semantic services. */
export function isLiteDesktop(): boolean {
  return !!useProject.getState().settings?.lite || (native && !isWebMode());
}
