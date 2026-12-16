import type { Editor } from "@tiptap/react";
import type { Page } from "@playwright/test";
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

async function openLitePreview(page: Page, md: string) {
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
  await expect(rich).toBeVisible();
  return rich;
}

async function readSource(page: Page) {
  return page.evaluate(async () => {
    const api = "/src/editor/api.ts";
    const { editorsFor } = await import(api);
    return editorsFor("/dev/acme-api/notes.md")[0].view.state.doc.toString();
  });
}

test("Lite Live Preview reveals selected lines and transfers Markdown without changing the source", async ({
  workbench: page,
}) => {
  const lines = "**one** and *two*\n__three__  \n~~four~~";
  const md = `# Notes\n\n${lines}\n`;
  const rich = await openLitePreview(page, md);
  const markers = rich.locator("[data-md-token]:visible");
  await rich.locator("strong").first().click();
  await expect(markers).toHaveText(["**", "**", "*", "*"]);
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
  await expect(markers).toHaveText(["**", "**", "*", "*", "__", "__", "~~", "~~"]);
  expect(transfer).toEqual([lines, lines]);
  await page.getByRole("button", { name: "Editor Only", exact: true }).click();
  expect(await readSource(page)).toBe(md);
});

test("Lite keeps the visual caret column while Markdown appears and disappears", async ({ workbench: page }) => {
  const plain = "alpha beta gamma delta";
  const md = [plain, "**alpha** beta gamma delta", plain, "*alpha* beta gamma delta", plain].join("\n");
  const rich = await openLitePreview(page, md);
  await expect(rich.locator("strong")).toHaveText("alpha");
  await rich.evaluate((node) => {
    const { editor } = node as HTMLElement & { editor: Editor };
    editor.view.focus();
    editor.commands.setTextSelection(14);
  });
  const position = () =>
    rich.evaluate((node) => {
      const { view } = (node as HTMLElement & { editor: Editor }).editor;
      const { left, top } = view.coordsAtPos(view.state.selection.head);
      return { left, top };
    });
  const origin = await position();
  for (const key of ["ArrowDown", "ArrowUp"]) {
    for (let i = 0; i < 4; i++) {
      const before = await position();
      await page.keyboard.press(key);
      await expect.poll(async () => Math.sign((await position()).top - before.top)).toBe(key === "ArrowDown" ? 1 : -1);
      expect(Math.abs((await position()).left - origin.left)).toBeLessThanOrEqual(5);
    }
  }
  expect(await readSource(page)).toBe(md);
});

test("Lite arrows enter the first delimiter, and typing on either side preserves source and undo", async ({
  workbench: page,
}) => {
  const md = "Intro\n**Bold** after\n\n## Notes\n";
  const rich = await openLitePreview(page, md);
  await expect(rich.locator("strong")).toHaveText("Bold");
  await rich.evaluate((node) => {
    const { editor } = node as HTMLElement & { editor: Editor };
    editor.view.focus();
    editor.commands.setTextSelection(6);
  });
  const press = (key: string) => page.keyboard.press(key);
  const expectSource = (expected: string) => expect.poll(() => readSource(page)).toBe(expected);
  await press("ArrowRight");
  await press("x");
  await expectSource(md.replace("**Bold", "x**Bold"));
  await press("ControlOrMeta+z");
  await expectSource(md);
  await press("ArrowRight");
  await press("ArrowRight");
  await press("y");
  await expectSource(md.replace("Bold", "yBold"));
  await press("ControlOrMeta+z");
  await expectSource(md);
  await press("Backspace");
  await expectSource(md.replace("**Bold", "*Bold"));
  await press("ControlOrMeta+z");
  await expectSource(md);
  await rich.locator("h2").click();
  await press(process.platform === "darwin" ? "Meta+ArrowLeft" : "Home");
  await press("#");
  await expectSource(md.replace("## Notes", "### Notes"));
  await expect(rich.locator("h3")).toBeVisible();
  await press("ControlOrMeta+z");
  await expectSource(md);
});

test("Lite enters a wrapped link from the nearest row and can arrow back out", async ({ workbench: page }) => {
  const line = "alpha beta gamma delta";
  const md = `${line}\n\n[alpha](https://example.org/${"abcdef".repeat(65)}) beta\n\n${line}\n`;
  const rich = await openLitePreview(page, md);
  await expect(rich.locator("a")).toHaveText("alpha");
  await rich.evaluate((node) => {
    const { editor } = node as HTMLElement & { editor: Editor };
    editor.view.focus();
    editor.commands.setTextSelection(14);
  });
  const current = () =>
    rich.evaluate((node) => {
      const { view } = (node as HTMLElement & { editor: Editor }).editor;
      const { selection } = view.state;
      const block = selection.$head.index(0);
      const row = view.coordsAtPos(selection.head).top - view.coordsAtPos(selection.$head.start()).top;
      return { block, row, head: selection.head };
    });
  const step = async (key: string) => {
    const before = await current();
    await page.keyboard.press(key);
    await expect.poll(async () => (await current()).head).not.toBe(before.head);
    return current();
  };
  let pos = await step("ArrowDown");
  expect(pos.block).toBe(1);
  expect(Math.abs(pos.row)).toBeLessThan(5);
  let count = 1;
  while (pos.block === 1 && count < 15) {
    pos = await step("ArrowDown");
    count++;
  }
  expect(count).toBeGreaterThan(2);
  expect(pos.block).toBe(2);
  for (let i = 0; i < count; i++) pos = await step("ArrowUp");
  expect(pos).toMatchObject({ block: 0, head: 14 });
  expect(await readSource(page)).toBe(md);
});
