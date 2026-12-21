import { isTauri } from "./ipc";
import { useProject } from "./project";
import { isWebMode } from "./webBridge";

/** Standalone windows and failed settings loads must also stay free of semantic services. */
export function isLiteDesktop(): boolean {
  return !!useProject.getState().settings?.lite || (isTauri() && !isWebMode());
}
