// Imported only by the workbook worker. Never put raw cells, rich text or links in the DOM.
import { read, SSF, utils, type WorkSheet } from "xlsx";
import { formattedText, type WorkbookCell } from "./formats";
import { FILE_LIMIT, keyOf, type Book, type Cell, type Failure, type Point, type Rect, type Sheet } from "./model";
import { numbersVisibility } from "./numbersVisibility";

class TooLarge extends Error {}
interface Budget {
  cells: number;
  text: number;
  merged: number;
  axes: number;
}
function check(p: Point) {
  if (!Number.isInteger(p.r) || !Number.isInteger(p.c) || p.r < 0 || p.c < 0 || p.r >= 250000 || p.c >= 16384)
    throw new TooLarge();
}

// ODS stores visibility as runs, including large repeated blank tails.
// Only materialize the portion addressable by this reader.
function hidden(info: { hidden?: boolean }[] | undefined, runs: [number, number][] | undefined, limit: number) {
  const mask = runs && new Uint8Array(Math.min(limit, runs.at(-1)?.[1] ?? 0));
  if (mask && runs) for (const [start, end] of runs) mask.fill(1, start, end);
  return (i: number) => info?.[i]?.hidden || mask?.[i] === 1;
}

function axis(last: number, isHidden: (index: number) => boolean) {
  const visible: number[] = [];
  const map = new Map<number, number>();
  for (let i = 0; i <= last; i++) {
    if (isHidden(i)) continue;
    map.set(i, visible.length);
    visible.push(i);
  }
  return { visible, map };
}

function display(cell: WorkbookCell, point: Point): Cell {
  const value = cell.v;
  const text = value == null ? null : formattedText(cell);
  const result: Cell = { ...point, text };
  // XLSB can return a number for a constant formula, including zero.
  if (cell.f != null) result.formula = String(cell.f);
  if (typeof value === "number" && cell.t === "n" && Number.isFinite(value)) {
    result.alignRight = true;
    if (cell.liteSeconds === undefined && !cell.liteDuration && (typeof cell.z !== "string" || !SSF.is_date(cell.z)))
      result.numeric = value;
  }
  const rgb = cell.s?.fgColor?.rgb;
  if (cell.s?.patternType === "solid" && typeof rgb === "string" && /^[0-9a-f]{6}$/i.test(rgb)) result.fill = "#" + rgb;
  return result;
}

function normalize(name: string, ws: WorkSheet, budget: Budget): Sheet {
  let bottom = 0,
    right = 0;
  const cells: Cell[] = [];
  const hiddenRow = hidden(ws["!rows"], ws["!liteRows"], 250000);
  const hiddenColumn = hidden(ws["!cols"], ws["!liteCols"], 16384);
  const ranges = ws["!merges"] ?? [];
  const covered = new Set<number>();
  for (const range of ranges) {
    check(range.s);
    check(range.e);
    if (range.e.r < range.s.r || range.e.c < range.s.c) throw new Error("Invalid merge");
    budget.merged -= (range.e.r - range.s.r + 1) * (range.e.c - range.s.c + 1);
    if (budget.merged < 0) throw new TooLarge();
    // A merged region has only one displayed value. Subordinate records
    // must not appear as invisible search results or contribute to sums.
    for (let r = range.s.r; r <= range.e.r; r++) {
      for (let c = range.s.c; c <= range.e.c; c++) {
        if (r !== range.s.r || c !== range.s.c) covered.add(keyOf({ r, c }));
      }
    }
    bottom = Math.max(bottom, range.e.r);
    right = Math.max(right, range.e.c);
  }
  for (const ref of Object.keys(ws)) {
    if (!/^[A-Z]+[1-9]\d*$/.test(ref)) continue;
    const cell = ws[ref] as WorkbookCell;
    if (cell.v == null && cell.f == null && !cell.F && !cell.liteMissing) continue;
    const point = utils.decode_cell(ref);
    check(point);
    if (covered.has(keyOf(point)) || hiddenRow(point.r) || hiddenColumn(point.c)) continue;
    bottom = Math.max(bottom, point.r);
    right = Math.max(right, point.c);
    const out = display(cell, point);
    budget.text -= (out.text?.length ?? 0) + (out.formula?.length ?? 0);
    if (--budget.cells < 0 || budget.text < 0) throw new TooLarge();
    cells.push(out);
  }
  budget.axes -= bottom + right + 2;
  if (budget.axes < 0) throw new TooLarge();
  const rows = axis(bottom, hiddenRow),
    cols = axis(right, hiddenColumn);
  // There may be no visible data, including a sheet whose only row is hidden.
  if (!rows.visible.length) rows.visible.push(bottom + 1);
  if (!cols.visible.length) cols.visible.push(right + 1);
  const widths = cols.visible.map((c) => {
    // Excel widths are character counts. The parser's guessed font can double pixel widths.
    const column = ws["!cols"]?.[c];
    const width = column?.width ? Math.round(column.width * 7) : column?.wpx;
    return width && Number.isFinite(width) ? Math.min(360, Math.max(64, width)) : 112;
  });
  for (const cell of cells) {
    cell.r = rows.map.get(cell.r)!;
    cell.c = cols.map.get(cell.c)!;
    // Tabular digits are wider than average prose. Include numeric values
    // below the initial text sample so adjacent IDs keep their final digits.
    const numeric = cell.numeric !== undefined;
    if (cell.r < 80 || numeric) {
      const width = (cell.text?.length ?? 0) * (numeric ? 9 : 8) + 20;
      widths[cell.c] = Math.max(widths[cell.c]!, Math.min(272, width));
    }
  }
  cells.sort((a, b) => a.r - b.r || a.c - b.c);
  const merges: Rect[] = [];
  for (const { s, e } of ranges) {
    const r = rows.map.get(s.r),
      c = cols.map.get(s.c);
    if (r === undefined || c === undefined) continue;
    let lastRow = e.r,
      lastCol = e.c;
    while (!rows.map.has(lastRow)) lastRow--;
    while (!cols.map.has(lastCol)) lastCol--;
    merges.push({ start: { r, c }, end: { r: rows.map.get(lastRow)!, c: cols.map.get(lastCol)! } });
  }
  return { name, rows: rows.visible, columns: cols.visible, widths, cells, merges };
}

export function parse(bytes: Uint8Array): Omit<Book, "fingerprint"> {
  if (bytes.length > FILE_LIMIT) throw new TooLarge();
  // SheetJS otherwise interprets arbitrary bytes as delimited text.
  const zip = [80, 75, 3, 4],
    ole = [208, 207, 17, 224, 161, 177, 26, 225];
  if (![zip, ole].some((magic) => magic.every((b, i) => bytes[i] === b))) throw new Error("Unsupported container");
  const options = {
    type: "array" as const,
    liteVisibility: numbersVisibility,
    cellHTML: false,
    cellFormula: true,
    cellText: true,
    cellNF: true,
    cellStyles: true,
    bookVBA: false,
  };
  const wb = read(bytes, options);
  const budget: Budget = { cells: 250000, text: 12_000_000, merged: 250000, axes: 600000 };
  if (wb.SheetNames.length > 256) throw new TooLarge();
  const sheets: Sheet[] = [];
  let partial = false;
  for (const [i, name] of wb.SheetNames.entries()) {
    if (wb.Workbook?.Sheets?.[i]?.Hidden) continue;
    const ws = wb.Sheets[name];
    if (!ws || (ws["!type"] && ws["!type"] !== "sheet")) {
      partial = true;
      continue;
    }
    sheets.push(normalize(name, ws, budget));
  }
  if (!sheets.length) throw new Error("No worksheet");
  return { sheets, partial };
}
export function failure(error: unknown): Failure {
  const msg = error instanceof Error ? error.message : String(error);
  if (error instanceof TooLarge || msg === "Workbook limit") return "large";
  return /password|encrypt/i.test(msg) ? "locked" : "invalid";
}
