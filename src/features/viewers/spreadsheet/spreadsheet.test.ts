import { describe, expect, it } from "vitest";
import { utils, write, type WorkSheet } from "xlsx";
import {
  address,
  between,
  columnAt,
  columnName,
  copyText,
  indexSheet,
  matches,
  offsets,
  summary,
  FILE_LIMIT,
} from "./model";
import { failure, parse } from "./parse";
import { recall, remember } from "./position";

function encode(ws: WorkSheet) {
  const wb = utils.book_new();
  utils.book_append_sheet(wb, ws, "Visible");
  utils.book_append_sheet(wb, utils.aoa_to_sheet([["secret"]]), "Hidden");
  utils.book_set_sheet_visibility(wb, 1, 2);
  utils.book_append_sheet(wb, utils.aoa_to_sheet([["Other"]]), "Notes");
  return new Uint8Array(write(wb, { bookType: "xlsx", type: "array" }));
}
const first = { r: 0, c: 0 };

describe("read-only spreadsheet preview", () => {
  it("distinguishes absent cached results from a saved zero and never recalculates", () => {
    const bytes = encode(
      utils.aoa_to_sheet([
        [
          { t: "n", f: "2+2" },
          { t: "n", v: 0, f: "2-2" },
          { t: "n", v: 17, f: "2+2" },
          { t: "n", v: 44562, z: "yyyy-mm-dd" },
          true,
          "003",
        ],
      ]),
    );
    const book = parse(bytes);
    const sheet = book.sheets[0]!;
    expect(book.sheets.map((s) => s.name)).toEqual(["Visible", "Notes"]);
    expect(sheet.cells.map((c) => c.text)).toEqual([null, "0", "17", "2022-01-01", "TRUE", "003"]);
    const range = between(first, { r: 0, c: 5 });
    expect(summary(sheet, range)).toEqual({ count: 6, sum: 17, average: 8.5 });
    expect(copyText(indexSheet(sheet).cells, range, "Unavailable")).toBe("Unavailable\t0\t17\t2022-01-01\tTRUE\t003");
  });
  it("distinguishes saved blank strings from missing formula results", () => {
    const sheet = parse(
      encode(
        utils.aoa_to_sheet([
          [
            { t: "s", v: "", f: 'IF(1,"","other")' },
            { t: "n", f: "2+2" },
            { t: "s", v: "found", f: '"found"' },
          ],
        ]),
      ),
    ).sheets[0]!;
    expect(sheet.cells.map((c) => c.text)).toEqual(["", null, "found"]);
    expect(copyText(indexSheet(sheet).cells, between(first, { r: 0, c: 2 }), "Unavailable")).toBe(
      "\tUnavailable\tfound",
    );
  });
  it("keeps original addresses, skips hidden data and retains visible merges", () => {
    const ws = utils.aoa_to_sheet([["Other", "secret", "covered"], ["secret"], [null, null, 'line "1"\nline 2']]);
    ws["!rows"] = [{}, { hidden: true }];
    ws["!cols"] = [{}, { hidden: true }];
    ws["!merges"] = [utils.decode_range("A1:C1")];
    const book = { ...parse(encode(ws)), fingerprint: "example" };
    const sheet = book.sheets[0]!;
    expect(address(sheet, sheet.cells[1]!)).toBe("C3");
    expect(sheet.merges).toEqual([{ start: first, end: { r: 0, c: 1 } }]);
    expect(matches(book, "secret")).toEqual([]);
    expect(matches(book, "covered")).toEqual([]);
    expect(matches(book, "oTHER").map((m) => m.sheet)).toEqual([0, 1]);
    expect(copyText(indexSheet(sheet).cells, between({ r: 1, c: 1 }, first), "")).toBe(
      'Other\t\n\t"line ""1""\nline 2"',
    );
    expect(copyText(indexSheet(sheet).cells, between(sheet.cells[1]!, sheet.cells[1]!), "")).toBe('line "1"\nline 2');
    const view = { sheet: 1, top: 30, left: 10, point: first };
    remember(book.fingerprint, view);
    expect(recall(book)).toEqual(view);
    expect(recall({ ...book, fingerprint: "changed" }).sheet).toBe(0);
    remember(book.fingerprint, { ...view, point: { r: 99, c: 0 } });
    expect(recall(book).sheet).toBe(0);
  });
  it("does not include values hidden by formatting in the selection statistics", () => {
    const sheet = parse(encode(utils.aoa_to_sheet([[{ t: "n", v: 15, z: ";;;" }, 10]]))).sheets[0]!;
    expect(sheet.cells[0]?.text).toBe("");
    expect(summary(sheet, between(first, { r: 0, c: 1 }))).toEqual({ count: 1, sum: 10, average: 10 });
  });
  it("limits very large selections and finds the visible column at each boundary", () => {
    expect(columnName(16383)).toBe("XFD");
    const starts = offsets([50, 200, 10]);
    expect([-1, 49, 50, 249, 250, 9999].map((x) => columnAt(starts, x))).toEqual([0, 0, 1, 1, 2, 2]);
    expect(copyText(new Map([[0, { ...first, text: '"'.repeat(4_000_001) }]]), between(first, first), "")).toBeNull();
    expect(copyText(new Map(), between(first, { r: 100000, c: 1000 }), "")).toBeNull();
  });
  it("rejects invalid Excel column spans even if other sheets are readable", () => {
    const sheet = utils.aoa_to_sheet([["Hello"]]);
    sheet["!cols"] = [];
    sheet["!cols"][16384] = { width: 20 };
    expect(() => parse(encode(sheet))).toThrow("Workbook limit");
  });
  it("rejects arbitrary text, excessive input and oversized ZIP entries and merges", () => {
    expect(() => parse(new TextEncoder().encode("a,b,c"))).toThrow("Unsupported");
    expect(() => parse(new Uint8Array(FILE_LIMIT + 1))).toThrow();
    const ws = utils.aoa_to_sheet([["Hello"]]);
    const bytes = encode(ws);
    const central = bytes.findIndex(
      (v, i) => v === 80 && bytes[i + 1] === 75 && bytes[i + 2] === 1 && bytes[i + 3] === 2,
    );
    expect(central).toBeGreaterThan(0);
    new DataView(bytes.buffer).setUint32(central + 24, 67_108_865, true);
    expect(() => parse(bytes)).toThrow("Workbook limit");
    ws["!merges"] = [utils.decode_range("A1:C100000")];
    expect(() => parse(encode(ws))).toThrow();
    expect(failure(new Error("Unsupported password protection"))).toBe("locked");
  });
});

describe.each(["xlsx", "xlsm", "xlsb", "xls"] as const)("%s display values", (bookType) => {
  it.each([false, true])("preserves dates, units, identifiers and errors (1904 system %s)", (date1904) => {
    const sheet = utils.aoa_to_sheet([
      [
        { t: "n", v: date1904 ? 42735 : 44197, z: "yyyy-mm-dd" },
        { t: "n", v: 0.25, z: "0%" },
        { t: "n", v: 1234.5, z: '"£"#,##0.00' },
        { t: "n", v: 0.5625, z: "hh:mm" },
        { t: "n", v: 123, z: "00000" },
        { t: "e", v: 7 },
        false,
        { t: "n", v: 0, f: "2-2" },
        "001",
        "hidden",
        "end",
      ],
    ]);
    sheet["!cols"] = Array.from({ length: 11 }, (_, i) => ({ hidden: i === 9 }));
    const wb = utils.book_new();
    utils.book_append_sheet(wb, sheet, "Visible");
    utils.book_append_sheet(wb, utils.aoa_to_sheet([["hidden"]]), "Private");
    utils.book_set_sheet_visibility(wb, 1, 1);
    wb.Workbook!.WBProps = { date1904 };
    const book = parse(new Uint8Array(write(wb, { type: "array", bookType, cellStyles: true })));
    expect(book.sheets.map((s) => s.name)).toEqual(["Visible"]);
    const shown = book.sheets[0]!;
    expect(shown.cells.map((c) => c.text)).toEqual([
      "2021-01-01",
      "25%",
      "£1,234.50",
      "13:30",
      "00123",
      "#DIV/0!",
      "FALSE",
      "0",
      "001",
      "end",
    ]);
    expect(address(shown, shown.cells.at(-1)!)).toBe("K1");
    expect(summary(shown, between(first, { r: 0, c: 9 }))).toEqual({ count: 10, sum: 1357.75, average: 339.4375 });
  });
});
