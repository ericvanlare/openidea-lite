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

test("Lite Live Preview reveals selected lines and transfers Markdown without changing the source", async ({
  workbench: page,
}) => {
  const lines = "**one** and *two*\n__three__  \n~~four~~";
  const md = `# Notes\n\n${lines}\n`;
  await page.evaluate(async (source) => {
    const backend = "/src/editor/core/backend.ts";
    const service = "/src/workbench/contributions.ts";
    const project = "/src/platform/project.ts";
    const { docBackend } = await import(backend);
    const { editorService } = await import(service);
    const { useProject } = await import(project);
    useProject.setState({ settings: { ...useProject.getState().settings, lite: {} } });
    const path = "/dev/acme-api/notes.md";
    docBackend().files.set(path, source);
    await editorService().openFile(path);
  }, md);
  await page.getByRole("button", { name: "Live Preview", exact: true }).click();
  const rich = page.getByRole("textbox", { name: "Rich Markdown editor" });
  const markers = rich.locator("[data-md-open]");
  await rich.locator("strong").first().click();
  await expect(markers).toHaveText(["one", "two"]);
  expect(await markers.first().evaluate((node) => getComputedStyle(node, "::before").content)).toBe('"**"');
  await expect(page.getByRole("toolbar", { name: "Markdown formatting" })).toHaveCount(0);

  // Select backwards across a hard and a soft break and exercise the actual DOM clipboard handler.
  const transfer = await rich.evaluate((node) => {
    const first = node.querySelector("strong")!;
    const last = node.querySelector("s")!;
    document.getSelection()!.setBaseAndExtent(last, last.childNodes.length, first, 0);
    document.dispatchEvent(new Event("selectionchange"));
    const clipboardData = new DataTransfer();
    node.dispatchEvent(new ClipboardEvent("copy", { clipboardData, bubbles: true, cancelable: true }));
    return [clipboardData.getData("text/plain"), clipboardData.getData("text/markdown")];
  });
  await expect(markers).toHaveText(["one", "two", "three", "four"]);
  expect(transfer).toEqual([lines, lines]);
  await page.getByRole("button", { name: "Editor Only", exact: true }).click();
  const source = await page.evaluate(async () => {
    const api = "/src/editor/api.ts";
    const { editorsFor } = await import(api);
    return editorsFor("/dev/acme-api/notes.md")[0].view.state.doc.toString();
  });
  expect(source).toBe(md);
});
