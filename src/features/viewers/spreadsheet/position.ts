import type { Book, Point } from "./model";

const KEY = "openidea.spreadsheets.views";
export interface Position {
  sheet: number;
  left: number;
  top: number;
  point: Point;
}

function stored(): Map<string, Position> {
  try {
    return new Map(JSON.parse(localStorage.getItem(KEY) ?? "[]").slice(-48));
  } catch {
    return new Map();
  }
}

export function recall(book: Book): Position {
  const value = stored().get(book.fingerprint);
  if (value && Number.isInteger(value.sheet)) {
    const sheet = book.sheets[value.sheet];
    const p = value.point;
    if (
      sheet &&
      p &&
      [value.left, value.top, p.r, p.c].every((n) => Number.isFinite(n) && n >= 0) &&
      Number.isInteger(p.r) &&
      Number.isInteger(p.c) &&
      p.r < sheet.rows.length &&
      p.c < sheet.columns.length
    )
      return value;
  }
  return { sheet: 0, top: 0, left: 0, point: { r: 0, c: 0 } };
}

export function remember(fingerprint: string, value: Position) {
  if (!fingerprint) return;
  const views = stored();
  views.delete(fingerprint);
  views.set(fingerprint, value);
  try {
    localStorage.setItem(KEY, JSON.stringify([...views].slice(-48)));
  } catch {
    /* Storage is optional. */
  }
}
