/**
 * TipTap-powered in-place rich WYSIWYG Markdown editor (`mode === "live"`).
 *
 * Syncs bidirectionally with the tab's backing CodeMirror document so Save,
 * dirty state, external reloads, Git diff, and split-pane editing stay unified.
 * Strictly limited to CommonMark + GFM constructs so every edit writes clean `.md`.
 */
import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type MouseEvent,
} from "react";
import { EditorContent, useEditor } from "@tiptap/react";
import type { EditorView as RichView } from "@tiptap/pm/view";
import type { EditorView } from "@codemirror/view";
import clsx from "clsx";
import { editorsFor, useEditorRegistry } from "@/editor/api";
import { imageName, saveImage } from "@/editor/core/cm/markdownImages";
import { editorPrefs, useEditorPrefs } from "@/platform/editorSettings";
import { call, commands } from "@/platform/ipc";
import { openExternalUrl as openPlatformExternalUrl } from "@/platform/openUrl";
import { useMarkdownPreviewFontSize } from "@/platform/languageSettings";
import { useProject } from "@/platform/project";
import { setContext } from "@/platform/context";
import { tx } from "@/platform/i18n";
import { wheelZoomStep } from "@/platform/wheelZoom";
import { maybeEditorService, notifications, registerFontZoomSurface, usePaneShown } from "@/workbench/contributions";
import { Scrollbar, Spinner, hideNativeScrollbar, selectableText } from "@/ui";
import { isMarkdownPath, isMdxPath } from "../../fileKinds";
import { resolveDocsRootDocLink } from "../../previewMedia";
import {
  SELECTION_MATCH_HIGHLIGHT,
  invalidatePreviewIndex,
  selectionMatchesInNode,
  usePreviewHighlights,
} from "../highlight";
import { forwardDraftFocus, stepMarkdownPreviewFontZoom, useLiveMarkdown } from "../live";
import { headingLine, resolveLink } from "../render";
import { markdownClipboard, pasteMarkdown, sourceSnapshot } from "./liveSource";
import { minimalTextDiff } from "./markdownCodec";
import { editableMarkdown } from "./editableMarkdown";
import { cursorMotion } from "./cursorMotion";
import { richQuoteEditor } from "./richQuoteEditor";
import { revealSyntax } from "./revealSyntax";
import { RichEditorHostContext } from "./NodeViews";
import { RichToolbar } from "./RichToolbar";
import { createMarkdownTipTapExtensions } from "./schema";
import styles from "./MarkdownRichEditor.module.css";

interface MarkdownRichEditorProps {
  /** Backing source document path (may be a virtual revision URI). */
  path: string;
  /** Display file path used for resolving relative links and images. */
  filePath: string;
  tabId: string;
  draftView?: EditorView;
}

function openExternalUrl(url: string) {
  void openPlatformExternalUrl(url).catch(() => {});
}

function allowedRootsFor(filePath: string): string[] {
  const project = useProject.getState().project;
  if (!project) return [filePath.slice(0, Math.max(0, filePath.lastIndexOf("/"))) || "/"];
  const roots = [project.root];
  if (project.workspace?.projects) {
    for (const member of project.workspace.projects) {
      if (!roots.includes(member)) roots.push(member);
    }
  }
  return roots;
}

async function resolveAnchorLine(path: string, anchor: string): Promise<number | undefined> {
  if (!isMarkdownPath(path, "source")) return undefined;
  const open = editorsFor(path)[0];
  const text = open ? open.view.state.doc.toString() : await call(commands.fsReadText(path)).catch(() => null);
  return (text === null ? null : headingLine(text, anchor)) ?? undefined;
}

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = typeof reader.result === "string" ? reader.result : "";
      const comma = result.indexOf(",");
      resolve(comma >= 0 ? result.slice(comma + 1) : result);
    };
    reader.onerror = () => reject(reader.error ?? new Error("Failed to read clipboard image"));
    reader.readAsDataURL(blob);
  });
}

function richEditorSelectionOf(root: HTMLElement): { text: string; range: Range } | null {
  if (typeof window === "undefined") return null;
  const active = document.activeElement;
  if (active instanceof HTMLInputElement || active instanceof HTMLTextAreaElement) return null;
  const sel = window.getSelection();
  if (!sel || sel.isCollapsed || sel.rangeCount !== 1) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.commonAncestorContainer)) return null;
  let text = sel.toString();
  const trailing = /^\S+(\s+)$/.exec(text)?.[1];
  if (trailing) text = text.slice(0, -trailing.length);
  if (text.length < 2 || text.length > 200 || text.includes("\n") || !text.trim()) return null;
  return { text, range: range.cloneRange() };
}

export function MarkdownRichEditor(props: MarkdownRichEditorProps) {
  // ProseMirror can anchor an empty paragraph below the incoming title, scrolling it out of view.
  // A closed file can retain an empty preview entry, so check the backing editor for empty files.
  const hasText = useLiveMarkdown((s) => !!s[props.path]?.text.length);
  const hasEditor = useEditorRegistry((s) => [...s.editors].some((ed) => ed.ctx.path === props.path));
  if (!props.draftView && !hasEditor && !hasText) {
    return (
      <div className={styles.root} data-markdown-rich-editor="">
        <Spinner label={tx("Loading")} />
      </div>
    );
  }
  return <LoadedMarkdownRichEditor {...props} />;
}

function LoadedMarkdownRichEditor({ path, filePath, tabId, draftView }: MarkdownRichEditorProps) {
  const shown = usePaneShown();
  const showToolbar = useProject((s) => !s.settings?.lite || s.settings.lite.markdownFormattingToolbar === true);
  const highlightSelection = useEditorPrefs().codeEditing.highlightSelection;
  const setPreviewHighlight = usePreviewHighlights();
  const scrollRef = useRef<HTMLDivElement>(null);
  const proseHostRef = useRef<HTMLDivElement>(null);
  const liveText = useLiveMarkdown((s) => s[path]?.text);
  const fontZoom = useLiveMarkdown((s) => s[path]?.fontZoom ?? 0);
  const fontSize = useMarkdownPreviewFontSize();
  const zoomScale = Number((Math.max(4, fontSize + fontZoom) / fontSize).toFixed(4));

  const findBackingEditor = useCallback(() => {
    if (draftView) return { view: draftView, readOnly: false };
    const matches = editorsFor(path);
    const handle = matches.find((ed) => ed.tabId === tabId) ?? matches[0];
    return handle && { view: handle.view, readOnly: handle.ctx.readOnly };
  }, [path, tabId, draftView]);

  const backing = findBackingEditor();
  const readOnly = Boolean(backing?.readOnly || backing?.view.state.readOnly);
  const currentSource = backing ? backing.view.state.doc.toString() : (liveText?.toString() ?? "");

  const lastSyncedRef = useRef<string>(currentSource);
  const trailingNewlineRef = useRef<boolean>(
    (!draftView && currentSource.length === 0) || currentSource.endsWith("\n"),
  );
  const suppressEmitRef = useRef<boolean>(false);
  const readOnlyRef = useRef<boolean>(readOnly);

  const reveal = useProject((s) => !!s.settings?.lite && s.settings.lite.markdownSyntaxReveal !== false);
  const motion = useMemo(() => cursorMotion(), []);
  const extensions = useMemo(
    () => [...createMarkdownTipTapExtensions(reveal), ...(reveal ? [editableMarkdown] : [])],
    [reveal],
  );
  const [initial] = useState(() => sourceSnapshot(currentSource, Boolean(draftView), reveal));
  const source = useRef(initial);
  const copy = (view: RichView, event: ClipboardEvent) =>
    markdownClipboard(view, event, lastSyncedRef.current, source.current);

  const syncToBackingEditor = useCallback(
    (nextMarkdown: string) => {
      const handle = findBackingEditor();
      if (!handle || handle.readOnly || handle.view.state.readOnly) return;
      const curDoc = handle.view.state.doc.toString();
      const diff = minimalTextDiff(curDoc, nextMarkdown);
      if (!diff) return;
      lastSyncedRef.current = nextMarkdown;
      handle.view.dispatch({
        changes: diff,
      });
    },
    [findBackingEditor],
  );

  const syncToBackingEditorRef = useRef(syncToBackingEditor);

  const quotes = useRef<ReturnType<typeof richQuoteEditor> | null>(null);
  useLayoutEffect(() => {
    quotes.current = richQuoteEditor(
      () => source.current,
      () => lastSyncedRef.current,
      (doc, edit) => syncToBackingEditorRef.current(source.current.serialize(doc, trailingNewlineRef.current, edit)),
    );
  }, [reveal]);
  const pasteImageBlob = useCallback(
    async (file: File, pmView: import("@tiptap/pm/view").EditorView) => {
      if (readOnlyRef.current) return;
      try {
        const g = editorPrefs(useProject.getState().settings).general;
        const name = imageName(file.name, file.type || "image/png", g.markdownImageNamePattern);
        const data = await blobToBase64(file);
        const mdLink = await saveImage(filePath, g.markdownImageFolder, name, data);
        const match = /^!\[([^\]]*)\]\((.+)\)$/.exec(mdLink);
        const src = match?.[2] ?? "";
        const alt = match?.[1] ?? "";
        const imageType = pmView.state.schema.nodes.markdownImage;
        if (src && imageType && !pmView.isDestroyed) {
          const node = imageType.create({ src, alt, title: null });
          pmView.dispatch(pmView.state.tr.replaceSelectionWith(node).scrollIntoView());
        }
      } catch (error) {
        const message = error instanceof Error ? error.message : String(error);
        notifications().notify({ level: "error", title: tx("Could not save image"), body: message });
      }
    },
    [filePath],
  );
  const pasteImageBlobRef = useRef(pasteImageBlob);

  useLayoutEffect(() => {
    readOnlyRef.current = readOnly;
    syncToBackingEditorRef.current = syncToBackingEditor;
    pasteImageBlobRef.current = pasteImageBlob;
  }, [readOnly, syncToBackingEditor, pasteImageBlob]);

  const editor = useEditor(
    {
      extensions,
      content: initial.doc,
      enablePasteRules: !reveal,
      enableInputRules: reveal ? ["bulletList", "orderedList", "taskItem", "horizontalRule"] : true,
      editable: !readOnly,
      editorProps: {
        attributes: {
          class: clsx(styles.prose, selectableText),
          "aria-label": tx("Rich Markdown editor"),
          "aria-readonly": readOnly ? "true" : "false",
          spellcheck: "false",
        },
        decorations(state) {
          return reveal ? (quotes.current?.decorations(state) ?? revealSyntax(state)) : null;
        },
        handleDOMEvents: {
          copy,
          cut: copy,
          ...(reveal && {
            ...motion.events,
            mousedown: (view, e) => motion.events.mousedown() || quotes.current?.mouse(view, e),
            keydown: (view, e) => quotes.current?.key(view, e) || motion.events.keydown(view, e),
          }),
        },
        handlePaste(pmView, event) {
          if (!readOnlyRef.current && pasteMarkdown(pmView, event, reveal)) return true;
          if (readOnlyRef.current || draftView) return false;
          const items = event.clipboardData?.items;
          if (!items) return false;
          for (const item of Array.from(items)) {
            if (item.kind === "file" && item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (file) {
                event.preventDefault();
                void pasteImageBlobRef.current(file, pmView);
                return true;
              }
            }
          }
          return false;
        },
      },
      onSelectionUpdate({ editor: ed }) {
        if (reveal) motion.adjust(ed.view);
      },
      onUpdate({ editor: ed }) {
        if (suppressEmitRef.current) return;
        syncToBackingEditorRef.current(source.current.serialize(ed.state.doc, trailingNewlineRef.current));
      },
    },
    [extensions],
  );

  useLayoutEffect(() => {
    if (editor) source.current.remember(editor.state.doc);
  }, [editor]);

  useEffect(() => {
    if (editor && draftView && shown) return forwardDraftFocus(editor.view.dom, () => editor.view.focus());
  }, [editor, draftView, shown]);

  useEffect(() => {
    if (!editor) return;
    if (editor.isEditable !== !readOnly) {
      editor.setEditable(!readOnly);
    }
    editor.view.dom.setAttribute("aria-readonly", readOnly ? "true" : "false");
  }, [editor, readOnly]);

  // Pull external edits (split pane, agent edits, reload from disk, mode switch) into TipTap.
  useEffect(() => {
    if (!editor) return;
    const handle = findBackingEditor();
    const latest = handle ? handle.view.state.doc.toString() : (liveText?.toString() ?? "");
    if (latest === lastSyncedRef.current && source.current.reveal === reveal) return;
    lastSyncedRef.current = latest;
    trailingNewlineRef.current = latest.length === 0 || latest.endsWith("\n");
    suppressEmitRef.current = true;
    try {
      source.current = sourceSnapshot(latest, Boolean(draftView), reveal);
      editor.chain().setContent(source.current.doc, { emitUpdate: false }).setMeta("addToHistory", false).run();
      source.current.remember(editor.state.doc);
    } finally {
      suppressEmitRef.current = false;
    }
  }, [editor, liveText, findBackingEditor, draftView, reveal]);

  const handleLinkClick = useCallback(
    (e: MouseEvent<HTMLDivElement>) => {
      const anchor = (e.target as HTMLElement | null)?.closest("a");
      if (!anchor) return;
      if (!(e.metaKey || e.ctrlKey) && !readOnly) return;
      const rawHref = anchor.getAttribute("href") ?? "";
      const target = resolveLink(filePath, rawHref);
      if (!target) return;
      e.preventDefault();
      e.stopPropagation();

      if (target.kind === "external") {
        openExternalUrl(target.url);
        return;
      }
      if (target.kind === "anchor" || (target.path === filePath && target.anchor)) {
        const id = target.kind === "anchor" ? target.id : target.anchor!;
        const headings = e.currentTarget.querySelectorAll<HTMLElement>("h1, h2, h3, h4, h5, h6");
        const want = id.toLowerCase().replace(/\s+/g, "-");
        for (const h of headings) {
          const slug = (h.innerText ?? h.textContent ?? "")
            .trim()
            .toLowerCase()
            .replace(/[^\p{L}\p{N}\s_-]/gu, "")
            .replace(/\s/g, "-");
          if (slug === want) {
            h.scrollIntoView({ block: "center" });
            break;
          }
        }
        return;
      }
      void (async () => {
        const docsTarget =
          isMdxPath(filePath) && rawHref.trim().startsWith("/")
            ? await resolveDocsRootDocLink(filePath, rawHref, allowedRootsFor(filePath))
            : null;
        const dest = docsTarget ?? target;
        const line = dest.line ?? (dest.anchor ? await resolveAnchorLine(dest.path, dest.anchor) : undefined);
        await maybeEditorService()?.openFile(dest.path, {
          focus: true,
          ...(line !== undefined ? { selection: { line, col: 0 } } : {}),
        });
      })();
    },
    [filePath, readOnly],
  );

  useEffect(() => {
    const root = proseHostRef.current;
    if (!root || !shown) return;
    const applySelection = () => {
      if (!highlightSelection) {
        setPreviewHighlight(SELECTION_MATCH_HIGHLIGHT, root, []);
        return;
      }
      const domSel = richEditorSelectionOf(root);
      if (!domSel) {
        setPreviewHighlight(SELECTION_MATCH_HIGHLIGHT, root, []);
        return;
      }
      setPreviewHighlight(SELECTION_MATCH_HIGHLIGHT, root, selectionMatchesInNode(root, domSel.text, domSel.range));
    };
    applySelection();

    let timer: ReturnType<typeof setTimeout> | undefined;
    const observer = new MutationObserver(() => {
      invalidatePreviewIndex(root);
      clearTimeout(timer);
      timer = setTimeout(applySelection, 120);
    });
    observer.observe(root, { subtree: true, childList: true, characterData: true });
    document.addEventListener("selectionchange", applySelection);
    return () => {
      if (observer.takeRecords().length) invalidatePreviewIndex(root);
      observer.disconnect();
      clearTimeout(timer);
      document.removeEventListener("selectionchange", applySelection);
      setPreviewHighlight(SELECTION_MATCH_HIGHLIGHT, root, []);
    };
  }, [highlightSelection, setPreviewHighlight, shown]);

  useEffect(() => {
    const root = scrollRef.current;
    if (!root) return;
    const onWheel = (e: WheelEvent) => {
      if (!editorPrefs().general.wheelZoom) return;
      const zoom = wheelZoomStep(e);
      if (zoom === null) return;
      if ((e.target as Element | null)?.closest?.('[data-zoomed="true"]')) return;
      e.preventDefault();
      e.stopPropagation();
      if (zoom) stepMarkdownPreviewFontZoom(path, root, zoom);
    };
    root.addEventListener("wheel", onWheel, { capture: true, passive: false });
    const release = registerFontZoomSurface(root, (delta) => stepMarkdownPreviewFontZoom(path, root, delta));
    return () => {
      root.removeEventListener("wheel", onWheel, { capture: true });
      release();
      const focused = document.activeElement;
      if (!focused || focused === document.body || root.contains(focused)) setContext("markdownPreviewFocus", false);
    };
  }, [path]);

  const hostContext = useMemo(() => ({ filePath, readOnly }), [filePath, readOnly]);
  const surfaceStyle = {
    "--markdown-preview-font-size": `${fontSize}px`,
    "--markdown-font-zoom": `${fontZoom}px`,
    "--markdown-zoom-scale": zoomScale,
  } as CSSProperties;

  return (
    <RichEditorHostContext.Provider value={hostContext}>
      <div className={styles.root} style={surfaceStyle} data-markdown-rich-editor="">
        {editor && showToolbar && <RichToolbar editor={editor} readOnly={readOnly} />}
        <div className={styles.editorPane}>
          <div
            ref={scrollRef}
            className={clsx(styles.scroll, hideNativeScrollbar)}
            onClick={handleLinkClick}
            onFocus={() => setContext("markdownPreviewFocus", true)}
            onBlur={(e) => {
              if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setContext("markdownPreviewFocus", false);
            }}
          >
            <div ref={proseHostRef} className={styles.canvas}>
              <EditorContent editor={editor} />
            </div>
          </div>
          <Scrollbar target={scrollRef} />
        </div>
      </div>
    </RichEditorHostContext.Provider>
  );
}
