import { execFileSync } from "node:child_process";
import { copyFileSync, cpSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { createRequire } from "node:module";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const icons = join(root, "src-tauri/icons");
const mobile = join(root, "mobile/icons");
const source = join(icons, "source");
const cli = createRequire(import.meta.url).resolve("@tauri-apps/cli/tauri.js");

function exportIcons(input: string, files: (string | [string, string])[], dir = icons) {
  const output = mkdtempSync(join(tmpdir(), "openidea-icons-"));
  try {
    execFileSync(process.execPath, [cli, "icon", join(dir, "source", input), "--output", output], { stdio: "inherit" });
    for (const file of files) {
      const [name, dest] = typeof file === "string" ? [file, file] : file;
      copyFileSync(join(output, name), join(dir, dest));
    }
    if (dir === mobile) {
      cpSync(join(output, "ios"), join(root, "mobile/gen/apple/Assets.xcassets/AppIcon.appiconset"), {
        recursive: true,
      });
      cpSync(join(output, "android"), join(root, "mobile/gen/android/app/src/main/res"), { recursive: true });
    }
  } finally {
    rmSync(output, { recursive: true, force: true });
  }
}

function writeBrandAssets() {
  const artwork = readFileSync(join(root, "src/assets/openidea-logo.svg"), "utf8").trim();
  // Blink's tile occupies 412 units of the 512-unit canvas, already aligned to the macOS grid.
  function mark(x: number, size: number) {
    return `<g transform="translate(${x} ${x}) scale(${size / 412}) translate(-50 -50)">${artwork}</g>`;
  }
  function svg(width: number, height: number, viewBox: string, body: string, label = "OpenIDEA") {
    return `<svg xmlns="http://www.w3.org/2000/svg" width="${width}" height="${height}" viewBox="${viewBox}" role="img" aria-label="${label}">\n${body}\n</svg>\n`;
  }
  for (const [suffix, icon] of [
    ["", mark(55, 402)],
    ["-windows", mark(17, 478)],
    // Linux desktops expect no built-in margin: the plate fills about 90% of the canvas, as
    // other apps' icons in hicolor do (the padded default left it at 79%).
    ["-linux", mark(25, 462)],
    ["-macos", artwork],
  ] as const) {
    writeFileSync(join(source, `openidea${suffix}.svg`), svg(1024, 1024, "0 0 512 512", icon));
    const grey = `<defs><filter id="grey"><feColorMatrix type="saturate" values="0"/></filter></defs>\n<g filter="url(#grey)">${icon}</g>`;
    writeFileSync(
      join(source, `openidea-dogfood${suffix}.svg`),
      svg(1024, 1024, "0 0 512 512", grey, "OpenIDEA Dogfood"),
    );
  }
  // Poppy changes only the tile and rim. Keep Blink's original face and braces.
  const dev = artwork
    .replace("#fff480", "#ff9884")
    .replace("#ffdf41", "#ff6150")
    .replace("#ffbb15", "#f63c30")
    .replace("#fffcf1", "#ffffff")
    .replace("#f89706", "#f63c30")
    .replace("#c66d02", "#bd3029");
  writeFileSync(join(source, "openidea-dev.svg"), svg(1024, 1024, "0 0 512 512", dev, "OpenIDEA Lite Dev"));
  copyFileSync(join(source, "openidea.svg"), join(source, "openidea-small.svg"));
  const favicon = svg(64, 64, "0 0 128 128", mark(6, 116));
  writeFileSync(join(source, "openidea-mark.svg"), favicon);
  writeFileSync(join(root, "docs/favicon.svg"), favicon);

  const letters = readFileSync(join(source, "lettering.svg"), "utf8").trim();
  for (const [theme, suffix, fill, secondary] of [
    ["light", "", "#0E0E10", "#5F6470"],
    ["dark", "-dark", "#FFFFFF", "#A3A7B0"],
  ] as const) {
    const wordmark = svg(
      560,
      128,
      "0 0 560 128",
      `${mark(19, 90)}\n<g fill="${fill}" color="${secondary}">${letters}</g>`,
      "OpenIDEA Lite",
    );
    writeFileSync(join(source, `openidea-wordmark${suffix}.svg`), wordmark);
    writeFileSync(join(root, `docs/logo/${theme}.svg`), wordmark);
  }

  const mobileSource = join(mobile, "source");
  const shared = ["", "-small", "-windows", "-dogfood", "-dogfood-windows", "-mark", "-wordmark", "-wordmark-dark"];
  for (const suffix of shared) {
    const name = `openidea${suffix}.svg`;
    copyFileSync(join(source, name), join(mobileSource, name));
  }
  // Phones mask their own corners. Keep the braces inside Android's circular safe zone.
  const defs = artwork.match(/<defs>.*?<\/defs>/s)?.[0];
  if (!defs?.includes('id="face"') || !defs.includes('id="cream"')) throw new Error("Missing Blink layers");
  const background = '<rect width="512" height="512" fill="url(#cream)"/>';
  for (const [name, layer] of [
    ["mobile", background + '<use href="#face" transform="translate(-51.2 -51.2) scale(1.2)"/>'],
    ["android-background", background],
    ["android-foreground", '<use href="#face" transform="translate(38.4 38.4) scale(.85)"/>'],
  ] as const) {
    writeFileSync(join(mobileSource, `openidea-${name}.svg`), svg(512, 512, "0 0 512 512", defs + layer));
  }
}

const pngs = ["icon.png", "32x32.png", "128x128.png", "128x128@2x.png"];
const windows = [
  "icon.ico",
  "StoreLogo.png",
  ...[30, 44, 71, 89, 107, 142, 150, 284, 310].map((size) => `Square${size}x${size}Logo.png`),
];
if (!process.argv.includes("--windows")) {
  writeBrandAssets();
  exportIcons("openidea-linux.svg", pngs);
  exportIcons("openidea-macos.svg", ["icon.icns"]);
  exportIcons("openidea-dev.svg", [
    ["icon.icns", "dev.icns"],
    ["32x32.png", "dev.png"],
  ]);
  exportIcons("mobile-icon.json", [...pngs, "icon.icns", ...windows], mobile);
}
exportIcons("openidea-windows.svg", windows);
