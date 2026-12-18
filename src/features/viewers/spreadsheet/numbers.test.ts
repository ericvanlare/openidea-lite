import { expect, it } from "vitest";
import { CFB } from "xlsx";
import { formattedText } from "./formats";
import { between, copyText, indexSheet, matches, summary } from "./model";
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
  return archive(data);
}

function archive(data: number[]) {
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

// Small version 5 data records, with literal decimal coefficients and seconds
// since 2001-01-01. No spreadsheet writer or platform date conversion involved.
function formatsWorkbook() {
  function date(seconds: number) {
    const bytes = new Uint8Array(8);
    new DataView(bytes.buffer).setFloat64(0, seconds, true);
    return [...bytes];
  }
  function decimal(coefficient: number, power: number) {
    const bytes = new Uint8Array(16);
    const dv = new DataView(bytes.buffer);
    dv.setUint32(0, Math.abs(coefficient), true);
    dv.setUint16(14, ((6176 + power) << 1) | (coefficient < 0 ? 0x8000 : 0), true);
    return [...bytes];
  }
  function record(type: number, flags: number, body: number[], ...ids: number[]) {
    return [
      5,
      type,
      0,
      0,
      0,
      0,
      0,
      0,
      flags & 255,
      (flags >> 8) & 255,
      flags >> 16,
      0,
      ...body,
      ...ids.flatMap((id) => [id, 0, 0, 0]),
    ];
  }
  const cells = [
    record(5, 0x8004, date(609984000), 1),
    record(5, 0x8004, date(610033500), 2),
    record(5, 4, date(-86400)),
    record(2, 0x2001, decimal(25, -2), 3),
    record(10, 0x4001, decimal(250, 0), 4),
    record(10, 0x6001, decimal(-123450, -2), 3, 4),
    record(5, 0x8004, date(0), 5),
    record(7, 0x12002, date(5400), 3, 6),
    record(2, 0x2001, decimal(170, 0), 7),
    record(8, 0, []),
    record(0, 0x200, [], 1),
  ];
  const bytes: number[] = [],
    offsets: number[] = [];
  for (const cell of cells) {
    offsets.push(bytes.length & 255, bytes.length >> 8);
    bytes.push(...cell);
  }
  const row = message(5, int(1, 0), int(2, cells.length), message(6, bytes), message(7, offsets));
  const store = message(4, message(3, message(1, ref(2, 5))), message(9, message(1, int(1, 0), int(2, 0))), ref(22, 6));
  const text = (field: number, value: string) => message(field, [...new TextEncoder().encode(value)]);
  const format = (id: number, type: number, ...props: number[][]) =>
    message(3, int(1, id), message(6, int(1, type), ...props));
  return archive(
    [
      packet(1, 1, ref(1, 2)),
      packet(2, 2, text(1, "Statement"), ref(2, 3)),
      packet(3, 6000, ref(2, 4)),
      packet(4, 6001, store, int(6, 1), int(7, cells.length)),
      packet(5, 6002, int(4, 1), row, int(7, 1)),
      packet(
        6,
        6005,
        int(1, 2),
        format(1, 261, text(14, "d MMM yyyy")),
        format(2, 261, text(14, "yyyy-MM-dd HH:mm")),
        format(3, 258, int(2, 0)),
        format(4, 257, int(2, 2), text(3, "GBP"), int(4, 2), int(5, 1)),
        format(5, 261, text(14, "h:mm:ss a")),
        format(6, 268, int(7, 1), int(15, 4), int(16, 8), int(40, 0)),
        format(7, 269, int(8, 16), int(9, 4)),
      ),
    ].flat(),
  );
}

it("keeps the Numbers epoch, wall time, money, percentages and duration units in display, Find and Copy", () => {
  const book = { ...parse(formatsWorkbook()), fingerprint: "formats" };
  const sheet = book.sheets[0]!;
  const range = between({ r: 0, c: 0 }, { r: 0, c: 10 });
  const expected = [
    "1 May 2020",
    "2020-05-01 13:45",
    "2000-12-31",
    "25%",
    "£250.00",
    "(£1,234.50)",
    "12:00:00 AM",
    "1h 30m",
    "00AA",
    "#ERROR!",
    null,
  ];
  expect(sheet.cells.map((c) => c.text)).toEqual(expected);
  expect(matches(book, "£250.00").map((m) => m.cell.c)).toEqual([4]);
  expect(copyText(indexSheet(sheet).cells, range, "?")).toBe(expected.map((v) => v ?? "?").join("\t"));
  expect(summary(sheet, range)).toEqual({ count: 11, sum: -814.25, average: -814.25 / 4 });
});

it("keeps identifiers intact in automatic number formats and signs visible without color", () => {
  const id = { t: "n" as const, v: 1234567890123456 };
  expect(formattedText({ ...id, liteFormat: { type: 256, places: 253 } })).toBe("1234567890123456");
  expect(formattedText({ ...id, liteFormat: { type: 256, grouping: true } })).toBe("1,234,567,890,123,456");
  expect(formattedText({ t: "n", v: -0.125, liteFormat: { type: 258, places: 1, negative: 1 } })).toBe("-12.5%");
});

it("falls back to unambiguous dates if a Numbers format is missing or unsupported", () => {
  const cell = { t: "n" as const, v: 0, liteSeconds: 610033500 };
  expect(formattedText({ ...cell, liteFormat: { type: 261, pattern: "qqq y" } })).toBe("2020-05-01 13:45:00");
  expect(formattedText({ ...cell, liteFormat: { type: 261, pattern: "EEE, d MMM yyyy 'at' h:mm a" } })).toBe(
    "Fri, 1 May 2020 at 1:45 PM",
  );
  expect(formattedText({ ...cell, liteSeconds: 0 })).toBe("2001-01-01");
});
