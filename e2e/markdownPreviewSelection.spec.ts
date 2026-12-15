import { expect, test } from "./fixtures";

test("built-in Select All skips inactive Markdown previews", async ({ workbench: page }) => {
  const preview = page.getByRole("document", { name: "Markdown preview" });
  for (const [name, label] of [
    ["first.md", "First preview"],
    ["second.md", "Second preview"],
  ] as const) {
    await page.evaluate(
      async ({ name, label }) => {
        const backendPath = "/src/editor/core/backend.ts";
        const servicePath = "/src/workbench/contributions.ts";
        const { docBackend } = await import(backendPath);
        const { editorService } = await import(servicePath);
        const path = `/dev/acme-api/${name}`;
        docBackend().files.set(path, `# ${label}\n\n${label} tail.`);
        await editorService().openFile(path);
      },
      { name, label },
    );
    await page.getByRole("button", { name: "Preview Only", exact: true }).click();
    await expect(preview.getByRole("heading", { name: label, exact: true })).toBeVisible();
  }

  const selectAll = async (label: string) => {
    await preview.getByRole("heading", { name: label, exact: true }).click();
    await expect(preview).toBeFocused();
    const selected = await page.evaluate(async () => {
      document.execCommand("selectAll");
      // Let the preview's selectionchange handler settle the native range.
      await new Promise<void>((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => resolve())));
      return document.getSelection()?.toString().replace(/\s+/g, " ").trim();
    });
    expect(selected).toBe(`${label} ${label} tail.`);
  };
  await selectAll("Second preview");
  await page.getByRole("tab", { name: /first\.md/ }).click();
  await selectAll("First preview");
});

test("Live Preview reveals selected lines, keeps formatting and edits the original Markdown", async ({
  workbench: page,
}) => {
  const source = [
    "# Heading",
    "A **bold** and *italic* note",
    "See [top](#heading) and `**literal**`",
    "",
    "> A quote",
    "",
    "- Item",
    "",
    "```md",
    "**literal**",
    "```",
  ].join("\n");
  await page.evaluate(async (text) => {
    const backendPath = "/src/editor/core/backend.ts";
    const servicePath = "/src/workbench/contributions.ts";
    const { docBackend } = await import(backendPath);
    const { editorService } = await import(servicePath);
    const path = "/dev/acme-api/notes.md";
    docBackend().files.set(path, text);
    await editorService().openFile(path);
  }, source);

  const live = page.getByRole("button", { name: "Live Preview", exact: true });
  await live.click();
  await expect(live).toHaveAttribute("aria-pressed", "true");
  await expect(page.getByRole("document", { name: "Markdown preview" })).toHaveCount(0);
  const editor = page.locator(".cm-content").filter({ hasText: "Heading" }).first();
  const lines = editor.locator(".cm-line");
  await expect(lines.nth(1)).toHaveText("A bold and italic note");
  await expect(lines.nth(2)).toHaveText("See top and **literal**");
  await expect(lines.nth(4)).toHaveText("A quote");
  await expect(lines.nth(6)).toHaveText("• Item");
  await expect(lines.nth(8)).toHaveText("");
  await expect(lines.nth(9)).toHaveText("**literal**");

  await lines.nth(1).locator(".md-bold").click();
  await expect(lines.nth(0)).toHaveText("Heading");
  await expect(lines.nth(1)).toHaveText("A **bold** and *italic* note");
  await expect(lines.nth(1).locator(".md-bold")).toHaveText("**bold**");
  await page.keyboard.press("Shift+ArrowDown");
  await expect(lines.nth(1)).toHaveText("A **bold** and *italic* note");
  await expect(lines.nth(2)).toHaveText("See [top](#heading) and `**literal**`");
  await page.keyboard.press("ArrowLeft");
  await page.keyboard.press("Meta+ArrowRight");
  await page.keyboard.type("!");
  await expect(lines.nth(1)).toHaveText("A **bold** and *italic* note!");
  await page.keyboard.press("Meta+z");
  await expect(lines.nth(1)).toHaveText("A **bold** and *italic* note");
  await lines
    .nth(2)
    .locator(".md-link")
    .click({ modifiers: ["Meta"] });
  await expect(lines.nth(0)).toHaveText("# Heading");
  await expect(lines.nth(1)).toHaveText("A bold and italic note");
  expect(await page.evaluate(() => localStorage.getItem("openidea.markdown.defaultMode"))).toBe("live");
  await page.getByRole("button", { name: "Editor Only", exact: true }).click();
  await expect(lines).toHaveText(source.split("\n"));
});
