/// <reference types="vitest/config" />
import { build as viteBuild, defineConfig, type Plugin } from "vite";
import react from "@vitejs/plugin-react";
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import process from "node:process";

const host = process.env.TAURI_DEV_HOST;
const webServer = process.env.OPENIDEA_WEB_SERVER;
const logo =
  process.env.OPENIDEA_LITE_DEV === "1" ? "/src-tauri/icons/source/openidea-dev.svg" : "/src/assets/openidea-logo.svg";

const VIRTUAL_MDX_GUEST = "virtual:mdx-guest-bundle";
const RESOLVED_MDX_GUEST = `\0${VIRTUAL_MDX_GUEST}`;

function mdxGuestBundlePlugin(): Plugin {
  let cachedBundlePromise: Promise<string> | null = null;
  const guestDir = path.resolve(import.meta.dirname, "src/features/viewers/markdown");
  const guestEntry = path.join(guestDir, "mdxGuest.tsx");

  const buildGuestIife = () => {
    if (!cachedBundlePromise) {
      cachedBundlePromise = viteBuild({
        configFile: false,
        mode: "production",
        logLevel: "silent",
        oxc: {
          jsx: {
            runtime: "automatic",
            development: false,
          },
        },
        define: {
          "process.env.NODE_ENV": JSON.stringify("production"),
        },
        build: {
          write: false,
          target: "safari15.4",
          minify: "oxc",
          sourcemap: false,
          lib: {
            entry: guestEntry,
            name: "__OpenIdeaMdxGuest",
            formats: ["iife"],
            fileName: () => "mdx-guest.js",
          },
        },
      }).then((output) => {
        const roll = Array.isArray(output) ? output[0] : output;
        if (!roll || !("output" in roll)) {
          throw new Error("Failed to bundle mdxGuest.tsx");
        }
        const chunk = roll.output.find((item) => item.type === "chunk");
        if (!chunk) throw new Error("No JS chunk produced for mdxGuest.tsx");
        return `window.__OPENIDEA_MDX_SANDBOX__ = true;\n${chunk.code}`;
      });
    }
    return cachedBundlePromise;
  };

  return {
    name: "openidea:mdx-guest-bundle",
    resolveId(id) {
      if (id === VIRTUAL_MDX_GUEST) return RESOLVED_MDX_GUEST;
      return null;
    },
    handleHotUpdate(ctx) {
      if (ctx.file.startsWith(`${guestDir}${path.sep}`) || ctx.file === guestEntry) {
        cachedBundlePromise = null;
      }
    },
    async load(id) {
      if (id !== RESOLVED_MDX_GUEST) return null;
      const code = await buildGuestIife();
      return `export default ${JSON.stringify(code)};`;
    },
  };
}

// Include the notices for the PDF worker, fonts, maps and image decoders in desktop builds.
function pdfNotices(): Plugin {
  return {
    name: "openidea:pdf-notices",
    apply: "build",
    generateBundle() {
      const licenses = [
        "LICENSE",
        "cmaps/LICENSE",
        "standard_fonts/LICENSE_FOXIT",
        "standard_fonts/LICENSE_LIBERATION",
        "wasm/LICENSE_JBIG2",
        "wasm/LICENSE_OPENJPEG",
        "wasm/LICENSE_QCMS",
        "wasm/LICENSE_PDFJS_JBIG2",
        "wasm/LICENSE_PDFJS_OPENJPEG",
        "wasm/LICENSE_PDFJS_QCMS",
      ];
      const source = licenses
        .map(
          (name) =>
            `pdfjs-dist/${name}\n\n${readFileSync(path.resolve(import.meta.dirname, "node_modules/pdfjs-dist", name), "utf8")}`,
        )
        .join("\n\n");
      this.emitFile({ type: "asset", fileName: "pdfjs-notices.txt", source });
    },
  };
}

export default defineConfig(() => ({
  // Relative asset URLs keep both desktop bundles and reverse-proxied web deployments subpath-agnostic.
  base: "./",
  // WebKit needs the phone viewport before it paints the splash or measures the safe areas.
  define: {
    "import.meta.env.VITE_APP_LOGO": JSON.stringify(logo),
    "import.meta.env.VITE_VIEWPORT": JSON.stringify(
      process.env.VITE_OPENIDEA_PHONE
        ? "width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no, viewport-fit=cover"
        : "width=device-width, initial-scale=1.0",
    ),
  },
  plugins: [
    react(),
    mdxGuestBundlePlugin(),
    pdfNotices(),
    {
      name: "openidea:sheetjs-notice",
      apply: "build",
      generateBundle() {
        this.emitFile({
          type: "asset",
          fileName: "sheetjs-license.txt",
          source:
            "SheetJS Community Edition 0.20.3, modified by OpenIDEA Lite for reader limits, missing formula results and Numbers compatibility.\n" +
            readFileSync(path.resolve(import.meta.dirname, "node_modules/xlsx/LICENSE"), "utf8"),
        });
      },
    },
  ],
  resolve: {
    alias: [
      { find: "@/assets/openidea-logo.svg", replacement: path.join(import.meta.dirname, logo) },
      { find: "@", replacement: fileURLToPath(new URL("./src", import.meta.url)) },
      // `invoke` with remote-development routing (src/platform/tauriCore.ts).
      {
        find: /^@tauri-apps\/api\/core$/,
        replacement: fileURLToPath(new URL("./src/platform/tauriCore.ts", import.meta.url)),
      },
    ],
  },
  // Tauri: keep Rust errors visible, fixed port, don't watch the backend.
  clearScreen: false,
  server: {
    port: 1420,
    strictPort: true,
    host: host || false,
    hmr: host ? { protocol: "ws", host } : undefined,
    ...(webServer
      ? {
          proxy: {
            "/api": {
              target: webServer,
              ws: true,
            },
          },
        }
      : {}),
    watch: {
      ignored: [
        "**/src-tauri/**",
        "**/crates/**",
        "**/target/**",
        // The packages' sources and builds (not `src/features/plugins`).
        `${fileURLToPath(new URL("./plugins", import.meta.url))}/**`,
      ],
    },
  },
  // The app's own entry only: plugins' web pages (`plugins/**/web-src`) are
  // separate projects with their own dependencies, never part of this bundle.
  optimizeDeps: {
    entries: ["index.html"],
    // PDF.js and SheetJS ship prebuilt. Discovering the workers on first open
    // would otherwise invalidate Vite's dependency cache and reload the workbench.
    exclude: ["pdfjs-dist", "xlsx"],
    include: [
      "@tiptap/react",
      "@tiptap/starter-kit",
      "@tiptap/extension-list",
      "@tiptap/extension-table",
      "katex",
      "mermaid",
    ],
  },
  build: {
    target: "safari15.4",
    // No source maps in the shipped bundle: Tauri embeds every file in `dist/`,
    // and the maps added ~17 MB (brotli-compressed) to the app for no runtime benefit.
    sourcemap: false,
  },
  test: {
    pool: "threads",
    environment: "jsdom",
    globals: false,
    setupFiles: ["./src/test/setup.ts"],
    include: ["src/**/*.test.{ts,tsx}", "perf/**/*.test.ts", "evals/**/*.test.ts", "scripts/**/*.test.ts"],
  },
}));
