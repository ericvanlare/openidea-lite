import type { Page } from "@playwright/test";
import { expect, stubDesktop, test } from "./fixtures";

// A real, self-contained PDF. Keep the streams ASCII so offsets are byte counts.
function sample(secondPageSize = "612 792", single = false) {
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    single ? "<< /Type /Pages /Kids [4 0 R] /Count 1 >>" : "<< /Type /Pages /Kids [4 0 R 6 0 R 8 0 R] /Count 3 >>",
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  for (const [i, title] of ["Coastal survey", "Tide pools", "Field observations"].entries()) {
    if (single && i) break;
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
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ${i === 1 ? secondPageSize : "612 792"}] /Resources << /Font << /F1 3 0 R >> >> /Contents ${objects.length + 2} 0 R >>`,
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
  await preparePdf(page);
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

async function preparePdf(page: Page) {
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
}

async function closePdf(page: Page) {
  await page.evaluate(async () => {
    const p = "/src/workbench/contributions.ts";
    await (await import(p)).editorService().closePath("/dev/acme-api/Field notes.pdf");
  });
}

test("read a PDF from the tree, find, copy and resume", async ({ workbench: page }, info) => {
  expect(
    await page.evaluate(() => performance.getEntriesByType("resource").some((e) => e.name.includes("pdfjs-dist"))),
  ).toBe(false);
  await openPdf(page);
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  const controls = page.getByRole("group", { name: "PDF viewer" });
  await expect(area.locator(".textLayer").first()).toContainText("Coastal survey");
  await expect(area.locator("canvas").first()).toBeVisible();
  await expect(controls).toContainText("1 / 3");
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
    const clipboardData = new DataTransfer();
    el.dispatchEvent(new ClipboardEvent("copy", { bubbles: true, cancelable: true, clipboardData }));
    return clipboardData.getData("text/plain");
  });
  expect(copied).toBe("Coastal survey");
  await page.evaluate(() => {
    window.__ipc.handlers.clipboard_write_text = () => null;
  });
  await page.mouse.click(box.x + box.width / 2, y, { button: "right" });
  await page.getByRole("menuitem", { name: /^Copy/ }).click();
  await expect
    .poll(() => page.evaluate(() => window.__ipc.calls.find((c) => c.cmd === "clipboard_write_text")?.args.text))
    .toBe("Coastal survey");
  await page.evaluate(() => window.getSelection()?.removeAllRanges());
  await area.focus();
  await page.keyboard.press("Meta+f");
  const search = page.getByRole("textbox", { name: "Find in PDF" });
  await expect(search).toBeFocused();
  await search.pressSequentially("intertidal");
  await expect(search).toHaveValue("intertidal");
  await expect(page.getByRole("search")).toContainText("1 of 3");
  await search.press("Enter");
  await expect(controls).toContainText("2 / 3");
  await expect(area.locator(".highlight.selected")).toHaveText("intertidal");
  await page.screenshot({ path: info.outputPath("after-2-search.png"), animations: "disabled" });
  await search.press("Shift+Enter");
  await expect(controls).toContainText("1 / 3");
  await search.press("Escape");
  await expect(area).toBeFocused();
  const zoomButton = controls.getByRole("button", { name: /^Zoom/ });
  await zoomButton.click();
  await page.getByRole("menuitem", { name: /Zoom In/ }).click();
  await expect(zoomButton).toHaveText(/%/);
  await zoomButton.click();
  const fit = page.getByRole("menuitemcheckbox", { name: "Fit to Width" });
  await expect(fit).toHaveAttribute("aria-checked", "false");
  await fit.click();
  await expect(zoomButton).toHaveText("Fit to Width");
  await zoomButton.click();
  await expect(fit).toHaveAttribute("aria-checked", "true");
  await page.getByRole("menuitem", { name: /Zoom Out/ }).click();
  await expect(zoomButton).toHaveText(/%/);
  const zoom = await zoomButton.innerText();
  await area.evaluate((el) => el.scrollTo(0, el.querySelectorAll<HTMLElement>(".page")[1]!.offsetTop + 80));
  await expect(controls).toContainText("2 / 3");
  const top = await area.evaluate((el) => el.scrollTop);
  await closePdf(page);
  await expect(area).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Field notes.pdf" }).dblclick();
  await expect(controls).toContainText(zoom);
  await expect.poll(async () => Math.abs((await area.evaluate((el) => el.scrollTop)) - top)).toBeLessThan(4);
  await expect(controls).toContainText("2 / 3");
});
test("invalid PDF has a readable error", async ({ workbench: page }) => {
  await openPdf(page, "not a document");
  await expect(page.getByText("This PDF could not be displayed.")).toBeVisible();
  await expect(page.getByRole("button", { name: "Open in Preview" })).toBeVisible();
});

test("Markdown keeps its own focus and the PDF fits a narrow split", async ({ workbench: page }, info) => {
  await openPdf(page);
  const controls = page.getByRole("group", { name: "PDF viewer" });
  await expect(controls).toContainText("1 / 3");
  await page.getByRole("button", { name: "Split Right", exact: true }).click();
  await expect(controls).toHaveCount(2);
  await page.evaluate(async () => {
    const p = "/src/workbench/contributions.ts",
      b = "/src/editor/core/backend.ts";
    const path = "/dev/acme-api/Notes.md";
    (await import(b)).docBackend().files.set(path, "# Survey notes\n\nObservations at low tide.\n");
    await (await import(p)).editorService().openFile(path);
  });
  await expect(controls).toHaveCount(1);
  await expect(page.getByRole("tab", { name: "Notes.md" })).toBeVisible();
  await expect(page.locator(".textLayer").first()).toContainText("Coastal survey");
  await page.getByRole("button", { name: "Editor Only", exact: true }).click();
  await page.locator(".cm-content").first().click();
  await page.screenshot({ path: info.outputPath("after-3-split.png"), animations: "disabled" });
  await page.setViewportSize({ width: 850, height: 600 });
  await expect.poll(() => controls.evaluate((el) => el.scrollWidth - el.clientWidth)).toBeLessThan(2);
  await expect(controls.getByRole("button", { name: "Page 1 of 3" })).toBeInViewport();
  await expect(controls.getByRole("button", { name: /^Zoom/ })).toHaveCount(0);
  await page.screenshot({ path: info.outputPath("after-4-narrow.png"), animations: "disabled" });
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  await page.getByRole("button", { name: "Tab Actions", exact: true }).first().click();
  await page.getByRole("menuitem", { name: "Zoom", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "100%", exact: true }).click();
  await expect
    .poll(() =>
      area
        .locator(".page")
        .first()
        .evaluate((el) => Math.abs(el.clientWidth - 816)),
    )
    .toBeLessThanOrEqual(1);
  await area.focus();
  await page.keyboard.press("Meta+f");
  await expect(page.getByRole("textbox", { name: "Find in PDF" })).toBeFocused();
  await page.keyboard.press("Escape");
  await page.locator(".cm-content").first().click();
  await page.keyboard.press("Meta+f");
  await expect(page.getByRole("textbox", { name: "Find in PDF" })).toHaveCount(0);
  expect(
    await page.evaluate(async () => {
      const m = "/src/features/app/menuBridge.ts";
      return (await import(m)).disabledMenuActions(["pdf.find", "find.inFile"]);
    }),
  ).toEqual(["pdf.find"]);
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

test("Find works immediately from the tree without newer WebKit APIs", async ({ workbench: page }) => {
  await page.evaluate(() => {
    Reflect.deleteProperty(Promise, "withResolvers");
    Reflect.deleteProperty(AbortSignal, "any");
  });
  await openPdf(page);
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  await expect(area.locator("canvas").first()).toBeVisible();
  await page.keyboard.press("Meta+f");
  const search = page.getByRole("textbox", { name: "Find in PDF" });
  await expect(search).toBeFocused();
  await search.pressSequentially("nonefound");
  await expect(page.getByRole("search")).toContainText("No matches");
  await search.press("Meta+f");
  await search.pressSequentially("intertidal");
  await expect(page.getByRole("search")).toContainText("1 of 3");
  await search.press("Meta+g");
  await expect(page.getByRole("search")).toContainText("2 of 3");
  await search.press("Escape");
  await expect(area).toBeFocused();
  await expect(area.locator(".highlight.selected")).toHaveCount(0);
});

test("restore the reading position after a shorter, wider page", async ({ workbench: page }) => {
  await openPdf(page, sample("792 396"));
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  const controls = page.getByRole("group", { name: "PDF viewer" });
  const offset = () => area.evaluate((el) => el.scrollTop - el.querySelectorAll<HTMLElement>(".page")[2]!.offsetTop);
  const sizesReady = () =>
    area.evaluate((el) => {
      const pages = el.querySelectorAll<HTMLElement>(".page");
      return pages.length === 3 && pages[1]!.offsetHeight < pages[0]!.offsetHeight;
    });
  await expect.poll(sizesReady).toBe(true);
  await area.evaluate((el) => el.scrollTo(0, el.querySelectorAll<HTMLElement>(".page")[2]!.offsetTop + 100));
  await expect(controls).toContainText("3 / 3");
  await closePdf(page);
  await expect(area).toHaveCount(0);
  await page.getByRole("treeitem", { name: "Field notes.pdf" }).dblclick();
  await expect.poll(sizesReady).toBe(true);
  await expect(area.locator(".textLayer").last()).toContainText("Field observations");
  await expect.poll(async () => Math.abs((await offset()) - 100)).toBeLessThan(4);
  await expect(controls).toContainText("3 / 3");
  await controls.getByRole("button", { name: "Page 3 of 3" }).click();
  const input = page.getByRole("dialog").getByRole("textbox");
  await input.fill("2");
  await input.press("Enter");
  await expect(controls).toContainText("2 / 3");
  await expect
    .poll(() =>
      area.evaluate((el) => Math.abs(el.clientWidth - 40 - el.querySelectorAll<HTMLElement>(".page")[1]!.offsetWidth)),
    )
    .toBeLessThanOrEqual(1);
});

test("closing a tab while reading cancels the remaining ranges", async ({ workbench: page }) => {
  await preparePdf(page);
  const release = await page.evaluateHandle(() => {
    const { handlers } = window.__ipc;
    const total = 6 * 1024 * 1024;
    handlers.fs_probe = () => ({ size: total, binary: true, tooLarge: false });
    const pending: (() => void)[] = [];
    handlers.fs_read_range = ({ offset, len }) =>
      new Promise((resolve) => {
        pending.push(() => resolve({ offset, total, data: btoa("a".repeat(Number(len))) }));
      });
    return () => {
      for (const finish of pending) finish();
    };
  });
  const reads = () => page.evaluate(() => window.__ipc.calls.filter((c) => c.cmd === "fs_read_range").length);
  await page.getByRole("treeitem", { name: "Field notes.pdf" }).dblclick();
  await expect.poll(reads).toBe(4);
  await closePdf(page);
  await expect(page.getByRole("region", { name: "Field notes.pdf" })).toHaveCount(0);
  await release.evaluate((finish) => finish());
  await page.evaluate(() => new Promise<void>((resolve) => requestAnimationFrame(() => resolve())));
  expect(await reads()).toBe(4);
});

test("closing a restored PDF before its first paint releases the worker cleanly", async ({ workbench: page }) => {
  await openPdf(page);
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  await expect(area.locator(".textLayer").first()).toContainText("Coastal survey");
  await area.evaluate((el) => el.scrollTo(0, el.querySelectorAll<HTMLElement>(".page")[2]!.offsetTop + 100));
  await expect(page.getByRole("group", { name: "PDF viewer" })).toContainText("3 / 3");
  const host = await area.evaluateHandle((el) => {
    const copy = el.cloneNode(false) as HTMLDivElement;
    copy.append(el.lastElementChild!.cloneNode(false));
    return copy;
  });
  await closePdf(page);
  await expect(area).toHaveCount(0);
  const errors: string[] = [];
  page.on("console", (msg) => {
    if (msg.type() === "error" && /Transport destroyed|pdfPage is not loaded/.test(msg.text())) errors.push(msg.text());
  });
  const stopped = page
    .waitForEvent("worker", (w) => w.url().includes("/pdf/worker.ts"))
    .then((w) => w.waitForEvent("close"));
  await host.evaluate(async (container, data) => {
    // Abort on the exact handoff to the viewer, before any frame can paint.
    const module = "/src/features/viewers/pdf/reader.ts";
    const { openReader } = await import(module);
    document.body.append(container);
    const controller = new AbortController();
    await openReader(container, new TextEncoder().encode(data), controller.signal, {
      view() {},
      matches() {},
      failed() {
        throw new Error("PDF failed before close");
      },
    });
    controller.abort();
    container.remove();
  }, sample());
  await stopped;
  expect(errors).toEqual([]);
});

test("page jump, zoom choices and menu Find target the open PDF", async ({ workbench: page }, info) => {
  await openPdf(page);
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  const zoom = page.getByRole("button", { name: /^Zoom:/ });
  await expect(page.getByRole("button", { name: "Page 1 of 3" })).toBeVisible();
  await expect(page.getByRole("toolbar", { name: "PDF viewer" })).toHaveCount(0);
  await expect(page.getByRole("button", { name: /Open in Preview|Find in PDF/ })).toHaveCount(0);
  const menuFind = () =>
    page.evaluate(async () => {
      const m = "/src/features/app/menuBridge.ts";
      return (await import(m)).routeMenuEvent({ action: "find.inFile" });
    });
  expect(await menuFind()).toBe(true);
  const search = page.getByRole("textbox", { name: "Find in PDF" });
  await expect(search).toBeFocused();
  await search.press("Escape");
  await zoom.click();
  await page.screenshot({ path: info.outputPath("zoom.png"), animations: "disabled" });
  await page.getByRole("menuitemcheckbox", { name: "125%" }).click();
  await expect(zoom).toHaveText("125%");
  await expect
    .poll(() =>
      area
        .locator(".page")
        .first()
        .evaluate((el) => Math.abs(el.clientWidth - 1020)),
    )
    .toBeLessThanOrEqual(1);
  await expect(area).toBeFocused();
  await page.getByRole("button", { name: "Page 1 of 3" }).click();
  const dialog = page.getByRole("dialog", { name: "Go to Page" });
  const input = dialog.getByRole("textbox");
  await expect(input).toBeFocused();
  await expect(input).toHaveValue("1");
  await page.screenshot({ path: info.outputPath("go-to-page.png"), animations: "disabled" });
  for (const value of ["", "-1", "0", "1.5", "4", "1e1"]) {
    await input.fill(value);
    await expect(dialog.getByRole("button", { name: "OK" })).toBeDisabled();
  }
  await input.fill("3");
  await input.press("Enter");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Page 3 of 3" })).toBeVisible();
  await expect(area).toBeFocused();
  await expect(zoom).toHaveText("125%");
  await area.press("Meta+-");
  await expect(zoom).toHaveText("104%");
  await page.getByRole("button", { name: "Page 3 of 3" }).click();
  await input.press("Escape");
  await expect(dialog).toHaveCount(0);
  await expect(page.getByRole("button", { name: "Page 3 of 3" })).toBeVisible();
});

test("a single page needs no page indicator, and PDF actions survive hidden tabs", async ({ workbench: page }) => {
  await openPdf(page, sample(undefined, true));
  const area = page.getByRole("region", { name: "Field notes.pdf" });
  await expect(page.getByRole("button", { name: /^Zoom:/ })).toBeVisible();
  await expect(page.getByRole("button", { name: "Page 1 of 1" })).toHaveCount(0);
  await page.evaluate(async () => {
    const p = "/src/platform/actions.ts";
    await (await import(p)).executeAction("editor.toggleZen");
  });
  await expect(page.getByRole("button", { name: /^Zoom:/ })).toHaveCount(0);
  await area.click({ button: "right", position: { x: 120, y: 180 } });
  await expect(page.getByRole("menuitem", { name: /Go to Page/ })).toHaveCount(0);
  await page.getByRole("menuitem", { name: "Zoom", exact: true }).click();
  await page.getByRole("menuitemcheckbox", { name: "75%" }).click();
  await expect
    .poll(() =>
      area
        .locator(".page")
        .first()
        .evaluate((el) => Math.abs(el.clientWidth - 612)),
    )
    .toBeLessThanOrEqual(1);
  await area.click({ button: "right", position: { x: 120, y: 180 } });
  await page.getByRole("menuitem", { name: /Find in PDF/ }).click();
  await expect(page.getByRole("textbox", { name: "Find in PDF" })).toBeFocused();
});

test("Preview in the file and tab Open In menus uses the clicked PDF", async ({ workbench: page }) => {
  await openPdf(page);
  await expect(page.getByRole("button", { name: "Page 1 of 3" })).toBeVisible();
  const calls = () =>
    page.evaluate(() => window.__ipc.calls.filter((c) => c.cmd === "fs_open_in_preview").map((c) => c.args.path));
  const file = "Field notes.pdf";
  for (const [i, owner] of [
    page.getByRole("tab", { name: file }),
    page.getByRole("treeitem", { name: file }),
  ].entries()) {
    await owner.click({ button: "right" });
    await page.getByRole("menuitem", { name: "Open In", exact: true }).click();
    await page.getByRole("menuitem", { name: "Preview", exact: true }).click();
    await expect.poll(calls).toEqual(Array(i + 1).fill("/dev/acme-api/" + file));
  }
});

test("split views of one PDF have independent controls and actions", async ({ workbench: page }) => {
  await openPdf(page);
  const controls = page.getByRole("group", { name: "PDF viewer" });
  await expect(controls).toHaveCount(1);
  await page.getByRole("button", { name: "Split Right", exact: true }).click();
  await expect(controls).toHaveCount(2);
  await controls
    .first()
    .getByRole("button", { name: /^Zoom:/ })
    .click();
  await page.getByRole("menuitemcheckbox", { name: "150%" }).click();
  await expect(controls.first()).toContainText("150%");
  await expect(controls.last()).toContainText("Fit to Width");
  await controls
    .last()
    .getByRole("button", { name: /Page 1/ })
    .click();
  await page.getByRole("dialog").getByRole("textbox").fill("2");
  await page.getByRole("dialog").getByRole("button", { name: "OK" }).click();
  await expect(controls.last()).toContainText("2 / 3");
  await expect(controls.first()).toContainText("1 / 3");
  await page.evaluate(async () => {
    const p = "/src/platform/actions.ts";
    await (await import(p)).executeAction("pdf.zoom100");
  });
  await expect(controls.last()).toContainText("100%");
  await expect(controls.first()).toContainText("150%");
});
