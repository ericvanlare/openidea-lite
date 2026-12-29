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

test("Lite Live Preview opens at the top when the file loads late", async ({ workbench: page }) => {
  const md = "# Project guide\n\nAn introduction to the project.\n\n" + "## Usage\n\nRun the example.\n\n".repeat(30);
  const release = await page.evaluateHandle(async (source) => {
    const backendPath = "/src/editor/core/backend.ts";
    const servicePath = "/src/workbench/contributions.ts";
    const projectPath = "/src/platform/project.ts";
    const { docBackend } = await import(backendPath);
    const { editorService } = await import(servicePath);
    const { useProject } = await import(projectPath);
    const settings = useProject.getState().settings;
    useProject.setState({
      settings: { ...settings, lite: {}, languages: { ...settings?.languages, markdown: { defaultViewMode: "live" } } },
    });
    const path = "/dev/acme-api/notes.md";
    const backend = docBackend();
    backend.files.set(path, source);
    const open = backend.open.bind(backend);
    const gate = Promise.withResolvers<void>();
    backend.open = async (file: string) => {
      if (file === path) await gate.promise;
      return open(file);
    };
    const opened = editorService().openFile(path);
    return () => {
      gate.resolve();
      return opened;
    };
  }, md);

  const pane = page.locator("[data-markdown-rich-editor]");
  await expect(pane).toBeVisible();
  // If an empty editor mounted, exercise ProseMirror’s fallback for WebViews without overflow-anchor.
  await pane.evaluate((root) => {
    const prose = root.querySelector<HTMLElement>(".ProseMirror");
    if (prose) Object.defineProperty(prose.style, "overflowAnchor", { get: () => undefined });
  });
  await release.evaluate((finish) => finish());
  const title = pane.locator("h1");
  await expect(title).toHaveAccessibleName("Project guide");
  const scroll = pane.locator('[class*="scroll"]').first();
  expect(await scroll.evaluate((el) => el.scrollTop)).toBe(0);
  await expect(title).toBeInViewport({ ratio: 1 });
  expect(await readSource(page)).toBe(md);

  const last = pane.locator("p").last();
  await last.click();
  await page.keyboard.type("edited");
  await expect.poll(() => readSource(page)).toContain("edited");
  expect(await scroll.evaluate((el) => el.scrollTop)).toBeGreaterThan(0);
});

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

test("Lite Option arrows follow source words and logical lines across hidden syntax", async ({ workbench: page }) => {
  const md = "**café** don't snake_case\n[go](https://example.org)\n\n## **End**\n\n- [ ] Pack lunch\n";
  const rich = await openLitePreview(page, md);
  await rich.locator("strong").first().click();
  const caret = () =>
    rich.evaluate((node) => {
      const { selection } = (node as HTMLElement & { editor: Editor }).editor.state;
      return [selection.$anchor.parentOffset, selection.$head.parentOffset];
    });
  const move = async (key: string, head: number, anchor = head) => {
    await page.keyboard.press("Alt+" + key);
    await expect.poll(caret).toEqual([anchor, head]);
  };
  await move("ArrowUp", 0);
  await move("ArrowRight", 6);
  await move("ArrowRight", 14);
  await move("Shift+ArrowLeft", 9, 14);
  await move("Shift+ArrowRight", 14);
  await move("ArrowRight", 25);
  await move("ArrowRight", 29);
  await move("ArrowRight", 36);
  // Chromium can split the hostname at the dot. WebKit on macOS treats it as one word.
  if (
    await page.evaluate(
      () => Array.from(new Intl.Segmenter(undefined, { granularity: "word" }).segment("example.org")).length > 1,
    )
  )
    await move("ArrowRight", 46);
  await move("ArrowRight", 50);
  await move("ArrowRight", 8);
  await move("ArrowUp", 0);
  await move("ArrowDown", 10);
  await move("ArrowRight", 10);
  await move("ArrowLeft", 6);
  await move("ArrowLeft", 5);
  await move("ArrowUp", 0);
  await move("ArrowUp", 26);
  await move("Shift+ArrowUp", 0, 26);
  await move("ArrowDown", 25);
  await page.keyboard.press("Alt+Backspace");
  await expect.poll(() => readSource(page)).toBe(md.replace("snake_case", ""));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
});

test("Lite checklist markers are reachable from another line and editable with keys and clicks", async ({
  workbench: page,
}) => {
  const md = "Intro\n\n- [ ] **Pack** bags\n- [x] Drink water\n";
  const rich = await openLitePreview(page, md);
  const checks = rich.getByRole("checkbox");
  const lead = rich.locator('[data-md-token="task"]:visible');
  const press = (key: string) => page.keyboard.press(key);
  const source = (text: string) => expect.poll(() => readSource(page)).toBe(text);
  const checked = md.replace("[ ]", "[x]");
  await rich.locator("p").first().click();
  await press("Alt+ArrowUp");
  await press("Alt+ArrowDown");
  await press("ArrowRight");
  await expect(lead).toHaveText("- [ ] ");
  for (let i = 0; i < 3; i++) await press("ArrowRight");
  await press("x");
  await source(checked);
  await expect(checks.first()).toBeChecked();
  await press("ControlOrMeta+z");
  await source(md);
  await press("ControlOrMeta+Shift+z");
  await source(checked);
  await press("Backspace");
  await source(md);
  await press("Shift+ArrowRight");
  await page.keyboard.type("X");
  await source(md.replace("[ ]", "[X]"));
  await press("ArrowLeft");
  await press("Delete");
  await source(md);
  await press("ArrowRight");
  await press("x");
  await source(checked);
  await press("Space");
  await source(md);
  await checks.last().click();
  await source(md.replace("[x]", "[ ]"));
  await press("ControlOrMeta+z");
  await source(md);
  await press("Alt+ArrowDown");
  await press("ArrowRight");
  await press("Tab");
  await source(md.replace("- [x]", "  - [x]"));
  await press("Shift+Tab");
  await source(md);
  await press("Backspace");
  await source(md.replace("- [x] ", "\n"));
  await press("ControlOrMeta+z");
  await source(md);
  await press("ArrowLeft");
  await press("Delete");
  await source(md.replace("\n- [x] ", ""));
  await press("ControlOrMeta+z");
  await source(md);
  await page.getByRole("button", { name: "Editor Only", exact: true }).click();
  expect(await readSource(page)).toBe(md);
});

test("Lite Up and Down preserve a column inside the checkbox gutter", async ({ workbench: page }) => {
  const md = "Before\n\n- [ ] **Pack**\n- [x] Go\n\nAfter\n";
  const rich = await openLitePreview(page, md);
  await rich.evaluate((node) => {
    const { editor } = node as HTMLElement & { editor: Editor };
    editor.view.focus();
    editor.commands.setTextSelection(1);
  });
  for (const [key, rows] of [
    ["ArrowDown", ["- [ ] **Pack**", "- [x] Go", "After"]],
    ["ArrowUp", ["- [x] Go", "- [ ] **Pack**", "Before"]],
  ] as const) {
    for (const row of rows) {
      await page.keyboard.press(key);
      await expect
        .poll(() =>
          rich.evaluate((node) => {
            const { $head } = (node as HTMLElement & { editor: Editor }).editor.state.selection;
            return [$head.parent.textContent, $head.parentOffset];
          }),
        )
        .toEqual([row, 0]);
    }
  }
  expect(await readSource(page)).toBe(md);
});

test("Lite creates a task from typed Markdown, continues it unchecked and exits on an empty item", async ({
  workbench: page,
}) => {
  const rich = await openLitePreview(page, "Start\n");
  await rich.locator("p").click();
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.press("Enter");
  await page.keyboard.type("- [x] Done");
  await expect(rich.getByRole("checkbox")).toBeChecked();
  await page.keyboard.press("Enter");
  await page.keyboard.type("Next");
  await expect(rich.getByRole("checkbox").last()).not.toBeChecked();
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("End");
  await expect.poll(() => readSource(page)).toBe("Start\n\n- [x] Done\n- [ ] Next\n\nEnd\n");
});

test("Lite keeps a reopened empty checklist item clickable after trailing spaces are trimmed", async ({
  workbench: page,
}) => {
  const rich = await openLitePreview(page, "- [ ]\n- [x] Done\n");
  await rich.locator("li p").first().click();
  await expect(rich.locator('[data-md-token="task"]:visible')).toHaveText("- [ ]");
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.type("New");
  await expect.poll(() => readSource(page)).toBe("- [ ] New\n- [x] Done\n");
});

test("Lite edits actual list markers, continues their spelling, and keeps nested lists", async ({
  workbench: page,
}) => {
  const md = "Before\n\n+ **First**\n+ second\n  - child\n\n7) Seven\n8) Eight\n";
  const rich = await openLitePreview(page, md);
  const press = (key: string) => page.keyboard.press(key);
  const source = (text: string) => expect.poll(() => readSource(page)).toBe(text);
  await rich.locator("p").first().click();
  await press("Alt+ArrowUp");
  await press("Alt+ArrowDown");
  await press("ArrowRight");
  await expect(rich.locator('[data-md-token="list"]:visible')).toHaveText("+ ");
  await press("Shift+ArrowRight");
  await press("*");
  await source(md.replace("+ **", "* **"));
  await press("ControlOrMeta+z");
  await source(md);
  await rich.locator("ol li p").last().click();
  await press("Alt+ArrowUp");
  await press("Shift+ArrowRight");
  await press("9");
  const renamed = md.replace("8)", "9)");
  await source(renamed);
  await press("Alt+ArrowDown");
  await press("Enter");
  await page.keyboard.type("Ten");
  await source(renamed + "10) Ten\n");
  await press("Tab");
  await source(renamed + "   10) Ten\n");
  await press("Shift+Tab");
  await source(renamed + "10) Ten\n");
  await press("Enter");
  await press("Enter");
  await page.keyboard.type("After");
  await source(renamed + "10) Ten\n\nAfter\n");
});

test("Lite enters a folded underline from below, changes its level and leaves the quote beside it intact", async ({
  workbench: page,
}) => {
  const md = "> Note\n\nSection\n-------\n\nAfter\n";
  const rich = await openLitePreview(page, md);
  const press = (key: string) => page.keyboard.press(key);
  const offset = () =>
    rich.evaluate((node) => (node as HTMLElement & { editor: Editor }).editor.state.selection.$head.parentOffset);
  await rich.locator("p").last().click();
  await expect(rich.locator('span[data-md-token="setext"]')).toBeHidden();
  await press("Alt+ArrowUp");
  await press("ArrowUp");
  await expect.poll(offset).toBe(8);
  await expect(rich.locator('span[data-md-token="setext"]')).toBeVisible();
  await press("ArrowUp");
  await expect.poll(offset).toBe(0);
  await press("ArrowDown");
  await expect.poll(offset).toBe(8);
  await press("Alt+Shift+ArrowDown");
  await page.keyboard.type("===");
  await expect.poll(() => readSource(page)).toBe(md.replace("-------", "==="));
  await expect(rich.locator("h1")).toBeVisible();
  await expect(rich.locator("blockquote")).toBeVisible();
  await press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
  await expect(rich.locator("h2")).toBeVisible();
});

test("Lite edits blockquote prefixes, continues a quoted line and exits on an empty one", async ({
  workbench: page,
}) => {
  const md = "Before\n\n> **First**\n> second\n";
  const rich = await openLitePreview(page, md);
  const press = (key: string) => page.keyboard.press(key);
  await rich.locator("p").first().click();
  await press("Alt+ArrowUp");
  await press("ArrowDown");
  await expect(rich.locator('[data-md-token="quote"]:visible')).toHaveText("> ");
  await press("Delete");
  await expect.poll(() => readSource(page)).toBe(md.replace(">", ""));
  await press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
  await press("ArrowDown");
  await press("Alt+ArrowDown");
  await press("Enter");
  await page.keyboard.type("third");
  await press("Enter");
  await press("Enter");
  await page.keyboard.type("After");
  await expect.poll(() => readSource(page)).toBe(md + "> third\n\nAfter\n");
});

test("Lite enters the second quoted item from the left and splits it without adding a blank line", async ({
  workbench: page,
}) => {
  const md = "Before\n\n> - One\n> - Two\n\nAfter\n";
  const rich = await openLitePreview(page, md);
  const field = rich.locator("textarea");
  const press = (key: string) => page.keyboard.press(key);
  const changed = md.replace("> - Two", "- Two");
  await rich.locator("li p").last().click();
  await press("Alt+ArrowUp");
  await press("ArrowLeft");
  await expect(field).toBeFocused();
  await expect(field).toHaveValue("> - One\n> - Two");
  await press("Delete");
  await expect.poll(() => readSource(page)).toBe(md.replace("> - Two", " - Two"));
  await press("Delete");
  await press("ArrowDown");
  await expect(field).toHaveCount(0);
  await expect(rich.locator("blockquote li")).toHaveCount(1);
  await expect.poll(() => readSource(page)).toBe(changed);
  await press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
  await press("ControlOrMeta+Shift+z");
  await expect.poll(() => readSource(page)).toBe(changed);
});

test("Lite edits a quoted table from the border or first cell and keeps the rendered controls", async ({
  workbench: page,
}) => {
  const quote = "> - [ ] Task\n>\n> | Item | Qty |\n> | :--- | ---: |\n> | Apples | 3 |";
  const md = quote + "\n\nAfter\n";
  const rich = await openLitePreview(page, md);
  const field = rich.locator("textarea");
  const press = (key: string) => page.keyboard.press(key);
  const cell = rich.locator("td").first();
  await cell.click();
  await press("ControlOrMeta+ArrowLeft");
  await press("ArrowLeft");
  await expect(field).toHaveValue(quote);
  await press("Delete");
  await expect.poll(() => readSource(page)).toBe(md.replace("> | Apples", " | Apples"));
  await press("Escape");
  await expect.poll(() => readSource(page)).toBe(md);
  await rich
    .locator("blockquote")
    .last()
    .click({ position: { x: 1, y: 10 } });
  await expect(field).toBeFocused();
  const padded = quote.replace("Item", "Item  ");
  await field.fill(padded);
  await rich.locator("p").last().click();
  await expect(cell).toHaveText("Apples");
  await expect.poll(() => readSource(page)).toBe(md.replace(quote, padded));
  await press("!");
  await expect.poll(() => readSource(page)).toBe(md.replace(quote, padded).replace("After", "After!"));
  await press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md.replace(quote, padded));
  await press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
  await rich.getByRole("checkbox").click();
  await expect.poll(() => readSource(page)).toBe(md.replace("[ ]", "[x]"));
});

test("Lite traverses both fence lines, edits the info string and keeps the literal code on undo", async ({
  workbench: page,
}) => {
  const md = "Before\n\n~~~~ts meta\nconst a = `code`\n~~~~\n\nAfter\n";
  const rich = await openLitePreview(page, md);
  const press = (key: string) => page.keyboard.press(key);
  const source = (text: string) => expect.poll(() => readSource(page)).toBe(text);
  const markers = rich.locator('[data-md-token="fence"]:visible');
  await expect(markers).toHaveCount(0);
  await rich.locator("p").first().click();
  await press("Alt+ArrowUp");
  await press("ArrowDown");
  await expect(markers).toHaveCount(2);
  for (let i = 0; i < 4; i++) await press("ArrowRight");
  await press("Alt+Shift+ArrowRight");
  await page.keyboard.type("js");
  const changed = md.replace("ts meta", "js meta");
  await source(changed);
  await expect(rich.locator('[data-md-code-lang="js"]')).toBeVisible();
  await press("Alt+ArrowDown");
  await press("Alt+ArrowDown");
  await press("Alt+ArrowDown");
  await press("~");
  await source(changed.replace("\n~~~~\n", "\n~~~~~\n"));
  await press("ControlOrMeta+z");
  await source(changed);
  await press("ArrowRight");
  await expect(markers).toHaveCount(0);
  await press("ArrowLeft");
  await expect(markers).toHaveCount(2);
  await press("Backspace");
  await source(changed.replace("\n~~~~\n", "\n~~~\n"));
  await press("ControlOrMeta+z");
  await source(changed);
  await press("Enter");
  await page.keyboard.type("Next");
  await source(changed.replace("After", "Next\n\nAfter"));
});

test("Lite types a new fence, enters its body, and navigates out without skipping either delimiter", async ({
  workbench: page,
}) => {
  const rich = await openLitePreview(page, "Start\n");
  await rich.locator("p").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("````js");
  await page.keyboard.press("Enter");
  await page.keyboard.type("code");
  await expect.poll(() => readSource(page)).toBe("Start\n\n````js\ncode\n````\n");
  for (const key of ["Alt+ArrowDown", "Enter"]) await page.keyboard.press(key);
  await page.keyboard.type("End");
  const offset = () =>
    rich.evaluate((node) => (node as HTMLElement & { editor: Editor }).editor.state.selection.$head.parentOffset);
  await page.keyboard.press("Alt+ArrowUp");
  for (const expected of [12, 7, 0]) {
    await page.keyboard.press("ArrowUp");
    await expect.poll(offset).toBe(expected);
  }
  expect(await readSource(page)).toBe("Start\n\n````js\ncode\n````\n\nEnd\n");
});

test("Lite keeps typed list punctuation when continuing items", async ({ workbench: page }) => {
  const rich = await openLitePreview(page, "Start\n");
  await rich.locator("p").click();
  await page.keyboard.press("Enter");
  await page.keyboard.type("+ One");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Two");
  await page.keyboard.press("Enter");
  await page.keyboard.press("Enter");
  await page.keyboard.type("9) Nine");
  await page.keyboard.press("Enter");
  await page.keyboard.type("Ten");
  await expect.poll(() => readSource(page)).toBe("Start\n\n+ One\n+ Two\n\n9) Nine\n10) Ten\n");
});

test("Lite arrows enter an empty fence even with no language or visible body", async ({ workbench: page }) => {
  const md = "Start\n\n~~~\n~~~\n\nEnd\n";
  const rich = await openLitePreview(page, md);
  await rich.locator("p").first().click();
  await page.keyboard.press("Alt+ArrowUp");
  await page.keyboard.press("ArrowDown");
  await page.keyboard.press("Alt+ArrowDown");
  await page.keyboard.type("js");
  await expect.poll(() => readSource(page)).toBe(md.replace("~~~", "~~~js"));
  await page.keyboard.press("ControlOrMeta+z");
  await expect.poll(() => readSource(page)).toBe(md);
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
