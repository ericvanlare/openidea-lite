import { IconButton } from "@/ui";
import type { LayoutMode } from "./layoutModes";
import styles from "./markdown/Markdown.module.css";

/** Preview layout buttons. Only Markdown supports editing the formatted text in place. */
export function LayoutActions({
  tabId,
  mode,
  label,
  livePreview,
}: {
  tabId: string;
  mode: LayoutMode;
  label: string;
  livePreview?: boolean;
}) {
  return (
    <div className={styles.layoutActions} role="toolbar" aria-label={label}>
      <IconButton
        icon="editor-only"
        iconSize={16}
        size="small"
        title="Editor Only"
        action="markdown.editorOnly"
        actionArg={tabId}
        pressed={mode === "editor"}
      />
      {livePreview && (
        <IconButton
          icon="edit"
          iconSize={16}
          size="small"
          title="Live Preview"
          action="markdown.livePreview"
          actionArg={tabId}
          pressed={mode === "live"}
        />
      )}
      <IconButton
        icon="editor-preview"
        iconSize={16}
        size="small"
        title="Editor and Preview"
        action="markdown.editorAndPreview"
        actionArg={tabId}
        pressed={mode === "split"}
      />
      <IconButton
        icon="preview-only"
        iconSize={16}
        size="small"
        title="Preview Only"
        action="markdown.previewOnly"
        actionArg={tabId}
        pressed={mode === "preview"}
      />
    </div>
  );
}
