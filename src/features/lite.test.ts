import { expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useProject } from "@/platform/project";
import { hiddenMenuEntries, useWorkflowSettings, workflowSettings } from "@/platform/workflowSettings";
import { parseCommand, searchTabs, sectionsFor } from "./search/everywhere/model";
import { enabledInLite } from "./lite";

const quiet = {
  backgroundIndexing: false,
  languageServers: false,
  diagnostics: false,
  buildDiscovery: false,
  dependencyDiscovery: false,
  notifications: false,
};

it("keeps navigation, editing, review and terminal available before any search", () => {
  for (const name of ["project-trust", "project-tree", "search", "editor", "vim", "vcs", "terminal"]) {
    expect(enabledInLite(name, quiet)).toBe(true);
  }
  for (const name of ["editor-lsp", "build-tools", "build", "run", "libraries", "dependencies", "tools", "django"]) {
    expect(enabledInLite(name, quiet)).toBe(false);
  }
});

it("ignores legacy opt-ins and keeps semantic services off even if settings fail to load", () => {
  const servers = {
    ...quiet,
    languageServers: true,
    diagnostics: true,
    backgroundIndexing: true,
    dependencyDiscovery: true,
  };
  for (const name of [
    "editor-lsp",
    "code-insight",
    "analysis",
    "cucumber",
    "thymeleaf",
    "jni",
    "lsp-messages",
    "tools",
    "tools.settings",
  ]) {
    expect(enabledInLite(name)).toBe(false);
    expect(enabledInLite(name, servers)).toBe(false);
  }
  expect(enabledInLite("search", servers)).toBe(true);
  expect(enabledInLite("build", { ...quiet, buildDiscovery: true })).toBe(true);
  expect(enabledInLite("android-preview", servers)).toBe(false);
  expect(enabledInLite("android-preview", { ...quiet, buildDiscovery: true })).toBe(true);
  expect(enabledInLite("libraries", { ...quiet, buildDiscovery: true })).toBe(false);
});

it("keeps native windows quiet before settings arrive", async () => {
  vi.stubGlobal("__TAURI_INTERNALS__", {});
  vi.resetModules();
  try {
    const { isLiteDesktop } = await import("@/platform/lite");
    expect(isLiteDesktop()).toBe(true);
    const { activateDiffLsp } = await import("@/editor/lsp");
    const { editorContributions } = await import("@/editor/api");
    const dispose = activateDiffLsp();
    expect(editorContributions().some((c) => c.id === "lsp")).toBe(false);
    dispose();
    const { mergeResultDiagnostics } = await import("./vcs/MergeEditor");
    expect(mergeResultDiagnostics("test.java", true)).toEqual([]);
    const { rememberedOptions } = await import("./project-tree/FileRefactorDialogs");
    expect(rememberedOptions("rename")).toMatchObject({ references: false, textOccurrences: false });
  } finally {
    vi.unstubAllGlobals();
    vi.resetModules();
  }
});

it("keeps text and filename queries without symbol tabs, commands or menu entries", () => {
  const { settings } = useProject.getState();
  try {
    useProject.setState({ settings: { lite: quiet } as NonNullable<typeof settings> });
    expect(parseCommand("/classes A")).toBeNull();
    expect(parseCommand("/sym")).toBeNull();
    expect(parseCommand("/files A")).toMatchObject({ kind: "run", tab: "files" });
    expect(hiddenMenuEntries()).toEqual(
      expect.arrayContaining(["navigate.gotoSymbol", "view.showBytecode", "analyzeCode"]),
    );
    expect(hiddenMenuEntries()).not.toContain("navigate.gotoFile");
    const tabs = searchTabs().map((tab) => tab.id);
    for (const tab of ["classes", "symbols"] as const) {
      expect(tabs).not.toContain(tab);
      expect(sectionsFor(tab, false)).toEqual([]);
      expect(sectionsFor("all", false)).not.toContain(tab);
    }
    for (const tab of ["files", "text", "actions"] as const) {
      expect(tabs).toContain(tab);
      expect(sectionsFor("all", false)).toContain(tab);
      expect(sectionsFor(tab, false)).toEqual([tab]);
    }
  } finally {
    useProject.setState({ settings });
  }
});

it("keeps ordinary commit checks without running saved analysis", () => {
  const { settings } = useProject.getState();
  const commit = {
    analyzeCode: true,
    optimizeImports: true,
    cleanup: true,
    reformat: true,
    fixOnCommit: true,
    checkTodo: true,
  };
  try {
    useProject.setState({ settings: { lite: quiet, vcs: { commit } } as unknown as NonNullable<typeof settings> });
    const hook = renderHook(() => useWorkflowSettings((s) => s.vcs.commit));
    expect(hook.result.current.analyzeCode).toBe(false);
    hook.unmount();
    expect(workflowSettings().vcs.commit).toMatchObject({
      analyzeCode: false,
      optimizeImports: false,
      cleanup: false,
      reformat: false,
      fixOnCommit: false,
      checkTodo: true,
    });
  } finally {
    useProject.setState({ settings });
  }
});
