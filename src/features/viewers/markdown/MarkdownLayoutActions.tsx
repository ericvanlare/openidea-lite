import { IconButton } from "@/ui";
import { tx } from "@/platform/i18n";
import { isMdxPath } from "../fileKinds";
import { LayoutActions } from "../LayoutActions";
import { DRAFT_SCHEME, useMarkdownMode } from "./modes";

export function MarkdownLayoutActions({ path, tabId }: { path: string; tabId: string }) {
  const draft = path.startsWith(DRAFT_SCHEME);
  const isMdx = !draft && isMdxPath(path);
  const mode = useMarkdownMode(tabId, path);
  return (
    <LayoutActions tabId={tabId} mode={mode} label={tx("Markdown editor layout")} livePreview={!isMdx}>
      {!isMdx && !draft && (
        <IconButton
          icon="edit"
          iconSize={16}
          size="small"
          title="Formatted Source"
          action="markdown.formattedSource"
          actionArg={tabId}
          pressed={mode === "formatted"}
        />
      )}
    </LayoutActions>
  );
}
