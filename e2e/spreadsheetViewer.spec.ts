import { utils, write } from "xlsx";
import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";

async function open(page: Page, name: string, data: Buffer, size = data.length) {
  if (!(await page.evaluate(() => !!window.__ipc))) await stubDesktop(page);
  await page.evaluate(
    async ({ name, data, size }) => {
      const mod = "/src/features/project-tree/store.ts",
        project = "/src/platform/project.ts",
        schema = "/src/features/settings/model/schema.ts";
      const { useProjectTree, loadDir } = await import(mod);
      (await import(project)).useProject.setState({ settings: (await import(schema)).DEFAULT_SETTINGS });
      const { root, listings } = useProjectTree.getState(),
        nodes = listings.get(root) ?? [];
      const handlers = window.__ipc.handlers;
      handlers.fs_read_dir = () => [
        ...nodes,
        {
          name,
          path: root + "/" + name,
          kind: "file",
          size,
          mtimeMs: 0,
          ignored: false,
          hidden: false,
          excluded: false,
        },
      ];
      handlers.fs_probe = () => ({ size, binary: true, tooLarge: false });
      const bytes = atob(data);
      handlers.fs_read_range = ({ offset, len }) => ({
        offset,
        total: size,
        data: btoa(bytes.slice(Number(offset), Number(offset) + Number(len))),
      });
      handlers.fs_open_with_system = () => null;
      handlers.clipboard_write_text = () => null;
      await loadDir(root, true);
    },
    { name, data: data.toString("base64"), size },
  );
  await page.getByRole("treeitem", { name }).dblclick();
}

async function menu(page: Page, action: string) {
  expect(
    await page.evaluate(async (action) => {
      const path = "/src/features/app/menuBridge.ts";
      return (await import(path)).routeMenuEvent({ action });
    }, action),
  ).toBe(true);
}

function example() {
  const book = utils.book_new();
  const sheet = utils.aoa_to_sheet([
    ["City", "Count", "Prior"],
    ["London", 12, 8],
    ["Berlin", 18, 10],
  ]);
  utils.book_append_sheet(book, sheet, "Orders");
  const notes = utils.aoa_to_sheet([["Notes"]]);
  utils.sheet_add_aoa(notes, [["London office"]], { origin: "D200" });
  utils.book_append_sheet(book, notes, "Notes");
  return Buffer.from(write(book, { bookType: "xlsx", type: "array" }));
}

test("opens a workbook from the tree, selects and copies cells, finds across sheets and restores the view", async ({
  workbench: page,
}) => {
  await open(page, "Books.xlsx", example());
  const orders = page.getByRole("grid", { name: "Orders" });
  await expect(orders).toHaveAttribute("aria-readonly", "true");
  await expect(orders).toBeFocused();
  const cell = (a: string) => orders.locator('[data-address="' + a + '"]');
  await cell("B2").click();
  await page.keyboard.press("Meta+Shift+a");
  await expect(page.getByRole("dialog", { name: "Search Everywhere" })).toBeVisible();
  await expect(page.getByRole("status", { name: "Selection" })).toHaveText("B2");
  await page.keyboard.press("Escape");
  await cell("B2").click();
  await page.keyboard.press("Shift+ArrowDown");
  await expect(page.getByRole("status", { name: "Selection" })).toContainText("Count 2 · Sum 30 · Average 15");
  await page.keyboard.press("Meta+c");
  await expect
    .poll(() => page.evaluate(() => window.__ipc.calls.find((c) => c.cmd === "clipboard_write_text")?.args.text))
    .toBe("12\n18");
  await cell("B2").dragTo(cell("C3"));
  await expect(page.getByRole("status", { name: "Selection" })).toContainText("B2:C3");
  const handle = orders.getByRole("separator").first();
  const before = await cell("A1").boundingBox();
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + 3, box.y + 5);
  await page.mouse.down();
  await page.mouse.move(box.x + 42, box.y + 5);
  await page.mouse.up();
  expect((await cell("A1").boundingBox())!.width).toBeGreaterThan(before!.width + 30);

  await page.keyboard.press("Meta+f");
  const field = page.getByRole("textbox", { name: "Find in workbook" });
  await expect(field).toBeFocused();
  await page.keyboard.type("london");
  await expect(field).toHaveValue("london");
  await expect(cell("A2")).toHaveAttribute("aria-selected", "true");
  await field.press("Enter");
  const notes = page.getByRole("grid", { name: "Notes" });
  const result = notes.locator("[data-address=D200]");
  await expect(result).toHaveAttribute("aria-selected", "true");
  await expect(result).toBeInViewport();
  await field.press("Shift+Enter");
  await expect(cell("A2")).toHaveAttribute("aria-selected", "true");
  await field.press("Escape");
  await expect(orders).toBeFocused();
  await menu(page, "find.inFile");
  await expect(field).toBeFocused();
  await page.keyboard.type("office");
  await expect(field).toHaveValue("office");
  await field.press("Escape");
  await expect(result).toBeInViewport();
  await page.getByRole("tab", { name: "Orders", exact: true }).click();
  expect((await cell("A1").boundingBox())!.width).toBeGreaterThan(before!.width + 30);
  await page.getByRole("tab", { name: "Orders", exact: true }).press("ArrowRight");
  await expect(page.getByRole("tab", { name: "Notes", exact: true })).toBeFocused();
  await expect(result).toBeInViewport();
  await page.evaluate(async () => {
    const path = "/src/workbench/contributions.ts";
    const editor = (await import(path)).editorService();
    await editor.closePath(editor.activePath());
  });
  await expect(notes).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Books.xlsx" }).dblclick();
  await expect(result).toBeInViewport();
  await page.evaluate(async () => {
    const mod = "/src/platform/ipc.ts";
    (await import(mod)).emitLocalIdeEvent({
      type: "fsChanged",
      created: [],
      modified: ["/dev/acme-api/Books.xlsx"],
      removed: [],
    });
  });
  await page.getByRole("button", { name: "Reload", exact: true }).click();
  await expect(notes).toBeFocused();
  await expect(result).toBeInViewport();
  expect(
    await page.evaluate(() => window.__ipc.calls.filter((c) => ["fs_open_with_system", "fs_write"].includes(c.cmd))),
  ).toEqual([]);
});

test("resizing after scrolling away from a match keeps the viewport in place", async ({ workbench: page }) => {
  await open(page, "Notes.xlsx", example());
  await expect(page.getByRole("grid", { name: "Orders" })).toBeFocused();
  await page.keyboard.press("Meta+f");
  const field = page.getByRole("textbox", { name: "Find in workbook" });
  await expect(field).toBeFocused();
  await page.keyboard.type("office");
  await expect(field).toHaveValue("office");
  await field.press("Escape");
  const notes = page.getByRole("grid", { name: "Notes" });
  await expect(notes.locator("[data-address=D200]")).toBeInViewport();
  await notes.evaluate((el) => {
    el.scrollTop = 0;
  });
  const first = notes.locator("[data-address=A1]");
  await expect(first).toBeInViewport();
  const handle = notes.getByRole("separator").first();
  const width = Number(await handle.getAttribute("aria-valuenow"));
  await handle.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", String(width + 8));
  await expect(first).toBeInViewport();
});

test("Find follows the focused pane across two views of a workbook and Markdown", async ({ workbench: page }) => {
  await open(page, "Records.XLSX", example());
  await expect(page.getByRole("grid", { name: "Orders" })).toBeVisible();
  await page.evaluate(async () => {
    const actions = "/src/platform/actions.ts";
    await (await import(actions)).executeAction("editor.splitRight");
  });
  const panes = page.locator("[data-pane-id]");
  await expect(panes).toHaveCount(2);
  const left = panes.first(),
    right = panes.last();
  await expect(right.getByRole("grid", { name: "Orders" })).toBeVisible();
  const search = { name: "Find in workbook" };
  await menu(page, "find.inFile");
  await expect(right.getByRole("textbox", search)).toBeFocused();
  await page.keyboard.type("london");
  await expect(right.getByRole("textbox", search)).toHaveValue("london");
  await menu(page, "find.next");
  await expect(right.locator("[data-address=D200]")).toBeInViewport();
  await menu(page, "find.previous");
  await expect(right.locator("[data-address=A2]")).toHaveAttribute("aria-selected", "true");
  await left.locator("[data-address=B2]").click();
  await menu(page, "find.inFile");
  await expect(left.getByRole("textbox", search)).toBeFocused();
  await expect(left.getByRole("textbox", search)).toHaveValue("");
  await expect(right.getByRole("textbox", search)).toHaveValue("london");
  await page.keyboard.press("Escape");
  await right.locator("[data-address=B2]").click();
  await page.evaluate(async () => {
    const backend = "/src/editor/core/backend.ts",
      contributions = "/src/workbench/contributions.ts";
    const file = "/dev/acme-api/notes.md";
    (await import(backend)).docBackend().files.set(file, "# Notes\n");
    window.__ipc.handlers.fs_probe = () => ({ size: 8, binary: false, tooLarge: false });
    await (await import(contributions)).editorService().openFile(file);
  });
  await panes.last().locator(".cm-content").first().click();
  await page.keyboard.press("Meta+f");
  await expect(panes.last().getByRole("search", { name: "Find in file" })).toBeVisible();
  await page.keyboard.press("Escape");
  await panes.first().getByRole("grid", { name: "Orders" }).click();
  await page.keyboard.press("Meta+f");
  await expect(panes.first().getByRole("textbox", { name: "Find in workbook" })).toBeFocused();
});

test("offers a deliberate external handoff and rejects oversized workbooks before reading", async ({
  workbench: page,
}) => {
  await open(page, "Bad.numbers", Buffer.from("invalid"));
  await expect(page.getByText("This spreadsheet could not be read.", { exact: false })).toBeVisible();
  const opens = () =>
    page.evaluate(() => window.__ipc.calls.filter((c) => c.cmd === "fs_open_with_system").map((c) => c.args.path));
  expect(await opens()).toEqual([]);
  await page.getByRole("button", { name: "Open in Associated Application" }).click();
  await expect.poll(opens).toEqual(["/dev/acme-api/Bad.numbers"]);
  const reads = () => page.evaluate(() => window.__ipc.calls.filter((c) => c.cmd === "fs_read_range").length);
  const count = await reads();
  await open(page, "Large.xlsb", Buffer.alloc(0), 20 * 1024 * 1024);
  await expect(page.getByText("This spreadsheet exceeds the preview limits.", { exact: false })).toBeVisible();
  expect(await reads()).toBe(count);
});

test("finds, summarizes and copies adjacent numeric identifiers without rounding", async ({ workbench: page }) => {
  const wb = utils.book_new();
  const sheet = utils.aoa_to_sheet([[123456789012], [123456789013]]);
  // Long IDs can occur below the initial sample used to size text columns.
  utils.sheet_add_aoa(sheet, [[1234567890123456], [1234567890123457]], { origin: "A81" });
  utils.book_append_sheet(wb, sheet, "IDs");
  await open(page, "IDs.xlsx", Buffer.from(write(wb, { bookType: "xlsx", type: "array" })));
  const grid = page.getByRole("grid", { name: "IDs" });
  await expect(grid).toBeFocused();
  await page.keyboard.press("Meta+f");
  const find = page.getByRole("textbox", { name: "Find in workbook" });
  await expect(find).toBeFocused();
  await page.keyboard.type("123456789013");
  await expect(page.getByText("1 / 1", { exact: true })).toBeVisible();
  await expect(grid.locator('[data-address="A2"]')).toHaveAttribute("aria-selected", "true");
  await find.press("Escape");
  await page.keyboard.press("Shift+ArrowUp");
  const [sum, average] = await page.evaluate(() =>
    [246913578025, 123456789012.5].map((value) => value.toLocaleString()),
  );
  await expect(page.getByRole("status", { name: "Selection" })).toContainText(`Sum ${sum} · Average ${average}`);
  await page.keyboard.press("Meta+c");
  await expect
    .poll(() => page.evaluate(() => window.__ipc.calls.find((c) => c.cmd === "clipboard_write_text")?.args.text))
    .toBe("123456789012\n123456789013");
  await page.keyboard.press("Meta+ArrowDown");
  const last = grid.locator('[data-address="A82"]');
  await expect(last).toHaveText("1234567890123457");
  expect(await last.evaluate((cell) => cell.scrollWidth <= cell.clientWidth)).toBe(true);
  await page.keyboard.press("Shift+ArrowUp");
  const largeAverage = await page.evaluate(() => (1234567890123456.5).toLocaleString());
  await expect(page.getByRole("status", { name: "Selection" })).toContainText(`Average ${largeAverage}`);
});
