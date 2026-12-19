import {
  useId,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent,
  type ReactNode,
  type RefObject,
} from "react";
import clsx from "clsx";
import { writeClipboardText } from "@/platform/clipboard";
import { canOpenWithSystemApp } from "@/platform/fileManager";
import { tx } from "@/platform/i18n";
import { hasPrimaryModifier, registerKeyClaim, shortcutLabel } from "@/platform/keymap";
import { Icon, showContextMenu, tooltipAttrs } from "@/ui";
import {
  address,
  between,
  columnAt,
  columnName,
  copyText,
  includes,
  indexSheet,
  keyOf,
  offsets,
  summary,
  type Point,
  type Sheet,
} from "./model";
import type { Position } from "./position";
import styles from "./Spreadsheet.module.css";

interface Selection {
  anchor: Point;
  head: Point;
  reveal?: boolean;
}
interface Props {
  grid: RefObject<HTMLDivElement | null>;
  path: string;
  sheet: Sheet;
  index: number;
  initial?: Position;
  selection: Selection;
  onSelection: (s: Selection) => void;
  onPosition: (p: Position) => void;
  query: string;
  note: string;
  children: ReactNode;
}
const ORIGIN = { r: 0, c: 0 };
const numbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 15 });
const largeNumbers = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 17 });
function formatStatistic(value: number) {
  // Keep the usual rounding of floating-point noise, but allow fractional
  // averages when the integer part already occupies 15 digits.
  return (Math.abs(value) >= 1e14 ? largeNumbers : numbers).format(value);
}
function indices(first: number, end: number) {
  return Array.from({ length: Math.max(0, end - first) }, (_, i) => first + i);
}
function clamp(n: number, limit: number) {
  return Math.max(0, Math.min(n, limit - 1));
}

function gridKey(e: KeyboardEvent) {
  if (e.altKey || e.isComposing) return false;
  const primary = hasPrimaryModifier(e);
  if ((e.metaKey && e.ctrlKey) || (!primary && (e.metaKey || e.ctrlKey))) return false;
  if (["ArrowLeft", "ArrowRight", "ArrowDown", "ArrowUp", "Home", "End"].includes(e.key)) return true;
  if (primary) return !e.shiftKey && ["c", "a"].includes(e.key.toLowerCase());
  return e.key === "PageUp" || e.key === "PageDown";
}

function resizeKey(e: KeyboardEvent) {
  return !e.ctrlKey && !e.metaKey && !e.altKey && !e.shiftKey && (e.key === "ArrowLeft" || e.key === "ArrowRight");
}

export function SheetGrid({
  grid,
  path,
  sheet,
  index,
  initial,
  selection,
  onSelection,
  onPosition,
  query,
  note,
  children,
}: Props) {
  const [resized, setResized] = useState(new Map<number, number[]>());
  const widths = resized.get(index) ?? sheet.widths;
  const starts = useMemo(() => offsets(widths), [widths]);
  const { cells, merges } = useMemo(() => indexSheet(sheet), [sheet]);
  const [problem, setProblem] = useState<{ index: number; text: string }>();
  const error = problem?.index === index ? problem.text : undefined;
  const setError = (text: string) => setProblem(text ? { index, text } : undefined);
  const { anchor, head } = selection;
  const rect = useMemo(() => between(anchor, head), [anchor, head]);
  const range = keyOf(anchor) !== keyOf(head);
  const stats = useMemo(() => (range ? summary(sheet, rect) : null), [sheet, rect, range]);
  const active = cells.get(keyOf(head));
  const [view, setView] = useState({ top: 0, left: 0, width: 0, height: 0, row: 26 });
  const rowHeight = view.row;
  const gutter = Math.max(44, String(sheet.rows.at(-1)! + 1).length * 9 + 18);
  const drag = useRef<Point | null>(null);
  const resize = useRef<{ col: number; x: number; width: number } | null>(null);
  const missing = tx("No saved result");
  const pointId = address(sheet, head);
  const label = range ? address(sheet, rect.start) + ":" + address(sheet, rect.end) : pointId;

  useLayoutEffect(() => {
    const node = grid.current!;
    node.scrollTo(initial?.left ?? 0, initial?.top ?? 0);
    const measure = () => {
      const row = parseFloat(getComputedStyle(node).getPropertyValue("--sheet-row")) || 26;
      setView({ left: node.scrollLeft, top: node.scrollTop, width: node.clientWidth, height: node.clientHeight, row });
    };
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    measure();
    return () => observer.disconnect();
  }, [grid, initial, index]);

  function select(p: Point, extend = false, reveal = false) {
    const point = merges.get(keyOf(p))?.start ?? p;
    setError("");
    onSelection({ anchor: extend ? anchor : point, head: point, reveal });
  }
  // A resize must not re-run an old Find or arrow-key scroll.
  const revealed = useRef<Selection | null>(null);
  useLayoutEffect(() => {
    if (!selection.reveal || selection === revealed.current) return;
    revealed.current = selection;
    const node = grid.current!;
    const x = starts[head.c]!,
      y = rowHeight * head.r;
    const right = starts[head.c + 1]! + gutter - node.clientWidth;
    const top = Math.min(y, Math.max(node.scrollTop, y + 2 * rowHeight - node.clientHeight));
    // Leave context around a distant result. Single arrow steps scroll by one row.
    const distant = Math.abs(top - node.scrollTop) > node.clientHeight;
    node.scrollTo(Math.min(x, Math.max(node.scrollLeft, right)), distant ? y + rowHeight - node.clientHeight / 2 : top);
  }, [selection, grid, head, gutter, rowHeight, starts]);

  useLayoutEffect(() => {
    const node = grid.current!;
    onPosition({ sheet: index, left: node.scrollLeft, top: node.scrollTop, point: head });
  }, [grid, index, head, onPosition]);

  function copy(region = rect) {
    const text = copyText(cells, region, missing);
    if (text === null) {
      setError(tx("Select fewer cells to copy."));
      return;
    }
    void writeClipboardText(text).then(
      () => setError(""),
      () => setError(tx("Could not copy cells.")),
    );
  }
  useEffect(
    () =>
      registerKeyClaim((e) =>
        e.target === grid.current
          ? gridKey(e)
          : e.target instanceof HTMLElement &&
            e.target.getAttribute("role") === "separator" &&
            grid.current?.contains(e.target) === true &&
            resizeKey(e),
      ),
    [grid],
  );
  function keyDown(e: ReactKeyboardEvent) {
    if (e.target !== e.currentTarget || !gridKey(e.nativeEvent)) return;
    const primary = hasPrimaryModifier(e.nativeEvent);
    const jump = Math.max(1, Math.floor(view.height / rowHeight) - 1);
    const end = merges.get(keyOf(head))?.end ?? head;
    let { r, c } = head;
    if (primary && e.key.toLowerCase() === "c") copy();
    else if (primary && e.key.toLowerCase() === "a")
      onSelection({ anchor: ORIGIN, head: { r: sheet.rows.length - 1, c: widths.length - 1 } });
    else {
      switch (e.key) {
        case "ArrowUp":
          r = primary ? 0 : r - 1;
          break;
        case "ArrowDown":
          r = primary ? sheet.rows.length : end.r + 1;
          break;
        case "ArrowLeft":
          c = primary ? 0 : c - 1;
          break;
        case "ArrowRight":
          c = primary ? widths.length : end.c + 1;
          break;
        case "Home":
          c = 0;
          if (primary) r = 0;
          break;
        case "End":
          c = widths.length - 1;
          if (primary) r = sheet.rows.length - 1;
          break;
        case "PageUp":
          r -= jump;
          break;
        case "PageDown":
          r += jump;
          break;
        default:
          return;
      }
      select({ r: clamp(r, sheet.rows.length), c: clamp(c, widths.length) }, e.shiftKey, true);
    }
    e.preventDefault();
    e.stopPropagation();
  }

  function location(e: PointerEvent) {
    const node = grid.current!,
      box = node.getBoundingClientRect();
    const r = Math.floor((e.clientY - box.top + node.scrollTop) / rowHeight) - 1;
    const c = columnAt(starts, e.clientX - box.left + node.scrollLeft - gutter);
    return { r: clamp(r, sheet.rows.length), c };
  }
  function resizeColumn(col: number, width: number) {
    setResized((current) => {
      const next = [...(current.get(index) ?? sheet.widths)];
      next[col] = Math.max(48, Math.min(720, width));
      return new Map(current).set(index, next);
    });
  }
  function move(e: PointerEvent<HTMLDivElement>) {
    if (resize.current) {
      const { col, width, x } = resize.current;
      resizeColumn(col, width + e.clientX - x);
    } else if (drag.current && e.buttons === 1) {
      const p = location(e);
      if (keyOf(drag.current) !== keyOf(p)) {
        drag.current = p;
        select(p, true, true);
      }
    }
  }
  const firstRow = Math.max(0, Math.floor(view.top / rowHeight) - 3);
  const lastRow = Math.min(sheet.rows.length, Math.ceil((view.top + view.height) / rowHeight) + 3);
  const firstCol = Math.max(0, columnAt(starts, view.left) - 1);
  const lastCol = Math.min(widths.length, columnAt(starts, view.left + view.width) + 2);
  const visibleCols = indices(firstCol, lastCol);
  const needle = query.toLowerCase();
  function renderCell(r: number, c: number) {
    const merge = merges.get(keyOf({ r, c }));
    if (merge) {
      // Paint even when the anchor is above or left of the virtual window.
      if (r !== Math.max(firstRow, merge.start.r) || c !== Math.max(firstCol, merge.start.c)) return null;
    }
    const p = merge?.start ?? { r, c },
      end = merge?.end ?? p;
    const cell = cells.get(keyOf(p)),
      value = cell ? (cell.text ?? missing) : "";
    const selected = includes(rect, p);
    const match = !!needle && cell?.text?.toLowerCase().includes(needle);
    const title = cell?.formula ? value + "\n=" + cell.formula : value;
    return (
      <div
        key={c}
        role="gridcell"
        aria-colindex={p.c + 1}
        aria-rowspan={end.r - p.r + 1}
        aria-colspan={end.c - p.c + 1}
        data-address={address(sheet, p)}
        aria-selected={selected}
        id={gridId + "-" + keyOf(p)}
        className={clsx(
          styles.cell,
          cell?.alignRight && styles.numeric,
          cell?.fill && styles.fill,
          match && styles.match,
          selected && styles.selected,
          keyOf(p) === keyOf(head) && styles.current,
        )}
        style={
          {
            left: gutter + starts[p.c]!,
            top: (p.r - r) * rowHeight,
            width: starts[end.c + 1]! - starts[p.c]!,
            height: (end.r - p.r + 1) * rowHeight,
            "--cell-color": cell?.fill,
          } as CSSProperties
        }
        title={title}
        onPointerDown={(e) => {
          if (e.button !== 0 || e.pointerType === "touch") return;
          e.preventDefault();
          const node = grid.current!;
          node.focus({ preventScroll: true });
          node.setPointerCapture(e.pointerId);
          drag.current = p;
          select(p, e.shiftKey);
        }}
        onClick={(e) => {
          if (e.detail === 0 || ("pointerType" in e.nativeEvent && e.nativeEvent.pointerType === "touch")) select(p);
        }}
        onContextMenu={(e) => {
          e.preventDefault();
          grid.current?.focus({ preventScroll: true });
          if (!selected) select(p);
          const region = selected ? rect : between(p, p);
          showContextMenu(e, [
            { label: "Copy", icon: "copy", shortcut: shortcutLabel("edit.copy"), run: () => copy(region) },
            { kind: "action", action: "find.inFile" },
            ...(canOpenWithSystemApp()
              ? [
                  { kind: "separator" as const },
                  { kind: "action" as const, action: "project.openWithAssociatedApp", arg: path },
                ]
              : []),
          ]);
        }}
      >
        {value}
      </div>
    );
  }
  const gridId = "sheet-" + useId();
  const style = { width: gutter + starts[widths.length]!, height: (sheet.rows.length + 1) * rowHeight };
  return (
    <>
      <div
        className={styles.grid}
        role="grid"
        tabIndex={0}
        aria-readonly
        aria-label={sheet.name}
        aria-activedescendant={
          head.r >= firstRow && head.r < lastRow && head.c >= firstCol && head.c < lastCol
            ? gridId + "-" + keyOf(head)
            : undefined
        }
        aria-colcount={widths.length}
        aria-rowcount={sheet.rows.length}
        ref={grid}
        onKeyDown={keyDown}
        onPointerMove={move}
        onLostPointerCapture={() => {
          drag.current = null;
          resize.current = null;
        }}
        onCopy={(e) => {
          const text = copyText(cells, rect, missing);
          e.preventDefault();
          if (text === null) setError(tx("Select fewer cells to copy."));
          else e.clipboardData.setData("text/plain", text);
        }}
        onScroll={(e) => {
          const { scrollTop: top, scrollLeft: left } = e.currentTarget;
          onPosition({ sheet: index, left, top, point: head });
          setView((v) => ({ ...v, top, left }));
        }}
      >
        <div className={styles.canvas} style={style}>
          <div role="row" className={styles.header}>
            <div className={styles.corner} style={{ width: gutter }} />
            {visibleCols.map((c) => (
              <div
                key={c}
                role="columnheader"
                aria-colindex={c + 1}
                className={clsx(styles.column, c >= rect.start.c && c <= rect.end.c && styles.highlight)}
                style={{ left: gutter + starts[c]!, width: widths[c] }}
              >
                {columnName(sheet.columns[c]!)}
                <div
                  className={styles.handle}
                  role="separator"
                  aria-orientation="vertical"
                  aria-label={tx("Resize column")}
                  aria-valuemin={48}
                  aria-valuemax={720}
                  aria-valuenow={widths[c]}
                  tabIndex={c === head.c ? 0 : -1}
                  onKeyDown={(e) => {
                    if (resizeKey(e.nativeEvent)) {
                      e.preventDefault();
                      e.stopPropagation();
                      resizeColumn(c, widths[c]! + (e.key === "ArrowRight" ? 8 : -8));
                    } else if (e.key === "Escape") {
                      e.preventDefault();
                      e.stopPropagation();
                      grid.current?.focus({ preventScroll: true });
                    }
                  }}
                  onPointerDown={(e) => {
                    if (e.button !== 0) return;
                    e.preventDefault();
                    e.stopPropagation();
                    grid.current!.setPointerCapture(e.pointerId);
                    resize.current = { col: c, x: e.clientX, width: widths[c]! };
                  }}
                />
              </div>
            ))}
          </div>
          {indices(firstRow, lastRow).map((r) => (
            <div key={r} role="row" aria-rowindex={r + 1} className={styles.row} style={{ top: (r + 1) * rowHeight }}>
              <div
                role="rowheader"
                className={clsx(styles.rowNumber, r >= rect.start.r && r <= rect.end.r && styles.highlight)}
                style={{ width: gutter }}
              >
                {sheet.rows[r]! + 1}
              </div>
              {visibleCols.map((c) => renderCell(r, c))}
            </div>
          ))}
        </div>
      </div>
      {error && (
        <div role="alert" className={styles.warning}>
          {error}
        </div>
      )}
      <div className={styles.footer}>
        {children}
        <div className={styles.info} role="status" aria-label={tx("Selection")}>
          {stats && (
            <span className={styles.stats}>
              {tx("Count")} {stats.count}
              {stats.sum !== null && stats.average !== null && (
                <>
                  {" "}
                  · {tx("Sum")} {formatStatistic(stats.sum)} · {tx("Average")} {formatStatistic(stats.average)}
                </>
              )}
            </span>
          )}
          <span className={styles.address} title={active?.formula ? "=" + active.formula : (active?.text ?? "")}>
            {label}
          </span>
          <span {...tooltipAttrs(note)} aria-label={note}>
            <Icon name="lock" size={14} />
          </span>
        </div>
      </div>
    </>
  );
}
