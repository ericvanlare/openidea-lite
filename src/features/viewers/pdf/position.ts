export interface Position {
  pageNumber: number;
  left: number;
  top: number;
  zoom: "page-width" | number;
}

const storageKey = "openidea.pdf.positions";
const limit = 64;

function history(): Map<string, Position> {
  try {
    const entries = JSON.parse(localStorage.getItem(storageKey) ?? "[]");
    return new Map(entries.slice(-limit));
  } catch {
    return new Map();
  }
}

export function recall(id: string, pages: number): Position | undefined {
  const pos = history().get(id);
  if (
    pos &&
    Number.isInteger(pos.pageNumber) &&
    pos.pageNumber > 0 &&
    pos.pageNumber <= pages &&
    Number.isFinite(pos.left) &&
    Number.isFinite(pos.top) &&
    (pos.zoom === "page-width" || (Number.isFinite(pos.zoom) && pos.zoom >= 0.1 && pos.zoom <= 5))
  )
    return pos;
}

export function remember(id: string, pos: Position) {
  const entries = history();
  entries.delete(id);
  entries.set(id, pos);
  try {
    localStorage.setItem(storageKey, JSON.stringify([...entries].slice(-limit)));
  } catch {
    // Reading also works when storage is disabled.
  }
}
