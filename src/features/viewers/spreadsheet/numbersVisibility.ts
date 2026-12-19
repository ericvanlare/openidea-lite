import type { WorkSheet } from "xlsx";

// SheetJS exposes the current IWA table, its view and its data store while
// the archive is open. No archive metadata leaves the worker.
interface Field {
  type: number;
  data: Uint8Array;
}
type Message = (Field[] | undefined)[];
interface Decoder {
  decode(bytes: Uint8Array): Message;
  uint(bytes: Uint8Array): number;
  packed(bytes: Uint8Array): number[];
  resolve(field: Field): Message | undefined;
}

export function numbersVisibility(
  sheet: WorkSheet,
  view: Message,
  table: Message,
  store: Message,
  reader: Decoder,
): boolean {
  const decode = (field: Field) => reader.decode(field.data);
  const child = (m: Message, field: number): Message => (m[field]?.[0] ? decode(m[field][0]) : []);
  const uint = (m: Message, field: number) => (m[field]?.[0] ? reader.uint(m[field][0].data) >>> 0 : 0);
  // UUIDs contain two 64-bit varints. Converting either to Number loses bits.
  function uid(field?: Field) {
    if (!field) return;
    const id = decode(field);
    const lo = id[1]?.[0],
      hi = id[2]?.[0];
    return lo && hi ? lo.data.join(",") + "/" + hi.data.join(",") : undefined;
  }
  const states = child(table, 70)[2] ?? [];
  const selected = uid(view[8]?.[0]);
  // One table model can back multiple views with different filters.
  const active = selected
    ? states.map(decode).find((s) => uid(s[1]?.[0]) === selected)
    : states.length === 1
      ? decode(states[0]!)
      : undefined;
  if (states.length && !active) return false;
  let mapping: Message | undefined;

  function axis(rows: boolean) {
    const hidden = new Set<number>();
    const size = uint(table, rows ? 6 : 7);
    const headers = rows ? child(store, 1)[2] : store[2];
    for (const bucket of headers ?? []) {
      const fields = reader.resolve(bucket);
      if (!fields) return false;
      for (const field of fields[2] ?? []) {
        const header = decode(field);
        if (uint(header, 3)) hidden.add(uint(header, 1));
      }
    }

    // Base hidden states refer to UUIDs in sorted order, which need not
    // match the worksheet order. Resolve the ID through ColumnRowUIDMap.
    const extent = active && child(active, rows ? 3 : 2);
    const pending = new Set<string>();
    for (const item of extent?.[2] ?? []) {
      const state = decode(item);
      if (!uint(state, 2) && !uint(state, 3) && !uint(state, 4)) continue;
      const id = uid(state[1]?.[0]);
      if (!id) return false;
      pending.add(id);
    }
    if (pending.size) {
      const ref = table[46]?.[0];
      if (!ref) return false;
      mapping ??= reader.resolve(ref);
      if (!mapping) return false;
      const ids = mapping[rows ? 4 : 1] ?? [];
      const indices = (mapping[rows ? 5 : 2] ?? []).flatMap((f) =>
        f.type === 2 ? reader.packed(f.data) : [reader.uint(f.data) >>> 0],
      );
      for (const [i, field] of ids.entries()) {
        const id = uid(field);
        if (!id || !pending.delete(id)) continue;
        const index = indices[i];
        if (index === undefined || index >= size) return false;
        hidden.add(index);
      }
      if (pending.size) return false;
    }

    // A table with unresolved hidden data must not leak through Find or Copy.
    const minimum = rows
      ? Math.max(uint(table, 14), uint(table, 40), uint(table, 41))
      : Math.max(uint(table, 15), uint(table, 42));
    if (hidden.size < minimum) return false;
    if (hidden.size) {
      const info: { hidden: boolean }[] = [];
      for (const i of hidden) {
        if (i >= size) return false;
        info[i] = { hidden: true };
      }
      sheet[rows ? "!rows" : "!cols"] = info;
    }
    return true;
  }
  return axis(true) && axis(false);
}
