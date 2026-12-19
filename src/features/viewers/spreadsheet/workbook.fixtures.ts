import { CFB } from "xlsx";

// Tiny IWA archives with literal values and record IDs. No author workbooks
// or Apple frameworks are needed on the test machines.
function varint(n: number): number[] {
  return n < 128 ? [n] : [128 | (n & 127), ...varint(n >>> 7)];
}
export function int(field: number, n: number) {
  return [...varint(field * 8), ...varint(n)];
}
export function message(field: number, ...bytes: number[][]) {
  const data = bytes.flat();
  return [...varint(field * 8 + 2), ...varint(data.length), ...data];
}
export function ref(field: number, id: number) {
  return message(field, int(1, id));
}
export function packet(id: number, type: number, ...fields: number[][]) {
  const data = fields.flat();
  const header = [...int(1, id), ...message(2, int(1, type), int(3, data.length))];
  return [...varint(header.length), ...header, ...data];
}
export function archive(data: number[]) {
  // Single Snappy literal with a two-byte length.
  const chunk = [...varint(data.length), 244, (data.length - 1) & 255, (data.length - 1) >>> 8, ...data];
  const bytes = Uint8Array.from([0, chunk.length & 255, chunk.length >>> 8, 0, ...chunk]);
  const zip = CFB.utils.cfb_new();
  CFB.utils.cfb_add(zip, "Index/Document.iwa", bytes);
  return new Uint8Array(CFB.write(zip, { fileType: "zip", type: "array" }));
}

export function double(seconds: number) {
  const bytes = new Uint8Array(8);
  new DataView(bytes.buffer).setFloat64(0, seconds, true);
  return [...bytes];
}
export function decimal(coefficient: number, power: number) {
  const bytes = new Uint8Array(16);
  const dv = new DataView(bytes.buffer);
  dv.setBigUint64(0, BigInt(Math.abs(coefficient)), true);
  dv.setUint16(14, ((6176 + power) << 1) | (coefficient < 0 ? 0x8000 : 0), true);
  return [...bytes];
}
export function record(type: number, flags: number, body: number[], ...ids: number[]) {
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
export const text = (field: number, value: string) => message(field, [...new TextEncoder().encode(value)]);
export const format = (id: number, type: number, ...props: number[][]) =>
  message(3, int(1, id), message(6, int(1, type), ...props));

const namespaces = ["office", "table", "style", "text"]
  .map((name) => "xmlns:" + name + '="urn:oasis:names:tc:opendocument:xmlns:' + name + ':1.0"')
  .join(" ");

export function odsBytes(tables: string, auto = "", styles: string | null = "") {
  const zip = CFB.utils.cfb_new();
  function add(name: string, xml: string) {
    CFB.utils.cfb_add(zip, name, new TextEncoder().encode(xml));
  }
  add("mimetype", "application/vnd.oasis.opendocument.spreadsheet");
  add(
    "META-INF/manifest.xml",
    '<manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0"/>',
  );
  if (styles !== null)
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
  return new Uint8Array(CFB.write(zip, { fileType: "zip", type: "array" }));
}

export function numbersGrid(
  rows: number[][][],
  formats: number[][],
  extra: {
    strings?: string[];
    sheet?: number[];
    model?: number[];
    store?: number[];
    info?: number[];
    packets?: number[][];
  } = {},
) {
  const tiles = rows.map((cells, r) => {
    const bytes: number[] = [],
      offsets: number[] = [];
    for (const cell of cells) {
      offsets.push(bytes.length & 255, bytes.length >> 8);
      bytes.push(...cell);
    }
    return message(5, int(1, r), int(2, cells.length), message(6, bytes), message(7, offsets));
  });
  const store = message(
    4,
    message(3, message(1, ref(2, 5))),
    message(9, message(1, int(1, 0), int(2, 0))),
    ref(22, 6),
    ref(4, 7),
    extra.store ?? [],
  );
  return archive(
    [
      packet(1, 1, ref(1, 2)),
      packet(2, 2, text(1, "Statement"), ref(2, 3), extra.sheet ?? []),
      packet(3, 6000, ref(2, 4), extra.info ?? []),
      packet(
        4,
        6001,
        store,
        int(6, rows.length),
        int(7, Math.max(...rows.map((row) => row.length))),
        extra.model ?? [],
      ),
      packet(5, 6002, int(4, rows.length), ...tiles, int(7, 1)),
      packet(6, 6005, int(1, 2), ...formats),
      packet(7, 6005, int(1, 1), ...(extra.strings ?? []).map((s, i) => message(3, int(1, i + 1), text(3, s)))),
      ...(extra.packets ?? []),
    ].flat(),
  );
}
