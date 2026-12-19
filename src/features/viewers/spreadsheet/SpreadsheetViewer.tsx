import { useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { executeAction } from "@/platform/actions";
import { canOpenWithSystemApp } from "@/platform/fileManager";
import { tx } from "@/platform/i18n";
import { onIdeEvent } from "@/platform/ipc";
import { registerKeyClaim, strokeOf } from "@/platform/keymap";
import { Button, IconButton, SearchField, Spinner, Tabs } from "@/ui";
import type { EditorInput } from "@/workbench/contributions";
import { useForwardFocus } from "../forwardFocus";
import { useWorkbookFind, workbookShortcut } from "./find";
import { loadSpreadsheet } from "./loader";
import { matches, type Book, type Failure, type Point, type Reply } from "./model";
import { recall, remember, type Position } from "./position";
import { SheetGrid } from "./SheetGrid";
import styles from "./Spreadsheet.module.css";

export function SpreadsheetViewer({ input }: { input: EditorInput }) {
  return <Document key={input.path} path={input.path!} />;
}

function errorLabel(reason: Failure) {
  switch (reason) {
    case "invalid":
      return tx("This spreadsheet could not be read.");
    case "large":
      return tx("This spreadsheet exceeds the preview limits.");
    case "locked":
      return tx("This spreadsheet requires a password.");
    case "timeout":
      return tx("This spreadsheet took too long to open.");
  }
}

function Document({ path }: { path: string }) {
  const [result, setResult] = useState<Reply>();
  const [changed, setChanged] = useState(false);
  const [revision, setRevision] = useState(0);
  const root = useRef<HTMLDivElement>(null);
  useForwardFocus(root);
  useEffect(
    () =>
      onIdeEvent("fsChanged", (e) => {
        if (e.modified.includes(path) || e.created.includes(path) || e.removed.includes(path)) setChanged(true);
      }),
    [path],
  );
  useEffect(() => {
    const ctrl = new AbortController();
    void loadSpreadsheet(path, ctrl.signal).then(
      (reply) => {
        if (!ctrl.signal.aborted) setResult(reply);
      },
      () => {
        if (!ctrl.signal.aborted) setResult({ error: "invalid" });
      },
    );
    return () => ctrl.abort();
  }, [path, revision]);
  useLayoutEffect(() => {
    if (revision && !result) root.current?.focus({ preventScroll: true });
  }, [revision, result]);
  return (
    <div
      tabIndex={-1}
      ref={root}
      className={styles.root}
      onFocus={(e) => {
        if (e.target === e.currentTarget)
          e.currentTarget.querySelector<HTMLElement>('[role="grid"]')?.focus({ preventScroll: true });
      }}
    >
      {changed && (
        <div role="status" className={styles.warning}>
          {tx("This spreadsheet changed on disk.")}
          <Button
            variant="ghost"
            onClick={() => {
              setChanged(false);
              setResult(undefined);
              setRevision((n) => n + 1);
            }}
          >
            Reload
          </Button>
        </div>
      )}
      {!result ? (
        <div className={styles.message}>
          <Spinner label={tx("Loading")} />
        </div>
      ) : "error" in result ? (
        <div className={styles.message} role="alert">
          {errorLabel(result.error)}
          {canOpenWithSystemApp() && (
            <Button
              variant="ghost"
              icon="external-link"
              onClick={() => void executeAction("project.openWithAssociatedApp", path)}
            >
              Open in Associated Application
            </Button>
          )}
        </div>
      ) : (
        <Workbook path={path} book={result.book} />
      )}
    </div>
  );
}

function Workbook({ book, path }: { book: Book; path: string }) {
  const [initial] = useState(() => recall(book));
  const [{ sheet, start }, setActive] = useState<{ sheet: number; start?: Position }>({
    sheet: initial.sheet,
    start: initial,
  });
  const [selection, setSelection] = useState<{ anchor: Point; head: Point; reveal?: boolean }>({
    anchor: initial.point,
    head: initial.point,
  });
  const positions = useRef(new Map([[initial.sheet, initial]]));
  const last = useRef(initial);
  const [query, setQuery] = useState<string | null>(null);
  const [current, setCurrent] = useState(0);
  const [hits, setHits] = useState<ReturnType<typeof matches>>([]);
  const root = useRef<HTMLDivElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const field = useRef<HTMLInputElement>(null);

  const tabs = useMemo(() => book.sheets.map((s, i) => ({ id: String(i), label: s.name, verbatim: true })), [book]);
  const focusGrid = () => grid.current?.focus({ preventScroll: true });
  const changeSheet = (id: string) => {
    const next = Number(id);
    if (next === sheet) return;
    const start = positions.current.get(next);
    const point = start?.point ?? { r: 0, c: 0 };
    if (query !== null) {
      const nextHit = hits.findIndex((hit) => hit.sheet === next);
      if (nextHit !== -1) {
        goTo(nextHit);
        return;
      }
      setCurrent(-1);
    }
    setActive({ sheet: next, start });
    setSelection({ anchor: point, head: point });
  };
  const goTo = (index: number, results = hits) => {
    setCurrent(index);
    const hit = results[index];
    if (hit) {
      if (hit.sheet !== sheet) setActive({ sheet: hit.sheet, start: positions.current.get(hit.sheet) });
      const point = { r: hit.cell.r, c: hit.cell.c };
      setSelection({ anchor: point, head: point, reveal: true });
    }
  };
  const find = (direction: 0 | 1 | -1) => {
    if (!direction || !hits.length) {
      setQuery(query ?? "");
      field.current?.focus();
      field.current?.select();
    } else if (current === -1) {
      const after = hits.findIndex((hit) => hit.sheet > sheet);
      const next = after < 0 ? 0 : after;
      goTo(direction === 1 ? next : (next + hits.length - 1) % hits.length);
    } else goTo((current + hits.length + direction) % hits.length);
  };
  const close = () => {
    setQuery(null);
    setHits([]);
    focusGrid();
  };
  useWorkbookFind(find);
  useLayoutEffect(() => {
    const host = root.current?.parentElement;
    if (host && document.activeElement === host) focusGrid();
    const save = () => remember(book.fingerprint, last.current);
    window.addEventListener("pagehide", save);
    return () => {
      window.removeEventListener("pagehide", save);
      save();
    };
  }, [book]);
  const findOpen = query !== null;
  useEffect(
    () =>
      registerKeyClaim(
        (e, stroke) =>
          e.target instanceof Node &&
          !!root.current?.contains(e.target) &&
          (workbookShortcut(stroke) !== undefined || (findOpen && e.key === "Escape")),
      ),
    [findOpen],
  );
  const updatePosition = (position: Position) => {
    positions.current.set(position.sheet, position);
    last.current = position;
  };
  const note = book.partial
    ? tx("Some sheets could not be displayed.")
    : /\.numbers$/i.test(path)
      ? tx("Numbers tables are shown separately. Formatting may differ.")
      : tx("Read-only. Formulas show saved results.");
  return (
    <div
      className={styles.book}
      ref={root}
      onKeyDown={(e) => {
        if (e.nativeEvent.isComposing || !e.currentTarget.contains(e.target as Node)) return;
        const stroke = strokeOf(e.nativeEvent);
        const direction = stroke ? workbookShortcut(stroke) : undefined;
        if (direction !== undefined) find(direction);
        else if (findOpen && e.key === "Escape") close();
        else return;
        e.preventDefault();
        e.stopPropagation();
      }}
    >
      {query !== null && (
        <div className={styles.find} role="search">
          <SearchField
            autoFocus
            ref={field}
            className={styles.field}
            value={query}
            placeholder="Find in workbook"
            aria-label="Find in workbook"
            onChange={(next) => {
              setQuery(next);
              const results = matches(book, next);
              setHits(results);
              const first = results.findIndex((hit) => hit.sheet === sheet);
              goTo(Math.max(first, 0), results);
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !e.nativeEvent.isComposing) {
                e.preventDefault();
                e.stopPropagation();
                find(e.shiftKey ? -1 : 1);
              }
            }}
          />
          <span role="status">{query && (hits.length ? current + 1 + " / " + hits.length : tx("No matches"))}</span>
          <IconButton
            size="small"
            icon="arrow-up"
            title="Find Previous Occurrence"
            disabled={!hits.length}
            onClick={() => find(-1)}
          />
          <IconButton
            size="small"
            icon="arrow-down"
            title="Find Next Occurrence"
            disabled={!hits.length}
            onClick={() => find(1)}
          />
          <IconButton size="small" icon="close" title="Close" onClick={close} />
        </div>
      )}
      {book.partial && (
        <div role="alert" className={styles.warning}>
          {note}
        </div>
      )}
      <SheetGrid
        grid={grid}
        path={path}
        index={sheet}
        sheet={book.sheets[sheet]!}
        initial={start}
        onPosition={updatePosition}
        query={query ?? ""}
        selection={selection}
        onSelection={setSelection}
        note={note}
      >
        <Tabs
          className={styles.tabs}
          keepFocusOnClick
          items={tabs}
          activeId={String(sheet)}
          onSelect={changeSheet}
          aria-label={tx("Worksheets")}
          variant="compact"
          focusContent={() => {
            focusGrid();
            return true;
          }}
        />
      </SheetGrid>
    </div>
  );
}
