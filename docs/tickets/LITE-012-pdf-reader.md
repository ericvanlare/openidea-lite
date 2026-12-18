# LITE-012 · Read PDFs in Lite

Engineering design, ready for implementation · 18 December 2026

## Decision

Opening a PDF from the Project tree should keep the reader beside their notes. Today the default file association launches the system viewer, and removing that association leaves binary files to the hex editor. Add a built-in, read-only editor using the same tab and pane infrastructure as the image viewer. Keep a deliberate Open in Preview action for work outside Lite.

## First release

- Open local PDFs in a normal, movable tab. Follow the existing file-open path for recent files and ordinary local Markdown links.
- Scroll continuously, fit to the pane width or zoom manually. Show current page and page count. Save the reading position and zoom when switching tabs or reopening a file.
- Select and copy text. Use Find in File for whole-document search, highlight results and move in either direction. Let Markdown retain its own shortcuts in a split.
- Give unreadable PDFs an explicit error and a route to Preview. Leave annotations, forms, OCR, thumbnails, outline navigation and Markdown page fragments for later.

## Approach

Use Mozilla PDF.js in a lazy editor module with a local worker. Reuse the viewer's rendering queue, text layer and find controller. Read bytes through existing project filesystem operations. Use Lite controls and theme tokens. Avoid a native child view that must track webview clipping, overlays, splits and focus. Avoid a mandatory plugin install and a second set of editor preferences.

## Acceptance

Exercise the real viewer on a multi-page PDF alongside Markdown. Check zoom and return to the same place after remount, whole-document search, copying, narrow panes, both Islands themes and malformed input. Verify that no PDF code or worker loads at startup. Cover both routing and the macOS handoff independently.

## Review 1 · File handling and compatibility

- Remove `*.pdf` from both Rust and TypeScript defaults. Existing saved patterns remain authoritative, including old lists that explicitly include `*.pdf`. Removing the pattern in Editor → File Types opts those installations in. Other file types are unchanged.
- Route case-insensitive PDF extensions after default-priority custom editors (40) and before the binary fallback (50). Give tabs a stable file key, an icon and a restorable input. Split and close use the existing workbench.
- The system opener may launch another app. Add a desktop command for macOS that selects Preview by bundle identifier, accepts a single PDF path and reuses the existing trust, local-window and canonical project-root checks. Keep the general external opener unchanged. Expose a readable error if the handoff fails.
- Match the current Find and Zoom bindings only in the focused viewer. Return focus to the document on Escape. Use regular keyboard-accessible controls, translated labels and a wrapping toolbar. Keep document page colours independent of the workbench theme.

## Review 2 · Resource use, failure and privacy

Use the legacy WebKit-compatible build, lazy-load its JavaScript and keep the viewer CSS scoped. Bundle the worker, fonts, character maps and decoders locally. Supply document bytes directly and disable scripting, interactive annotation layers, automatic links and XFA. Keep the desktop content security policy unchanged. Pin the dependency, update the worker with it, and rerun WebKit and production checks on upgrades.

Reuse the media viewer's 128 MiB ceiling and 1 MiB reads. Verify each offset, returned length and file size. Cancel remaining reads on unmount, discard stale results and destroy the document and worker. Render only the visible pages and a bounded nearby cache. An oversized, password-protected, malformed or missing file stays in its own tab with an explanation. A scanned page without embedded text is still readable. Search covers its available text only.

Store page, position in PDF coordinates and fit mode or numeric zoom in a small bounded local history keyed by document fingerprint. Exclude paths, text and queries. Validate saved values, restore after page initialization and recompute fit on pane resize. Storage failures must leave reading available.

## Review 3 · Release checks

Exercise the full flow with real PDF bytes and the desktop IPC test double in Chromium and WebKit. Include navigation across pages, leaving search, selecting text, split focus, reopening, explicitly external PDFs, default plugins and Preview dispatch. Check corrupted state, cancelled reads and the size boundary independently. Run the production WebKit compatibility check and verify the generated command catalogue. Browser tests can confirm the handoff request only. A macOS smoke test must confirm that the correct file reaches Preview. Rollback restores the former defaults and removes the provider and command. The bounded local history can be ignored.
