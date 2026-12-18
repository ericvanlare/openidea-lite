import { useEffect, useMemo, useRef, useState } from "react";
import { canOpenWithSystemApp } from "@/platform/fileManager";
import { executeAction } from "@/platform/actions";
import { registerKeyClaim, shortcutLabel, strokeOf } from "@/platform/keymap";
import { tx } from "@/platform/i18n";
import { call, commands } from "@/platform/ipc";
import { usePlatform } from "@/platform/platformInfo";
import { Button, IconButton, Spinner } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { useForwardFocus } from "../forwardFocus";
import { MAX_MEDIA_SIZE, readPreviewBytes } from "../previewMedia";
import { focusPdf, pdfShortcut, releasePdf, type PdfCommands } from "./actions";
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
  const canPreview = usePlatform((s) => s.os === "macos") && canOpenWithSystemApp();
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
            prev && prev.page === next.page && prev.scale === next.scale && prev.fit === next.fit ? prev : next,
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

  const actions = useMemo<PdfCommands>(() => {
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
      canPreview,
      find,
      previous: () => move(true),
      next: () => move(false),
      zoomIn: () => reader.current?.zoom(1),
      zoomOut: () => reader.current?.zoom(-1),
      fit: () => reader.current?.zoom(0),
      preview: async () => {
        if (!canPreview) return;
        setPreviewError(false);
        try {
          await call(commands.fsOpenInPreview(path));
        } catch {
          setPreviewError(true);
        }
      },
    };
  }, [path, canPreview]);
  useEffect(() => () => releasePdf(actions), [actions]);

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
      onFocus={() => focusPdf(actions, true)}
      onBlur={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) focusPdf(actions, false);
      }}
      onKeyDown={(e) => {
        const stroke = strokeOf(e.nativeEvent);
        const command = stroke && pdfShortcut(stroke);
        if (command && view) {
          e.stopPropagation();
          e.preventDefault();
          actions[command]();
        } else if (findOpen && e.key === "Escape") {
          e.stopPropagation();
          e.preventDefault();
          closeSearch();
        }
      }}
    >
      <div className={styles.toolbar} role="toolbar" aria-label={tx("PDF viewer")}>
        <div className={styles.group}>
          <IconButton
            icon="zoom-out"
            size="small"
            action="pdf.zoomOut"
            actionArg={actions}
            disabled={!view || view.scale <= 0.1}
          />
          <span className={styles.zoom}>{view ? Math.round(view.scale * 100) + "%" : "—"}</span>
          <IconButton
            icon="zoom-in"
            size="small"
            action="pdf.zoomIn"
            actionArg={actions}
            disabled={!view || view.scale >= 5}
          />
          <IconButton
            icon="maximize"
            size="small"
            action="pdf.fit"
            actionArg={actions}
            pressed={!!view?.fit}
            disabled={!view}
          />
        </div>
        {view && <span className={styles.pages}>{tx`Page ${view.page} of ${view.pages}`}</span>}
        <div className={styles.end}>
          <IconButton
            icon="search"
            size="small"
            shortcut={shortcutLabel("find.inFile")}
            action="pdf.find"
            actionArg={actions}
            pressed={findOpen}
            disabled={!view}
          />
          {canPreview && (
            <Button
              variant="ghost"
              icon="external-link"
              size="small"
              onClick={() => void executeAction("pdf.preview", actions)}
            >
              Open in Preview
            </Button>
          )}
        </div>
      </div>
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
            <IconButton
              icon="arrow-up"
              size="small"
              action="pdf.previous"
              actionArg={actions}
              disabled={!query.trim()}
            />
            <IconButton icon="arrow-down" size="small" action="pdf.next" actionArg={actions} disabled={!query.trim()} />
            <IconButton icon="close" title="Close" size="small" onClick={closeSearch} />
          </div>
        </div>
      )}
      {previewError && (
        <div role="alert" className={styles.warning}>
          {tx("Could not open this PDF in Preview.")}
        </div>
      )}
      <div className={styles.stage}>
        <div
          className={styles.scroll}
          tabIndex={0}
          ref={container}
          role="region"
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
            {error}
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
