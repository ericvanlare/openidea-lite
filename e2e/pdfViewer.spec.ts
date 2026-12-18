import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";

// A real, self-contained PDF. Keep the streams ASCII so offsets are byte counts.
function sample() {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [i, title] of ["Coastal survey", "Tide pools", "Field observations"].entries()) {
    const stream =
      [
        "0.1 0.32 0.4 rg 48 690 516 4 re f",
        `BT /F1 12 Tf 48 714 Td (FIELD NOTES    /    0${i + 1}) Tj ET`,
        `0.08 0.14 0.22 rg BT /F1 28 Tf 48 644 Td (${title}) Tj ET`,
        "BT /F1 14 Tf 48 604 Td (A survey of the intertidal zone at low tide.) Tj ET",
        "0.9 0.95 0.95 rg 48 340 516 220 re f",
        "0.3 0.62 0.63 rg 48 340 118 111 re f 180 340 118 172 re f 312 340 118 122 re f 444 340 120 77 re f",
        "0.1 0.32 0.4 rg BT /F1 12 Tf 48 314 Td (Figure 1. Observed species by site) Tj ET",
      ].join("\n") + "\n";
    objects.push(
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
      `<< /Length ${stream.length} >>\nstream\n${stream}endstream`,
    );
  }
  let data = "%PDF-1.7\n";
  const rows = ["0000000000 65535 f "];
  for (const [index, obj] of objects.entries()) {
    rows.push(`${String(data.length).padStart(10, "0")} 00000 n `);
    data += `${index + 1} 0 obj\n${obj}\nendobj\n`;
  }
  return (
    data +
    `xref\n0 ${rows.length}\n${rows.join("\n")}\ntrailer\n<< /Size ${rows.length} /Root 1 0 R >>\nstartxref\n${data.length}\n%%EOF\n`
  );
}

async function openPdf(page: Page, data = sample(), size = data.length) {
  await stubDesktop(page);
  await page.evaluate(async () => {
    const storeModule = "/src/features/project-tree/store.ts";
    const { useProjectTree, loadDir } = await import(storeModule);
    const proj = "/src/platform/project.ts",
      schema = "/src/features/settings/model/schema.ts";
    (await import(proj)).useProject.setState({ settings: (await import(schema)).DEFAULT_SETTINGS });
    const root = useProjectTree.getState().root;
    const before = useProjectTree.getState().listings.get(root) ?? [];
    window.__ipc.handlers.fs_read_dir = () => [
      ...before,
      {
        name: "Field notes.pdf",
        path: root + "/Field notes.pdf",
        kind: "file",
        size: 2000,
        mtimeMs: 0,
        ignored: false,
        hidden: false,
        excluded: false,
      },
    ];
    await loadDir(root, true);
  });
  await page.evaluate(
    ({ data, size }) => {
      const handlers = window.__ipc.handlers;
      handlers.fs_probe = ({ path }) => ({ size, binary: String(path).endsWith(".pdf"), tooLarge: false });
      handlers.fs_read_range = ({ offset, len }) => ({
        offset,
        total: data.length,
        data: btoa(data.slice(Number(offset), Number(offset) + Number(len))),
      });
      handlers.fs_open_in_preview = () => null;
    },
    { data, size },
  );
  await page.getByRole("treeitem", { name: "Field notes.pdf" }).dblclick();
}
test("read a PDF from the tree, find, copy and resume", async ({ workbench: page }, info) => {
  expect(
    await page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.includes("pdfjs-dist"))),
  ).toBe(false);
  await openPdf(page);
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  const toolbar = page.getByRole("toolbar", { name: "PDF viewer" });
  await expect(area.locator(".textLayer").first()).toContainText("Coastal survey");
  await expect(area.locator("canvas").first()).toBeVisible();
  await expect(toolbar).toContainText("Page 1 of 3");
  for (const theme of ["light", "dark"]) {
    await page.evaluate(async (t) => {
      const p = "/src/workbench/theme.ts";
      await (await import(p)).setTheme(t);
    }, theme);
    await page.screenshot({ path: info.outputPath("after-" + theme + ".png"), animations: "disabled" });
  }
  const heading = area.getByText("Coastal survey", { exact: true });
  const box = (await heading.boundingBox())!;
  const y = box.y + box.height / 2;
  await page.mouse.move(box.x + 1, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width - 1, y, { steps: 12 });
  await page.mouse.up();
  const copied = await heading.evaluate((el) => {
    const selection = window.getSelection()!;
    const clipboardData = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
    selection.removeAllRanges();
    return clipboardData.getData("text/plain");
  });
  expect(copied).toBe("Coastal survey");
  await page.keyboard.press("Meta+f");
  const search = page.getByRole("textbox", { name: "Find in PDF" });
  await expect(search).toBeFocused();
  await search.pressSequentially("intertidal");
  await expect(search).toHaveValue("intertidal");
  await expect(page.getByRole("search")).toContainText("1 of 3");
  await search.press("Enter");
  await expect(toolbar).toContainText("Page 2 of 3");
  await expect(area.locator(".highlight.selected")).toHaveText("intertidal");
  await page.screenshot({ path: info.outputPath("after-2-search.png"), animations: "disabled" });
  await search.press("Shift+Enter");
  await expect(toolbar).toContainText("Page 1 of 3");
  await search.press("Escape");
  await expect(area).toBeFocused();
  await toolbar.getByRole("button", { name: "Zoom In", exact: true }).click();
  const fit = toolbar.getByRole("button", { name: "Fit to Width" });
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  await fit.click();
  await expect(fit).toHaveAttribute("aria-pressed", "true");
  await toolbar.getByRole("button", { name: "Zoom Out", exact: true }).click();
  await expect(fit).toHaveAttribute("aria-pressed", "false");
  const zoom = await toolbar.getByText(/^[0-9]+%$/).innerText();
  await area.evaluate((el) => el.scrollTo(0, el.querySelectorAll<HTMLElement>(".page")[1]!.offsetTop + 80));
  await expect(toolbar).toContainText("Page 2 of 3");
  const top = await area.evaluate((el) => el.scrollTop);
  await page.evaluate(async () => {
    const p = "/src/workbench/contributions.ts";
    await (await import(p)).editorService().closePath("/dev/acme-api/Field notes.pdf");
  });
  await expect(area).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Field notes.pdf" }).dblclick();
  await expect(toolbar).toContainText(zoom);
  await expect.poll(async () => Math.abs((await area.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(4);
  await expect(toolbar).toContainText("Page 2 of 3");
});
test("invalid PDF has a readable error", async ({ workbench: page }) => {
  await openPdf(page, "not a document");
  await expect(page.getByText("This PDF could not be displayed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open in Preview" })).toBeVisible();
});

test("Markdown keeps its own focus and the PDF fits a narrow split", async ({ workbench: page }, info) => {
  await openPdf(page);
  const toolbar = page.getByRole("toolbar", { name: "PDF viewer" });
  await expect(toolbar).toContainText("Page 1 of 3");
  await page.getByRole("button", { name: "Split Right", exact: true }).click();
  await expect(toolbar).toHaveCount(2);
  await page.evaluate(async () => {
    const p = "/src/workbench/contributions.ts",
      b = "/src/editor/core/backend.ts";
    const path = "/dev/acme-api/Notes.md";
    (await import(b)).docBackend().files.set(path, "# Survey notes\n\nObservations at low tide.\n");
    await (await import(p)).editorService().openFile(path);
  });
  await expect(toolbar).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "Notes.md" })).toBeVisible();
  await expect(page.locator(".textLayer").first()).toContainText("Coastal survey");
  await page.screenshot({ path: info.outputPath("after-3-split.png"), animations: "disabled" });
  await page.setViewportSize({ width: 850, height: 600 });
  await expect.poll(() => toolbar.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await expect(toolbar.getByRole("button", { name: "Find in PDF" })).toBeInViewport();
  await page.screenshot({ path: info.outputPath("after-4-narrow.png"), animations: "disabled" });
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  await area.focus();
  await page.keyboard.press("Meta+f");
  await expect(page.getByRole("textbox", { name: "Find in PDF" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+f");
  await expect(page.getByRole("textbox", { name: "Find in PDF" })).toHaveCount(0);
});

test("oversized PDFs skip reads and open only on an explicit Preview request", async ({ workbench: page }) => {
  await openPdf(page, "", 128 * 1024 * 1024 + 1);
  await expect(page.getByText("This PDF exceeds the 128 MiB limit.")).toBeVisible();
  const calls = () =>
    page.evaluate(() =>
      window.__ipc.calls.filter((c) => ["fs_read_range", "fs_open_with_system", "fs_open_in_preview"].includes(c.cmd)),
    );
  expect(await calls()).toEqual([]);
  const preview = page.getByRole("button", { name: "Open in Preview" });
  await preview.click();
  await expect.poll(calls).toEqual([{ cmd: "fs_open_in_preview", args: { path: "/dev/acme-api/Field notes.pdf" } }]);
  await page.evaluate(() => {
    window.__ipc.handlers.fs_open_in_preview = () => {
      throw { kind: "unavailable", message: "unavailable" };
    };
  });
  await preview.click();
  await expect(page.getByText("Could not open this PDF in Preview.")).toBeVisible();
});

test("an ordinary Markdown file link opens the reader", async ({ workbench: page }) => {
  await openPdf(page);
  await expect(page.locator(".textLayer").first()).toContainText("Coastal survey");
  await page.evaluate(async () => {
    const p = "/src/workbench/contributions.ts",
      b = "/src/editor/core/backend.ts";
    const path = "/dev/acme-api/Notes.md";
    const edit = (await import(p)).editorService();
    await edit.closePath("/dev/acme-api/Field notes.pdf");
    (await import(b)).docBackend().files.set(path, "# Survey notes\n\n[Original survey](./Field%20notes.pdf)\n");
    await edit.openFile(path);
  });
  await page.getByRole("link", { name: "Original survey" }).click();
  await expect(page.getByRole("region", { name: "Field notes.pdf" }).locator(".textLayer").first()).toContainText(
    "Coastal survey",
  );
});
