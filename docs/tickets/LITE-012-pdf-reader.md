# LITE-012 · Read PDFs in Lite

Engineering design, implemented on `feature/pdf-reader` · 18 December 2026

## Decision

Opening a PDF from the Project tree should keep the reader beside their notes. Before this change the default file association launched the system viewer, and removing that association left binary files to the hex editor. Add a built-in, read-only editor using the same tab and pane infrastructure as the image viewer. Keep a deliberate Open in Preview action for work outside Lite.

## First release

- Open local PDFs in a normal, movable tab. Follow the existing file-open path for recent files and ordinary local Markdown links.
- Scroll continuously, fit to the pane width or zoom manually. Show current page and page count. Save the reading position and zoom when switching tabs or reopening a file.
- Select and copy text. Use Find in File for whole-document search, highlight results and move in either direction. Let Markdown retain its own shortcuts in a split.
- Give unreadable PDFs an explicit error and a route to Preview. Leave annotations, forms, OCR, thumbnails, outline navigation and Markdown page fragments for later.

## Approach

Use Mozilla PDF.js in a lazy editor module with a local worker. Reuse the viewer's rendering queue, text layer and find controller. Read bytes through existing project filesystem operations. Use Lite controls and theme tokens. Avoid a native child view that must track webview clipping, overlays, splits and focus. Avoid a mandatory plugin install and a second set of editor preferences.

## Reader controls

Keep the document visible up to the tab row. Each pane owns its controls, including two panes showing the same file.

- Click the page count to open **Go to Page**. Accept whole page numbers in range. Hide the control for a single page.
- Show **Fit to Width** with the computed percentage in the tooltip, or show the fixed percentage. Offer Fit to Width, 75%, 100%, 125%, 150% and the usual zoom steps in the menu. A page jump recalculates fit for the destination page and preserves manual zoom.
- Preserve the page count first in a narrow split. Put commands in the existing **More** menu and the document context menu so they remain available with vertical or hidden tabs.
- Open search on demand through **Find**, the current shortcut, Find Action or the document context menu. Escape returns to reading. Keep the text editor's Find and Replace behaviour in Markdown.
- On macOS offer **Open In → Preview** on the tab and Project file menus. Keep **Open in Preview** on the document context menu and beside any loading error.

## Acceptance

Exercise the real viewer on a multi-page PDF alongside Markdown. Check zoom and return to the same place after remount, whole-document search, copying, narrow panes, both Islands themes and malformed input. Verify that no PDF code or worker loads at startup. Cover both routing and the macOS handoff independently.

## Review 1 · File handling and compatibility

- Remove `*.pdf` from both Rust and TypeScript defaults. Existing saved patterns remain authoritative, including old lists that explicitly include `*.pdf`. Removing the pattern in Editor → File Types opts those installations in. Other file types are unchanged.
- Route case-insensitive PDF extensions after default-priority custom editors (40) and before the binary fallback (50). Give tabs a stable file key, an icon and a restorable input. Split and close use the existing workbench.
- The system opener may launch another app. Add a desktop command for macOS that selects Preview by bundle identifier, accepts a single PDF path and reuses the existing trust, local-window and canonical project-root checks. Keep the general external opener unchanged. Expose a readable error if the handoff fails.
- Match the current Find and Zoom bindings only in the focused viewer. Return focus to the document on Escape. Use keyboard-accessible controls and translated labels in the existing tab row. Keep document page colours independent of the workbench theme.

## Review 2 · Resource use, failure and privacy

Use the legacy WebKit-compatible build, lazy-load its JavaScript and keep the viewer CSS scoped. Bundle the worker, fonts, character maps and decoders locally. Supply document bytes directly and disable scripting, interactive annotation layers, automatic links and XFA. Keep the desktop content security policy unchanged. Pin the dependency, update the worker with it, and rerun WebKit and production checks on upgrades.

Reuse the media viewer's 128 MiB ceiling and 1 MiB reads. Verify each offset, returned length and file size. Cancel remaining reads on unmount, discard stale results and destroy the document and worker. Render only the visible pages and a bounded nearby cache. An oversized, password-protected, malformed or missing file stays in its own tab with an explanation. A scanned page without embedded text is still readable. Search covers its available text only.

Store page, position in PDF coordinates and fit mode or numeric zoom in a small bounded local history keyed by document fingerprint. Exclude paths, text and queries. Validate saved values, restore after page initialization and recompute fit on pane resize. Storage failures must leave reading available.

## Review 3 · Release checks

Exercise the full flow with real PDF bytes and the desktop IPC test double in Chromium and WebKit. Include navigation across pages, leaving search, selecting text, split focus, reopening, explicitly external PDFs, default plugins and Preview dispatch. Check corrupted state, cancelled reads and the size boundary independently. Run the production WebKit compatibility check and verify the generated command catalogue. Browser tests can confirm the handoff request only. A macOS smoke test must confirm that the correct file reaches Preview. Rollback restores the former defaults and removes the provider and command. The bounded local history can be ignored.

## Implementation and verification

The reader ships as part of Lite. Opening the first PDF loads the PDF.js runtime, worker and viewer. Additional resources load on demand. A scan with more than 32 million pixels exposed a risk of silent image omission during review. The reader now asks PDF.js to downsample large images within a 64 MiB canvas budget. Page rendering is capped at eight megapixels per canvas. The file size ceiling stays at 128 MiB.

The reader keeps up to 64 positions per browser profile. A modified document with a different fingerprint starts fresh. Changing external file associations remains an explicit user choice. Page-specific Markdown links are deferred until the basic reading workflow has been used with real notes.

- On the base revision, double-clicking a PDF sent the file to the system opener. With the reader enabled, the same gesture opened a tab with no external request.
- The viewer tests cover multi-page search, drag selection and the copy event, fit and manual zoom, reading position after closing and reopening, regular Markdown links, split focus, small panes, malformed PDFs and the Preview request and error state.
- A headless check loaded the production assets under the desktop content security policy in WebKit and Chromium. It searched three pages, loaded a font, a character map and an image decoder locally, identified an encrypted file, and sampled pixels from a 36-megapixel scan. Neither engine requested an external resource.
- The remaining desktop check is to open a PDF in a trusted local project and choose **Open In → Preview** from its tab context menu. Confirm that Preview shows that file and the original Lite tab remains open.

## Preflight review

- **Reading position.** A shorter landscape page between two portrait pages made page three reopen over 500 pixels below the saved position. PDF.js initially reserves the first page's dimensions for every page. The viewer now reapplies the saved PDF coordinates after it knows the page sizes. Scrolling, searching or zooming cancels this second adjustment.
- **Closing a tab.** An immediate close could destroy the PDF worker while the viewer was still requesting page one. The reader resolves that cached request before attaching the viewer. It gives outstanding measurements up to 250 ms to finish on close, including the request for a previously saved page before the first paint. Cancellation of filesystem reads remains immediate.
- **Older WebKit.** Loading PDF.js with `Promise.withResolvers` and `AbortSignal.any` unavailable reproduced an initialization failure. The viewer and worker supply the missing methods on demand. Vite uses the prebuilt PDF modules directly in development to avoid a reload on first open.
- **Additional checks.** In Chromium and WebKit, search found a unique match on page 59 of a 60-page document with embedded fonts. The same page and manual zoom returned after four reopenings. Closing at five stages of loading and search left no active workers. The compatibility test removes newer APIs in current engines. An older Mac has not been tested.
- **Reader controls.** A jump from a portrait page to a wider page initially retained the portrait scale. The viewer now recalculates fit for the selected page. Tests cover that transition, page validation, zoom presets, menu Find, independent split controls, hidden tabs, single-page documents and Preview requests from the tab and Project tree.
