import type { LiteSettings } from "@/bindings";

// Decide before registration. Even a hidden tool window can subscribe to project opens.
export function enabledInLite(name: string, policy?: LiteSettings | null): boolean {
  switch (name) {
    case "editor-lsp":
    case "code-insight":
    case "analysis":
    case "cucumber":
    case "thymeleaf":
    case "jni":
    case "lsp-messages":
    case "tools":
    case "tools.settings":
      return false;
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
    case "android-preview":
      return policy?.buildDiscovery === true;
    case "dependencies":
    case "libraries":
    case "django":
    case "python-packages":
    case "graphql":
    case "rails":
    case "pytest":
      return policy?.dependencyDiscovery === true;
    case "whats-new":
      return policy?.notifications === true;
    default:
      return true;
  }
}
