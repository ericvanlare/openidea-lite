import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { writeClipboardText } from "@/platform/clipboard";
import { setContext, useContextKeys } from "@/platform/context";
import { executeAction } from "@/platform/actions";
import { registerKeyClaim, shortcutLabel, strokeOf } from "@/platform/keymap";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { Button, IconButton, Spinner, showContextMenu, type MenuItem } from "@/ui";
import { notifications, useEditorTabId, type EditorInput } from "@/workbench/contributions";
import { useForwardFocus } from "../forwardFocus";
import { MAX_MEDIA_SIZE, readPreviewBytes } from "../previewMedia";
import { canPreviewPdf, pdfShortcut, pdfTabMenu, publishPdf, type PdfTab } from "./actions";
import { PageDialog } from "./PdfControls";
import type { Count, Reader, View } from "./reader";
import styles from "./PdfViewer.module.css";

export function PdfViewer({ input }: { input: EditorInput }) {
  return <Document key={input.path} path={input.path!} />;
}

function Document({ path }: { path: string }) {
  const root = useRef<HTMLDivElement>(null);
  const container = useRef<HTMLDivElement>(null);
  const search = useRef<HTMLInputElement>(null);
  const reader = useRef<Reader | undefined>(undefined);
  const [view, setView] = useState<View>();
  const [error, setError] = useState("");
  const [previewError, setPreviewError] = useState(false);
  const [findOpen, setFindOpen] = useState(false);
  const [count, setCount] = useState<Count | null>(null);
  const [query, setQuery] = useState("");
  const [pageDialog, setPageDialog] = useState(false);
  const tabId = useEditorTabId()!;
  const active = useContextKeys((s) => s.editorTabId === tabId);
  const canPreview = canPreviewPdf();
  useForwardFocus(container);

  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    const fail = (message: string) => {
      if (signal.aborted) return;
      setError(message);
      setView(undefined);
      setFindOpen(false);
      reader.current = undefined;
      controller.abort();
    };
    async function load() {
      const { size } = await call(commands.fsProbe(path));
      if (signal.aborted) return;
      if (size > MAX_MEDIA_SIZE) return fail(tx("This PDF exceeds the 128 MiB limit."));
      const [bytes, module] = await Promise.all([readPreviewBytes(path, size, signal), import("./reader")]);
      if (signal.aborted) return;
      const opened = await module.openReader(container.current!, bytes, signal, {
        view: (next) =>
          setView((prev) =>
            prev &&
            prev.page === next.page &&
            prev.scale === next.scale &&
            prev.fit === next.fit &&
            prev.width === next.width
              ? prev
              : next,
          ),
        matches: setCount,
        failed: () => fail(tx("This PDF could not be displayed.")),
      });
      if (!signal.aborted) reader.current = opened;
    }
    void load().catch((e: unknown) =>
      fail(
        e instanceof Error && e.name === "PasswordException"
          ? tx("This PDF requires a password.")
          : tx("This PDF could not be displayed."),
      ),
    );
    return () => {
      controller.abort();
      reader.current = undefined;
    };
  }, [path]);

  const tab = useMemo<PdfTab>(() => {
    const find = () => {
      setFindOpen(true);
      search.current?.focus();
      search.current?.select();
    };
    const move = (backward: boolean) => {
      if (search.current?.value) reader.current?.find(search.current.value, backward);
      else find();
    };
    return {
      path,
      view,
      find,
      previous: () => move(true),
      next: () => move(false),
      goToPage: () => setPageDialog(true),
      zoom: (scale) => {
        reader.current?.zoom(scale);
        container.current?.focus({ preventScroll: true });
      },
      previewError: setPreviewError,
    };
  }, [path, view]);
  useLayoutEffect(() => publishPdf(tabId, tab), [tabId, tab]);

  const ready = !!view;
  useLayoutEffect(() => {
    if (!active) return;
    const el = root.current!;
    setContext("pdfViewerFocus", el.contains(el.ownerDocument.activeElement));
    if (ready) setContext("editorFindAction", "pdf.find");
    return () => {
      setContext("pdfViewerFocus", false);
      setContext("editorFindAction", null);
    };
  }, [active, ready]);

  useEffect(
    () =>
      registerKeyClaim(
        (e, stroke) =>
          e.target instanceof Node &&
          !!root.current?.contains(e.target) &&
          (!!pdfShortcut(stroke) || (findOpen && e.key === "Escape")),
      ),
    [findOpen],
  );

  const closeSearch = () => {
    setFindOpen(false);
    setQuery("");
    setCount(null);
    reader.current?.find("");
    container.current?.focus({ preventScroll: true });
  };

  return (
    <div
      ref={root}
      className={styles.root}
      onFocus={() => setContext("pdfViewerFocus", true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setContext("pdfViewerFocus", false);
      }}
      onKeyDown={(e) => {
        // Dialog key events bubble through the React tree from outside the viewer.
        if (!e.currentTarget.contains(e.target as Node)) return;
        const stroke = strokeOf(e.nativeEvent);
        const command = stroke && pdfShortcut(stroke);
        if (command && view) {
          e.stopPropagation();
          e.preventDefault();
          void executeAction(`pdf.${command}`, tabId);
        } else if (findOpen && e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          closeSearch();
        }
      }}
    >
      {findOpen && (
        <div className={styles.toolbar} role="search">
          <input
            ref={search}
            autoFocus
            className={styles.search}
            aria-label={tx("Find in PDF")}
            placeholder={tx("Find in PDF")}
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setCount(null);
              reader.current?.find(e.target.value);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.stopPropagation();
                e.preventDefault();
                if (query) reader.current?.find(query, e.shiftKey);
              }
            }}
          />
          <span role="status">
            {query.trim() && count ? (count.total ? tx`${count.current} of ${count.total}` : tx("No matches")) : ""}
          </span>
          <div className={styles.group}>
            <IconButton icon="arrow-up" size="small" action="pdf.previous" actionArg={tabId} disabled={!query.trim()} />
            <IconButton icon="arrow-down" size="small" action="pdf.next" actionArg={tabId} disabled={!query.trim()} />
            <IconButton icon="close" title="Close" size="small" onClick={closeSearch} />
          </div>
        </div>
      )}
      {previewError && (
        <div role="alert" className={styles.warning}>
          {tx("Could not open this PDF in Preview.")}
        </div>
      )}
      {pageDialog && view && (
        <PageDialog
          page={view.page}
          pages={view.pages}
          close={(page) => {
            setPageDialog(false);
            if (page !== undefined) {
              reader.current?.goToPage(page);
              requestAnimationFrame(() => container.current?.focus({ preventScroll: true }));
            }
          }}
        />
      )}
      <div className={styles.stage}>
        <div
          className={styles.scroll}
          tabIndex={0}
          ref={container}
          role="region"
          onContextMenu={(e) => {
            if (!view) return;
            e.preventDefault();
            e.stopPropagation();
            const selection = e.currentTarget.ownerDocument.getSelection();
            const text =
              selection && !selection.isCollapsed && e.currentTarget.contains(selection.anchorNode)
                ? selection.toString()
                : "";
            const items: MenuItem[] = [];
            if (text) {
              items.push(
                {
                  label: "Copy",
                  shortcut: shortcutLabel("edit.copy"),
                  run: () =>
                    void writeClipboardText(text).catch(() =>
                      notifications().notify({ level: "error", title: "Could not copy text." }),
                    ),
                },
                { kind: "separator" },
              );
            }
            items.push(...pdfTabMenu(tabId));
            if (canPreview) items.push({ kind: "separator" }, { kind: "action", action: "pdf.preview", arg: tabId });
            showContextMenu(e, items, { owner: e.currentTarget });
          }}
          onCopy={(e) => {
            const selection = e.currentTarget.ownerDocument.getSelection();
            if (!selection || selection.isCollapsed || !e.currentTarget.contains(selection.anchorNode)) return;
            e.clipboardData.setData("text/plain", selection.toString());
            e.preventDefault();
          }}
          aria-label={path.slice(path.lastIndexOf("/") + 1)}
        >
          <div className={styles.pagesHost} />
        </div>
        {error ? (
          <div className={styles.message} role="alert">
            <div className={styles.failure}>
              {error}
              {canPreview && (
                <Button icon="external-link" onClick={() => void executeAction("pdf.preview", tabId)}>
                  Open in Preview
                </Button>
              )}
            </div>
          </div>
        ) : (
          !view && (
            <div className={styles.message}>
              <Spinner label={tx("Loading")} />
            </div>
          )
        )}
      </div>
    </div>
  );
}
