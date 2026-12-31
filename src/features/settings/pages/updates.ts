import { lazyPage } from "./lazyPage";
import type { PageSpec, SectionSpec } from "./spec";

const UpdateVersionRow = lazyPage("general.updates", () => import("./UpdatesBody").then((m) => m.UpdateVersionRow));
const UpdateCheckRow = lazyPage("general.updates", () => import("./UpdatesBody").then((m) => m.UpdateCheckRow));

/** OpenIDEA's own updates; only in builds with an update endpoint. */
const IDE_UPDATES: SectionSpec = {
  options: [
    {
      kind: "custom",
      label: "Current version",
      component: UpdateVersionRow,
    },
    {
      kind: "toggle",
      key: "general.autoCheckUpdates",
      label: "Check for updates automatically",
      hint: "At startup and every 4 hours while OpenIDEA runs. Each new version is announced once per session.",
    },
    {
      kind: "select",
      key: "general.updateChannel",
      label: "Update channel",
      hint: "Nightly builds are less tested and come from GitHub only. Switching back to Stable keeps the nightly until the next stable release. Settings are shared, and an older stable may not read ones a nightly changed.",
      options: [
        { value: "stable", label: "Stable" },
        { value: "nightly", label: "Nightly" },
      ],
    },
    {
      kind: "select",
      key: "general.updateSource",
      label: "Update source",
      hint: "Where updates are downloaded from. If it can't be reached, the other source is tried.",
      options: [
        { value: "auto", label: "Automatic" },
        { value: "github", label: "GitHub" },
        { value: "cnb", label: "CNB (China mirror)" },
      ],
    },
    {
      kind: "custom",
      label: "Last checked",
      keywords: ["Check Now"],
      component: UpdateCheckRow,
    },
    {
      kind: "toggle",
      key: "general.showWhatsNewAfterUpdate",
      label: "Show What's New after an update",
      hint: "Opens a page with the release notes when a new version starts. Help › What's New opens it any time.",
    },
  ],
};

if (import.meta.env.VITE_LITE_UPDATES === "1") {
  IDE_UPDATES.options = IDE_UPDATES.options
    .filter(
      (o) =>
        !("key" in o) ||
        (o.key !== "general.updateSource" &&
          (import.meta.env.VITE_LITE_NIGHTLY !== "1" ||
            (o.key !== "general.updateChannel" && o.key !== "general.showWhatsNewAfterUpdate"))),
    )
    .map((o) => {
      if (!("key" in o)) return o;
      if (o.key === "general.updateChannel")
        return { ...o, hint: "Nightly is opt-in. Switching channels never downgrades the app." };
      if (o.key !== "general.autoCheckUpdates") return o;
      return {
        kind: "select",
        key: "general.updateMode",
        label: "IDE updates",
        hint: "Automatic downloads updates and installs them when you quit. Notify only checks for updates. Manual waits for Check Now.",
        options: [
          { value: "automatic", label: "Automatic" },
          { value: "notify", label: "Notify only" },
          { value: "manual", label: "Manual" },
        ],
      };
    });
}

/** The language servers and debuggers the IDE installed (`toolDownloads`, host settings). */
const LANGUAGE_SERVER_UPDATES: SectionSpec = {
  title: "Language Servers",
  options: [
    {
      kind: "toggle",
      key: "toolDownloads.autoCheckUpdates",
      label: "Check for language server updates",
      hint: "Once a day, for the language servers and debuggers OpenIDEA installed. Each new version is announced once.",
      children: [
        {
          kind: "toggle",
          key: "toolDownloads.autoDownloadUpdates",
          label: "Download updates automatically",
          hint: "OpenIDEA downloads release archives and installs them at the next startup. Update npm packages manually.",
        },
      ],
    },
  ],
};

const IDE_KEYWORDS = ["upgrade", "version", "GitHub", "CNB", "channel", "nightly", "stable"];
const LANGUAGE_SERVER_KEYWORDS = ["language server", "LSP", "debugger", "download"];

/** System Settings › Updates; without OpenIDEA's own updates (`ide` false) only the language servers' section. */
export function updatesPage(ide: boolean, lite = false): PageSpec {
  return {
    id: "general.updates",
    title: "Updates",
    order: 3,
    keywords: ["update", "automatic", ...(ide ? IDE_KEYWORDS : []), ...(lite ? [] : LANGUAGE_SERVER_KEYWORDS)],
    sections: [...(ide ? [IDE_UPDATES] : []), ...(lite ? [] : [LANGUAGE_SERVER_UPDATES])],
  };
}

export const UPDATES_PAGE: PageSpec = updatesPage(true);
