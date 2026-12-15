import type { LiteSettings } from "@/bindings";

// Decide before registration. Even a hidden tool window can subscribe to project opens.
export function enabledInLite(name: string, policy: LiteSettings): boolean {
  switch (name) {
    case "editor-lsp":
      return policy.languageServers || policy.diagnostics;
    case "lsp-messages":
      return policy.languageServers;
    case "tools":
      return policy.languageServers && policy.dependencyDiscovery;
    case "run":
    case "run-anything":
    case "build":
    case "build-tools":
    case "debugger":
    case "coverage":
    case "services":
    case "dotnet":
    case "unity":
    case "aspnet":
    case "logcat":
      return policy.buildDiscovery;
    case "dependencies":
    case "libraries":
    case "django":
    case "python-packages":
    case "graphql":
    case "rails":
    case "pytest":
      return policy.dependencyDiscovery;
    case "whats-new":
      return policy.notifications;
    default:
      return true;
  }
}
