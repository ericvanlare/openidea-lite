import { productName } from "../../src-tauri/tauri.conf.json";

export { productName };

/** Only for built-in display templates, before inserting project names and other values. */
function productLabel(template: string): string {
  return template.replace(/OpenIDEA(?! Lite)/g, productName);
}

// Keep upstream translation keys, attribution and extension-provided messages intact.
export function brandCatalog(catalog: Record<string, string>): Record<string, string> {
  const labels = { ...catalog };
  for (const [key, value] of Object.entries(catalog)) {
    if (key !== "app.about.copyright" && /^(app|menu|tray)\./.test(key) && value.includes("OpenIDEA")) {
      labels[key] = productLabel(value);
    }
  }
  return labels;
}

// The English catalog is lazy. Only override these built-in source strings so
// paths, project names and references to upstream packages keep their spelling.
export function brandTexts(texts: Record<string, string>): Record<string, string> {
  const labels = { ...texts };
  for (const source of [
    "Welcome to OpenIDEA",
    "OpenIDEA could not start",
    "At startup and every 4 hours while OpenIDEA runs. Each new version is announced once per session.",
    "Once a day, for the language servers and debuggers OpenIDEA installed. Each new version is announced once.",
    "OpenIDEA downloads release archives and installs them at the next startup. Update npm packages manually.",
    "{updates}. They are installed the next time OpenIDEA starts.",
  ]) {
    labels[source] = productLabel(texts[source] ?? source);
  }
  return labels;
}
