import { expect, it } from "vitest";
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

it("opts into each registration independently", () => {
  const servers = { ...quiet, languageServers: true };
  expect(enabledInLite("editor-lsp", servers)).toBe(true);
  expect(enabledInLite("tools", servers)).toBe(false);
  expect(enabledInLite("tools", { ...servers, dependencyDiscovery: true })).toBe(true);
  expect(enabledInLite("build", { ...quiet, buildDiscovery: true })).toBe(true);
  expect(enabledInLite("android-preview", servers)).toBe(false);
  expect(enabledInLite("android-preview", { ...quiet, buildDiscovery: true })).toBe(true);
  expect(enabledInLite("libraries", { ...quiet, buildDiscovery: true })).toBe(false);
});
