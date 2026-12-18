import { expect, it } from "vitest";
import { CFB } from "xlsx";
import { address, between, copyText, indexSheet, matches, summary } from "./model";
import { parse } from "./parse";

const namespaces = ["office", "table", "style", "text"]
  .map((name) => "xmlns:" + name + '="urn:oasis:names:tc:opendocument:xmlns:' + name + ':1.0"')
  .join(" ");

function ods(tables: string, auto = "", styles = "") {
  const zip = CFB.utils.cfb_new();
  function add(name: string, xml: string) {
    CFB.utils.cfb_add(zip, name, new TextEncoder().encode(xml));
  }
  add("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
  add(
    "META-INF/manifest.xml",
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>',
  );
  add(
    "styles.xml",
    `<office:document-styles ${namespaces}><office:styles>${styles}</office:styles></office:document-styles>`,
  );
  add(
    "content.xml",
    `<office:document-content ${namespaces}>
    <office:automatic-styles>${auto}</office:automatic-styles>
    <office:body><office:spreadsheet>${tables}</office:spreadsheet></office:body>
  </office:document-content>`,
  );
  return { ...parse(new Uint8Array(CFB.write(zip, { fileType: "zip", type: "array" }))), fingerprint: "ods" };
}

const number = (v: number) =>
  `<table:table-cell office:value-type="float" office:value="${v}"><text:p>${v}</text:p></table:table-cell>`;
const secret = number(98765);

it("omits hidden ODS sheets, filtered rows and repeated hidden columns from the grid, search, copy and totals", () => {
  const book = ods(
    `
    <table:table table:name="Hidden" table:style-name="child"><table:table-row>${secret}</table:table-row></table:table>
    <table:table table:name="Report">
      <table:table-column/>
      <table:table-column table:visibility="collapse" table:number-columns-repeated="2"/>
      <table:table-column/>
      <table:table-row>${number(1)}${secret}${secret}${number(2)}</table:table-row>
      <table:table-row table:visibility="filter">${secret}</table:table-row>
      <table:table-row table:visibility="collapse" table:number-rows-repeated="2">${secret}</table:table-row>
      <table:table-row>${number(3)}</table:table-row>
      <table:table-row table:number-rows-repeated="1048571" table:visibility="collapse"><table:table-cell table:number-columns-repeated="16384"/></table:table-row>
    </table:table>
    <table:table table:name="Also hidden" table:style-name="local"><table:table-row>${secret}</table:table-row></table:table>
    <table:table table:name="Next"><table:table-row>${number(4)}${number(5)}</table:table-row></table:table>`,
    `<style:style style:name="child" style:family="table" style:parent-style-name="base"/>
    <style:style style:name="local" style:family="table"><style:table-properties table:display="false"/></style:style>`,
    '<style:style style:name="base" style:family="table"><style:table-properties table:display="false"/></style:style>',
  );
  expect(book.sheets.map((s) => s.name)).toEqual(["Report", "Next"]);
  const sheet = book.sheets[0]!;
  expect(sheet.cells.map((c) => address(sheet, c))).toEqual(["A1", "D1", "A5"]);
  expect(matches(book, "98765")).toEqual([]);
  const range = between({ r: 0, c: 0 }, { r: 1, c: 1 });
  expect(copyText(indexSheet(sheet).cells, range, "?")).toBe("1\t2\n3\t");
  expect(summary(sheet, range)).toEqual({ count: 3, sum: 6, average: 2 });
  expect(book.sheets[1]!.cells.map((c) => c.text)).toEqual(["4", "5"]);
});

it("keeps nested groups collapsed and advances past empty rows", () => {
  const book = ods(`<table:table table:name="Grouped">
   <table:table-column-group table:display="false"><table:table-column-group><table:table-column/></table:table-column-group></table:table-column-group>
   <table:table-column/>
   <table:table-row-group table:display="false"><table:table-row-group><table:table-row>${secret}${secret}</table:table-row></table:table-row-group></table:table-row-group>
   <table:table-row table:number-rows-repeated="2"/>
   <table:table-row>${secret}${number(8)}</table:table-row>
 </table:table>`);
  const sheet = book.sheets[0]!;
  expect(sheet.rows).toEqual([1, 2, 3]);
  expect(sheet.columns).toEqual([1]);
  expect(sheet.cells.map((c) => [address(sheet, c), c.text])).toEqual([["B4", "8"]]);
});

it("reads compact typed ODS cells and distinguishes a missing saved result from zero", () => {
  const sheet = ods(`<table:table table:name="Compact"><table:table-row>
   <table:table-cell office:value-type="percentage" office:value="0.25"/>
   <table:table-cell office:value-type="currency" office:currency="GBP" office:value="250.5"/>
   <table:table-cell office:value-type="boolean" office:boolean-value="false"/>
   <table:table-cell office:value-type="string" office:string-value="001" table:number-columns-repeated="2"/>
   <table:table-cell table:formula="of:=2+2"/>
   <table:table-cell table:formula="of:=2-2" office:value-type="float" office:value="0"/>
   <table:table-cell office:value-type="date" office:date-value="2020-05-01"><text:p>1 May 2020</text:p></table:table-cell>
 </table:table-row></table:table>`).sheets[0]!;
  expect(sheet.cells.map((c) => c.text)).toEqual(["25%", "£250.5", "FALSE", "001", "001", null, "0", "1 May 2020"]);
  expect(sheet.cells[5]?.formula).toBe("2+2");
  expect(sheet.cells[7]?.numeric).toBeUndefined();
});

it("bounds nonempty ODS repeats even in compact cells", () => {
  expect(() =>
    ods(`<table:table table:name="Large"><table:table-row table:number-rows-repeated="200000">
 <table:table-cell office:value-type="float" office:value="1" table:number-columns-repeated="2"/>
 </table:table-row></table:table>`),
  ).toThrow("Workbook limit");
});

it("keeps timestamps and elapsed time when ODS has no saved text and handles absent time caches", () => {
  const sheet = ods(`<table:table table:name="Times"><table:table-row>
   <table:table-cell office:value-type="date" office:date-value="2020-05-01T13:45:30"/>
   <table:table-cell office:value-type="time" office:time-value="PT27H30M"/>
   <table:table-cell office:value-type="time" office:time-value="-PT1H15M"/>
   <table:table-cell table:formula="of:=NOW()" office:value-type="date"/>
   <table:table-cell table:formula="of:=NOW()" office:value-type="time"/>
 </table:table-row></table:table>`).sheets[0]!;
  expect(sheet.cells.map((c) => c.text)).toEqual(["2020-05-01 13:45:30", "27:30:00", "-1:15:00", null, null]);
  expect(sheet.cells.every((c) => c.numeric === undefined)).toBe(true);
});
