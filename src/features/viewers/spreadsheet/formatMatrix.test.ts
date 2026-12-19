import { describe, expect, it } from "vitest";
import { CFB, utils, write } from "xlsx";
import { address, between, copyText, indexSheet, matches, summary } from "./model";
import { parse } from "./parse";
import {
  decimal,
  double,
  format,
  int,
  message,
  numbersGrid,
  odsBytes,
  packet,
  record,
  ref,
  text,
} from "./workbook.fixtures";

const excelTypes = ["xlsx", "xlsm", "xlsb", "xls"] as const;
type ExcelType = (typeof excelTypes)[number];

// The binary writers omit some records. Insert a BIFF8 hidden ROW and
// turn a known XLSB real cell into a cached formula, independently of read().
function binaryRecords(bytes: Uint8Array, type: "xls" | "xlsb", constant: number) {
  const xls = type === "xls";
  const book = CFB.read(bytes, { type: "array" });
  const file = CFB.find(book, xls ? "Workbook" : "/xl/worksheets/sheet1.bin")!;
  const data = new Uint8Array(file.content);
  const view = new DataView(data.buffer);
  let pos = 0;
  if (xls) {
    // First worksheet DIMENSIONS record, followed by row blocks.
    while (pos + 4 <= data.length && view.getUint16(pos, true) !== 0x0200) pos += 4 + view.getUint16(pos + 2, true);
    pos += 4 + view.getUint16(pos + 2, true);
    const row = [8, 2, 16, 0, 1, 0, 0, 0, 1, 0, 255, 0, 0, 0, 0, 0, 32, 0, 0, 0];
    file.content = Uint8Array.from([...data.slice(0, pos), ...row, ...data.slice(pos)]);
  } else {
    // BrtCellReal is a cell header followed by an IEEE double.
    pos = data.findIndex(
      (v, i) => v === 5 && data[i + 1] === 16 && i + 18 <= data.length && view.getFloat64(i + 10, true) === 17.125,
    );
    if (pos < 0) throw new Error("Missing cached formula cell");
    const formula = [0, 0, 3, 0, 0, 0, 0x1e, constant, 0, 0, 0, 0, 0];
    file.content = Uint8Array.from([
      ...data.slice(0, pos),
      9,
      16 + formula.length,
      ...data.slice(pos + 2, pos + 18),
      ...formula,
      ...data.slice(pos + 18),
    ]);
  }
  file.size = file.content.length;
  return new Uint8Array(CFB.write(book, { type: "array", fileType: xls ? "cfb" : "zip" }));
}

function excel(type: ExcelType, constant = 42) {
  const num = (v: number, z: string) => ({ t: "n", v, z });
  const sheet = utils.aoa_to_sheet([
    [num(-1234.5, "#,##0.00;[Red]#,##0.00"), 88888, "visible"],
    [77777],
    [num(-0.25, "0%;[Red]0%")],
    [num(1234.5, "#,##0.00;[Red]#,##0.00")],
    [123456789012],
    [123456789013],
    [num(-108900 / 86400, "[h]:mm")],
    [0],
    [false],
    [],
    [num(43952, "yyyy-mm-dd")],
    ["00123"],
    [{ t: "n", v: 17.125, f: String(constant), bf: [3, 0, 0x1e, constant, 0] }],
    [num(1234567.8912345, "General")],
    [num(250, '"£"0.00')],
  ]);
  sheet["!rows"] = [{}, { hidden: true }];
  sheet["!cols"] = [{}, { hidden: true }, {}];
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, "Data");
  const bytes = new Uint8Array(write(book, { type: "array", bookType: type, cellStyles: true }));
  return type === "xls" || type === "xlsb" ? binaryRecords(bytes, type, constant) : bytes;
}

function ods() {
  const n = (v: number, w?: string, kind = "float") =>
    `<table:table-cell office:value-type="${kind}" office:value="${v}">${w ? `<text:p>${w}</text:p>` : ""}</table:table-cell>`;
  const str = (v: string) => `<table:table-cell office:value-type="string" office:string-value="${v}"/>`;
  const rows = [
    n(-1234.5, "1,234.50") + n(88888) + str("visible"),
    n(77777),
    n(-0.25, "25%", "percentage"),
    n(1234.5, "1,234.50"),
    n(123456789012),
    n(123456789013),
    '<table:table-cell office:value-type="time" office:time-value="-PT30H15M"><text:p>-30:15</text:p></table:table-cell>',
    n(0),
    '<table:table-cell office:value-type="boolean" office:boolean-value="false"/>',
    "",
    '<table:table-cell office:value-type="date" office:date-value="2020-05-01"/>',
    str("00123"),
    '<table:table-cell table:formula="of:=42" office:value-type="float" office:value="17.125"/>',
    n(1234567.8912345),
    n(250, "£250.00", "currency"),
  ];
  return odsBytes(`<table:table table:name="Data">
   <table:table-column/><table:table-column table:visibility="collapse"/><table:table-column/>
   ${rows.map((cells, i) => `<table:table-row ${i === 1 ? 'table:visibility="filter"' : ""}>${cells}</table:table-row>`).join("")}
 </table:table>`);
}

function numbers() {
  const n = (v: number, power = 0, id = 1) => record(2, 0x2001, decimal(v, power), id);
  const str = (id: number) => record(3, 8, [], id);
  const rows = [
    [n(-12345, -1, 2), n(88888), str(1)],
    [n(77777)],
    [n(-25, -2, 3)],
    [n(12345, -1, 2)],
    [n(123456789012)],
    [n(123456789013)],
    [record(7, 0x10002, double(-108900), 4)],
    [n(0)],
    [record(6, 2, double(0))],
    [record(0, 0, [])],
    [record(5, 0x8004, double(609984000), 5)],
    [str(2)],
    [record(2, 0x2201, decimal(17125, -3), 1, 1)],
    [n(12345678912345, -7)],
    [record(10, 0x4001, decimal(250, 0), 6)],
  ];
  return numbersGrid(
    rows,
    [
      format(1, 256, int(2, 253)),
      format(2, 256, int(2, 2), int(4, 1), int(5, 1)),
      format(3, 258, int(2, 0), int(4, 1)),
      format(4, 268, int(7, 0), int(15, 4), int(16, 8), int(40, 0)),
      format(5, 261, text(14, "yyyy-MM-dd")),
      format(6, 257, int(2, 2), text(3, "GBP")),
    ],
    {
      strings: ["visible", "00123"],
      store: [...message(1, ref(2, 8)), ...ref(2, 9)],
      packets: [8, 9].map((id) => packet(id, 6006, message(2, int(1, 1), int(3, 1)))),
    },
  );
}

describe.each([...excelTypes, "ods", "numbers"] as const)("%s reader matrix", (type) => {
  const book = { ...parse(type === "numbers" ? numbers() : type === "ods" ? ods() : excel(type)), fingerprint: type };
  const sheet = book.sheets[0]!;
  const data = indexSheet(sheet).cells;
  const byAddress = new Map(sheet.cells.map((c) => [address(sheet, c), c]));
  function copy(a: string, b = a) {
    return copyText(data, between(byAddress.get(a)!, byAddress.get(b)!), "unavailable");
  }
  it("shows and copies signs even when a color is the only negative indicator", () => {
    expect(copy("A1")).toBe("-1,234.50");
    expect(copy("A3")).toBe("-25%");
    expect(copy("A4")).toBe("1,234.50");
    expect(copy("A15")).toBe("£250.00");
  });
  it("keeps distinct IDs and full precision in general cells, Find and Copy", () => {
    expect(copy("A5", "A6")).toBe("123456789012\n123456789013");
    expect(matches(book, "123456789013").map((m) => address(sheet, m.cell))).toEqual(["A6"]);
    expect(copy("A14")).toBe("1234567.8912345");
    expect(copy("A12")).toBe("00123");
  });
  it("preserves elapsed hours and calendar dates and excludes both from sums", () => {
    expect(copy("A7")).toBe("-30:15");
    expect(copy("A11")).toBe("2020-05-01");
    expect(byAddress.get("A11")?.numeric).toBeUndefined();
    expect(byAddress.get("A7")?.numeric).toBeUndefined();
  });
  it("distinguishes zero, false, blank and saved formula results", () => {
    expect(copy("A8", "A11")).toBe("0\nFALSE\n\n2020-05-01");
    expect(copy("A13")).toBe("17.125");
    if (type !== "numbers") expect(byAddress.get("A13")?.formula).toBe("42");
  });
  it("excludes hidden rows and columns from all operations and keeps original addresses", () => {
    expect(sheet.rows).not.toContain(1);
    expect(sheet.columns).toEqual([0, 2]);
    expect(copy("A1", "C1")).toBe("-1,234.50\tvisible");
    for (const query of ["77777", "88888"]) expect(matches(book, query)).toEqual([]);
    expect(summary(sheet, between(byAddress.get("A1")!, byAddress.get("A4")!))).toEqual({
      count: 3,
      sum: -0.25,
      average: -0.25 / 3,
    });
  });
});

it.each(excelTypes)("keeps signs, conditional formats and elapsed units distinct in %s", (bookType) => {
  const cases: [number, string, string][] = [
    [-12.3, "0.00;[Red](0.00)", "(12.30)"],
    [-12.3, '0.00;"−"0.00', "−12.30"],
    [-12.3, '0.00;[Red]"$"0.00', "-$12.30"],
    [-12.3, ";;;", ""],
    [-12.3, '0.0;[Red]0.0" per-kg"', "-12.3 per-kg"],
    [123456789013, "general", "123456789013"],
    [123456789012, "GENERAL", "123456789012"],
    [123, "000000", "000123"],
    [-0.00005, "0.0E+00;[Red]0.0E+00", "-5.0E-05"],
    [-0.125, "[Red][<0]0.0%;0.0%", "-12.5%"],
    [-1.25, "[h]:mm;[Red]([h]:mm)", "(30:00)"],
    [-1.25, "[h]:mm;-[h]:mm", "-30:00"],
    [-1.25, "[mm]:ss", "-1800:00"],
    [-1.25, "[ss].00", "-108000.00"],
    [-1.25, "hh:mm:ss", "-30:00:00"],
    [-1.25, "[h]:mm;;", ""],
    [-1.25, "hh:mm;[Red]hh:mm", "-30:00"],
    [-1.25, "hh:mm;[Red](hh:mm)", "(30:00)"],
    [-1.25, "hh:mm;-hh:mm", "-30:00"],
    [-1.25, "mm:ss", "-1800:00"],
    [-1.25, "mm:ss.0", "-1800:00.0"],
    [1.25, "mm:ss", "00:00"],
    [1.25, "hh:mm:ss", "06:00:00"],
    [0, "0;-0;;@", ""],
  ];
  const wb = utils.book_new();
  utils.book_append_sheet(wb, utils.aoa_to_sheet(cases.map(([v, z]) => [{ v, z, t: "n" }])), "Cases");
  const sheet = parse(new Uint8Array(write(wb, { bookType, type: "array" }))).sheets[0]!;
  expect(sheet.cells.map((c) => c.text)).toEqual(cases.map((c) => c[2]));
});

it("preserves a numeric zero formula in XLSB without replacing its saved result", () => {
  const sheet = parse(excel("xlsb", 0)).sheets[0]!;
  expect(sheet.cells.find((c) => address(sheet, c) === "A13")).toMatchObject({ text: "17.125", formula: "0" });
});
