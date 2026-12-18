import { decodeBase64 } from "../hex";

// Import assets as data in a separate lazy chunk. WKWebView needn't grant fetch
// access to the app origin, and a PDF can never supply an arbitrary URL.
const files = import.meta.glob<string>(
  "/node_modules/pdfjs-dist/{cmaps/*.bcmap,standard_fonts/*.{pfb,ttf},wasm/{jbig2,openjpeg,qcms_bg}.wasm}",
  { query: "?url&inline", import: "default", eager: true },
);

export function resource(kind: string, filename: string) {
  const dir = kind === "cMapUrl" ? "cmaps" : kind === "standardFontDataUrl" ? "standard_fonts" : "wasm";
  const data = files[`/node_modules/pdfjs-dist/${dir}/${filename}`];
  if (!data?.startsWith("data:")) throw new Error("Missing PDF resource");
  return decodeBase64(data.slice(data.indexOf(",") + 1));
}
