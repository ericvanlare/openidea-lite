import { utils, type CellObject } from "xlsx";

// Display metadata from the pinned SheetJS patch. Keep the original value for
// statistics, even when the saved format rounds it or expresses a percentage.
export interface WorkbookCell extends CellObject {
  liteSeconds?: number;
  liteMissing?: boolean;
  liteDuration?: boolean;
  liteFormat?: {
    type: number;
    currency?: string;
    places?: number;
    grouping?: boolean;
    negative?: number;
    base?: number;
    width?: number;
    signed?: boolean;
    pattern?: string;
  };
}

const months = "January February March April May June July August September October November December".split(" ");
const days = "Sunday Monday Tuesday Wednesday Thursday Friday Saturday".split(" ");
const pad = (n: number, width: number) => String(n).padStart(width, "0");

// Numbers stores a wall-clock time relative to 2001. Never apply the machine's
// timezone or Excel's 1900/1904 serial date rules to that value.
function dateText(seconds: number, pattern?: string) {
  const d = new Date(Date.UTC(2001, 0, 1) + Math.round(seconds * 1000));
  if (!Number.isFinite(d.getTime())) throw new Error("Invalid date");
  const iso = d
    .toISOString()
    .slice(0, -1)
    .replace("T", " ")
    .replace(/( 00:00:00)?\.000$/, "");
  if (!pattern || pattern.length > 128) return iso;
  let text = "";
  for (const [token] of pattern.matchAll(/''|'(?:[^']|'')*'|([a-zA-Z])\1*|./gs)) {
    const size = token.length;
    const hour = d.getUTCHours();
    switch (token[0]) {
      case "'":
        if (size === 1) return iso;
        text += token === "''" ? "'" : token.slice(1, -1).replaceAll("''", "'");
        break;
      case "y":
        text += size === 2 ? pad(d.getUTCFullYear() % 100, 2) : pad(d.getUTCFullYear(), Math.max(4, size));
        break;
      case "M":
      case "L":
        text +=
          size < 3
            ? pad(d.getUTCMonth() + 1, size)
            : months[d.getUTCMonth()]!.slice(0, size === 3 ? 3 : size === 5 ? 1 : undefined);
        break;
      case "d":
        text += pad(d.getUTCDate(), size);
        break;
      case "E":
        text += days[d.getUTCDay()]!.slice(0, size < 4 ? 3 : size === 5 ? 1 : undefined);
        break;
      case "h":
        text += pad(hour % 12 || 12, size);
        break;
      case "H":
        text += pad(hour, size);
        break;
      case "m":
        text += pad(d.getUTCMinutes(), size);
        break;
      case "s":
        text += pad(d.getUTCSeconds(), size);
        break;
      case "S":
        text += pad(d.getUTCMilliseconds(), 3).slice(0, size).padEnd(size, "0");
        break;
      case "a":
        text += hour < 12 ? "AM" : "PM";
        break;
      default:
        if (/[a-zA-Z]/.test(token)) return iso;
        text += token;
    }
  }
  return text;
}

const formats = new Map<string, Intl.NumberFormat>();

function savedText(cell: WorkbookCell) {
  const f = cell.liteFormat;
  if (cell.liteSeconds !== undefined) return dateText(cell.liteSeconds, f?.pattern);
  if (cell.w !== undefined) return cell.w;
  if (typeof cell.v !== "number") return;
  if (cell.liteDuration) return String(cell.v) + "d";
  if (!f) return;
  // A Numbers base format can represent an identifier such as 00AA.
  if (f.type === 269 && f.base && f.base >= 2 && f.base <= 36 && Number.isSafeInteger(cell.v)) {
    if (cell.v < 0 && !f.signed && [2, 8, 16].includes(f.base)) {
      const bits = Math.max(32, Math.ceil(Math.log2(-cell.v)) + 1);
      return BigInt.asUintN(bits, BigInt(cell.v)).toString(f.base).toUpperCase();
    }
    const digits = Math.abs(cell.v).toString(f.base).toUpperCase();
    return (cell.v < 0 ? "-" : "") + digits.padStart(Math.min(f.width ?? 0, 128), "0");
  }
  if (![256, 257, 258, 259].includes(f.type)) return;

  const places = f.places !== undefined && f.places >= 0 && f.places <= 20 ? f.places : undefined;
  // Automatic decimals use 15 significant digits. An integer can have
  // 16 meaningful digits even when it fits exactly in a JavaScript number.
  const precision = Number.isInteger(cell.v) ? 17 : 15;
  if (f.type === 256 && places === undefined && !f.grouping) {
    return Number.isInteger(cell.v) ? String(cell.v) : String(Number(cell.v.toPrecision(precision)));
  }
  const currency = f.type === 257 && /^[A-Z]{3}$/.test(f.currency ?? "") ? f.currency : undefined;
  const style = currency ? "currency" : f.type === 258 ? "percent" : "decimal";
  const scientific = f.type === 259;
  const key = [style, currency, places, !!f.grouping, scientific, precision].join("/");
  let formatter = formats.get(key);
  if (!formatter) {
    formatter = new Intl.NumberFormat("en-US", {
      style,
      currency,
      useGrouping: !!f.grouping,
      notation: scientific ? "scientific" : "standard",
      ...(places !== undefined
        ? { minimumFractionDigits: places, maximumFractionDigits: places }
        : { maximumSignificantDigits: precision }),
    });
    if (formats.size < 128) formats.set(key, formatter);
  }
  // A red-only negative still needs a sign in the plain-text reader and clipboard.
  return cell.v < 0 && (f.negative === 2 || f.negative === 3)
    ? "(" + formatter.format(-cell.v) + ")"
    : formatter.format(cell.v);
}

// Excel's General formatter shortens numbers to fit an assumed column
// width. Lite resizes columns and also uses this text for search and copy.
export function formattedText(cell: WorkbookCell): string {
  const value = cell.v;
  const number = cell.t === "n" && typeof value === "number" && Number.isFinite(value);
  if (
    number &&
    cell.liteSeconds === undefined &&
    !cell.liteDuration &&
    !cell.liteFormat &&
    ((typeof cell.z === "string" && /^general$/i.test(cell.z)) || (!cell.z && cell.w === undefined))
  )
    return String(value);
  const text = savedText(cell) ?? utils.format_cell(cell);
  if (!number || value >= 0 || cell.liteFormat || !/\d/.test(text)) return text;
  // A color-only negative loses its sign in plain text. Keep accounting
  // parentheses and existing signs, including trailing and Unicode minus.
  const amount = text.replace(/(\d)[eE][+-]\d+/g, "$1");
  if (/^[^\d]*[-−]|[-−]\s*$/.test(amount) || /\([^)]*\d[^)]*\)/.test(text)) return text;
  return "-" + text;
}
