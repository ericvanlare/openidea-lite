/** Markdown also supports an editable preview in the source pane. */
import { createLayoutModes, modeOf } from "../layoutModes";

export { modeOf };

const markdown = createLayoutModes("openidea.markdown.defaultMode", "live");

export const useMarkdownModes = markdown.useModes;
export const useMarkdownSourceHidden = markdown.useSourceHidden;
export const pinMarkdownMode = markdown.pin;
export const setMarkdownMode = markdown.set;
