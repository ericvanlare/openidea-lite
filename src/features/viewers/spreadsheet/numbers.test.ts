import { expect, it } from "vitest";
import {
  archive,
  int,
  message,
  ref,
  packet,
  double,
  decimal,
  record,
  format,
  text,
  numbersGrid,
} from "./workbook.fixtures";
import { formattedText } from "./formats";
import { between, copyText, indexSheet, matches, summary } from "./model";
import { parse } from "./parse";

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
  const cells = [
    record(5, 0x8004, double(609984000), 1),
    record(5, 0x8004, double(610033500), 2),
    record(5, 4, double(-86400)),
    record(2, 0x2001, decimal(25, -2), 3),
    record(10, 0x4001, decimal(250, 0), 4),
    record(10, 0x6001, decimal(-123450, -2), 3, 4),
    record(5, 0x8004, double(0), 5),
    record(7, 0x12002, double(5400), 3, 6),
    record(2, 0x2001, decimal(170, 0), 7),
    record(8, 0, []),
    record(0, 0x200, [], 1),
  ];
  return numbersGrid(
    [cells],
    [
      format(1, 261, text(14, "d MMM yyyy")),
      format(2, 261, text(14, "yyyy-MM-dd HH:mm")),
      format(3, 258, int(2, 0)),
      format(4, 257, int(2, 2), text(3, "GBP"), int(4, 2), int(5, 1)),
      format(5, 261, text(14, "h:mm:ss a")),
      format(6, 268, int(7, 1), int(15, 4), int(16, 8), int(40, 0)),
      format(7, 269, int(8, 16), int(9, 4)),
    ],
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

// Non-identity ordering. The two IDs share their low bits, so treating a
// 64-bit UUID half as an ordinary 32-bit field would hide the wrong cell.
function uuid(field: number, high: number) {
  return message(field, high ? [8, 129, 128, 128, 128, 128, 128, 128, 128, 128, 1] : int(1, 1), int(2, 7));
}

function hiddenTable(mode: "uid" | "packed" | "missing" | "header" | "count" | "wrongView" | "mixed") {
  const n = (v: number) => record(2, 1, decimal(v, 0));
  const rows = [
    [n(111), n(444)],
    [n(222), n(333)],
  ];
  const order = (field: number) => (mode === "packed" ? message(field, [1, 0]) : [...int(field, 1), ...int(field, 0)]);
  const ids = packet(8, 6007, uuid(1, 1), uuid(1, 0), order(2), uuid(4, 1), uuid(4, 0), order(5));
  const state = message(
    2,
    uuid(1, 1),
    message(2, message(2, uuid(1, 1), int(2, 1))),
    message(3, message(2, uuid(1, 0), int(3, 1))),
  );
  const store = mode === "header" ? [...message(1, ref(2, 9)), ...ref(2, 10)] : [];
  const owner =
    mode === "count" || mode === "header"
      ? []
      : message(70, ...(mode === "wrongView" || mode === "mixed" ? [state] : [message(2, uuid(1, 0)), state]));
  return numbersGrid(rows, [], {
    model: [...int(40, 1), ...int(42, 1), ...owner, ...(mode === "missing" ? [] : ref(46, 8))],
    info: uuid(8, mode === "wrongView" ? 0 : 1),
    sheet: mode === "mixed" ? ref(2, 11) : [],
    store,
    packets: [
      ids,
      packet(9, 6006, message(2, int(1, 0), int(3, 2))),
      packet(10, 6006, message(2, int(1, 1), int(3, 1))),
      packet(11, 6000, ref(2, 4), uuid(8, 0)),
    ],
  });
}

it.each(["uid", "packed", "header"] as const)(
  "maps hidden and filtered Numbers data to original coordinates using %s records",
  (mode) => {
    const book = { ...parse(hiddenTable(mode)), fingerprint: mode };
    const sheet = book.sheets[0]!;
    expect(sheet.rows).toEqual([1]);
    expect(sheet.columns).toEqual([0]);
    expect(sheet.cells.map((c) => c.text)).toEqual(["222"]);
    expect(matches(book, "111")).toEqual([]);
    expect(matches(book, "333")).toEqual([]);
  },
);
it.each(["missing", "count", "wrongView"] as const)(
  "withholds a table with unresolved hidden Numbers data (%s)",
  (mode) => {
    expect(() => parse(hiddenTable(mode))).toThrow("No worksheet");
  },
);

it("keeps the readable Numbers view and reports an unresolved sibling view as partial", () => {
  const book = parse(hiddenTable("mixed"));
  expect(book.partial).toBe(true);
  expect(book.sheets).toHaveLength(1);
  expect(book.sheets[0]!.cells.map((c) => c.text)).toEqual(["222"]);
});
