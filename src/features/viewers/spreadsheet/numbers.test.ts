import { expect, it } from "vitest";
import { CFB } from "xlsx";
import { parse } from "./parse";

// Minimal synthetic Numbers archive. Recreate an empty merge list without
// bundling an author's spreadsheet or requiring Numbers on test machines.
function varint(n: number): number[] {
  return n < 128 ? [n] : [128 | (n & 127), ...varint(n >>> 7)];
}
function int(field: number, n: number) {
  return [...varint(field * 8), ...varint(n)];
}
function message(field: number, ...bytes: number[][]) {
  const data = bytes.flat();
  return [...varint(field * 8 + 2), ...varint(data.length), ...data];
}
function ref(field: number, id: number) {
  return message(field, int(1, id));
}
function packet(id: number, type: number, ...fields: number[][]) {
  const data = fields.flat();
  const header = [...int(1, id), ...message(2, int(1, type), int(3, data.length))];
  return [...varint(header.length), ...header, ...data];
}
function checklist(merge: "empty" | "one" | "invalid", color = true) {
  // A1 is a version 5 string cell referencing text 1 and style 2.
  const cell = [5, 3, 0, 0, 0, 0, 0, 0, 0x28, 0, 0, 0, 1, 0, 0, 0, 2, 0, 0, 0];
  const row = message(5, int(1, 0), int(2, 1), message(6, cell), message(7, [0, 0]));
  const store = message(
    4,
    message(3, message(1, ref(2, 5))),
    ref(4, 6),
    ref(5, 7),
    message(9, message(1, int(1, 0), int(2, 0))),
    ref(13, 9),
  );
  const origin = message(1, [13, 0, 0, 0, 0]);
  const size = message(2, [13, 1, 0, 2, 0]);
  const ranges = merge === "empty" ? [] : message(1, origin, merge === "one" ? size : []);
  // Opaque red, or a style with no fill.
  const fill = message(1, message(1, int(1, 1), [29, 0, 0, 128, 63], [37, 0, 0, 0, 0], [45, 0, 0, 0, 0]));
  const data = [
    packet(1, 1, ref(1, 2)),
    packet(2, 2, message(1, [...new TextEncoder().encode("Checklist")]), ref(2, 3)),
    packet(3, 6000, ref(2, 4)),
    packet(4, 6001, store, int(6, 1), int(7, 2)),
    packet(5, 6002, int(4, 1), row, int(7, 1)),
    packet(6, 6005, int(1, 1), message(3, int(1, 1), message(3, [...new TextEncoder().encode("Ready")]))),
    packet(7, 6005, int(1, 4), message(3, int(1, 2), ref(4, 8))),
    packet(8, 6004, message(11, color ? fill : [])),
    packet(9, 6144, ranges),
  ].flat();
  // Single Snappy literal with a two-byte length.
  const chunk = [...varint(data.length), 244, (data.length - 1) & 255, (data.length - 1) >>> 8, ...data];
  const bytes = Uint8Array.from([0, chunk.length & 255, chunk.length >>> 8, 0, ...chunk]);
  const zip = CFB.utils.cfb_new();
  CFB.utils.cfb_add(zip, "Index/Document.iwa", bytes);
  return new Uint8Array(CFB.write(zip, { fileType: "zip", type: "array" }));
}

it("reads Numbers values and solid fills with an empty merge archive", () => {
  const [sheet] = parse(checklist("empty")).sheets;
  expect(sheet?.name).toBe("Checklist");
  expect(sheet?.cells).toEqual([{ r: 0, c: 0, text: "Ready", fill: "#FF0000" }]);
  expect(sheet?.merges).toEqual([]);
});
it("preserves actual Numbers merges and accepts styles with no fill", () => {
  const [sheet] = parse(checklist("one", false)).sheets;
  expect(sheet?.merges).toEqual([{ start: { r: 0, c: 0 }, end: { r: 0, c: 1 } }]);
  expect(sheet?.cells).toEqual([{ r: 0, c: 0, text: "Ready" }]);
});
it("does not treat a broken merge record as an empty archive", () => {
  expect(() => parse(checklist("invalid"))).toThrow();
});
