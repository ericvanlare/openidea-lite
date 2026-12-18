/** Grid indexes are dense on each axis. rows and columns map back to the original A1 addresses. */
export interface Point {
  r: number;
  c: number;
}
export interface Rect {
  start: Point;
  end: Point;
}
export interface Cell extends Point {
  text: string | null;
  formula?: string;
  numeric?: number;
  alignRight?: boolean;
  fill?: string;
}
export interface Sheet {
  name: string;
  rows: number[];
  columns: number[];
  widths: number[];
  cells: Cell[];
  merges: Rect[];
}
export interface Book {
  sheets: Sheet[];
  fingerprint: string;
  partial: boolean;
}
export type Failure = "invalid" | "large" | "locked" | "timeout";
export type Reply = { book: Book } | { error: Failure };
export const FILE_LIMIT = 16 * 1024 * 1024;
export const keyOf = ({ r, c }: Point) => r * 16384 + c;

export function columnName(column: number) {
  let name = "";
  for (let c = column + 1; c > 0; c = Math.floor((c - 1) / 26)) name = String.fromCharCode(65 + ((c - 1) % 26)) + name;
  return name;
}

export function address(sheet: Sheet, point: Point) {
  return columnName(sheet.columns[point.c]!) + (sheet.rows[point.r]! + 1);
}

export function between(a: Point, b: Point): Rect {
  return {
    start: { r: Math.min(a.r, b.r), c: Math.min(a.c, b.c) },
    end: { r: Math.max(a.r, b.r), c: Math.max(a.c, b.c) },
  };
}

export function includes({ start, end }: Rect, { r, c }: Point) {
  return r >= start.r && r <= end.r && c >= start.c && c <= end.c;
}

export function indexSheet(sheet: Sheet) {
  const cells = new Map<number, Cell>();
  const merges = new Map<number, Rect>();
  for (const cell of sheet.cells) cells.set(keyOf(cell), cell);
  for (const region of sheet.merges) {
    for (let r = region.start.r; r <= region.end.r; r++)
      for (let c = region.start.c; c <= region.end.c; c++) merges.set(keyOf({ r, c }), region);
  }
  return { cells, merges };
}

export function summary(sheet: Sheet, selection: Rect) {
  let count = 0,
    numbers = 0,
    sum = 0;
  for (const cell of sheet.cells) {
    if (!includes(selection, cell)) continue;
    if (cell.text === "") continue;
    count++;
    if (cell.numeric !== undefined) {
      numbers++;
      sum += cell.numeric;
    }
  }
  return { count, sum: numbers ? sum : null, average: numbers ? sum / numbers : null };
}

export function copyText(cells: Map<number, Cell>, { start, end }: Rect, missing: string) {
  if ((end.c - start.c + 1) * (end.r - start.r + 1) > 100_000) return null;
  const rows: string[] = [];
  let size = 0;
  for (let r = start.r; r <= end.r; r++) {
    const values: string[] = [];
    for (let c = start.c; c <= end.c; c++) {
      const cell = cells.get(keyOf({ r, c }));
      const text = cell ? (cell.text ?? missing) : "";
      if (size + text.length > 4_000_000) return null;
      if (start.r === end.r && start.c === end.c) return text;
      const value = /[\t\r\n"]/.test(text) ? '"' + text.replaceAll('"', '""') + '"' : text;
      size += value.length + (r === start.r && c === start.c ? 0 : 1);
      if (size > 4_000_000) return null;
      values.push(value);
    }
    rows.push(values.join("\t"));
  }
  return rows.join("\n");
}

export function matches(book: Book, query: string) {
  const needle = query.toLowerCase();
  const hits: { sheet: number; cell: Cell }[] = [];
  if (needle)
    book.sheets.forEach((sheet, i) => {
      for (const cell of sheet.cells) if (cell.text?.toLowerCase().includes(needle)) hits.push({ sheet: i, cell });
    });
  return hits;
}

export function offsets(widths: number[]) {
  const starts = [0];
  for (const width of widths) starts.push(starts[starts.length - 1]! + width);
  return starts;
}

export function columnAt(starts: number[], x: number) {
  let lo = 0,
    hi = starts.length - 1;
  while (hi - lo > 1) {
    const mid = (lo + hi) >>> 1;
    if (starts[mid]! <= x) lo = mid;
    else hi = mid;
  }
  return lo;
}
