# LITE-013 · Read spreadsheets in Lite

Engineering design · 18 December 2026 · Three design reviews and a final integration review

## User story

Open a workbook from the project tree, read a table alongside Markdown, find a value and copy a range into notes. Keep each pane independent. Leave editing, recalculation, charts, pivot controls, drawing placement, linked workbooks, macros, passwords and conversion to the associated app. Never write back to the source.

## Feasibility

Tested the ESM build of [SheetJS Community Edition 0.20.3](https://docs.sheetjs.com/docs/getting-started/installation/nodejs/) against actual binary files, locally in Node, without launching Excel or Numbers. No user data or sample workbooks are part of this branch.

- [Calamine fixtures](https://github.com/tafia/calamine/tree/master/tests) provided six Excel XML workbooks. EMSI_JobChange_UK.xlsx yielded two sheets with 2,440 and 13,330 populated cells. Dates, group separators, RGB fills, widths and three distinct merged ranges survived in the relevant samples. The same issues workbook provided formulas and saved values across XLSX, XLS, XLSB and ODS. The XLSM fixture mixed a regular data sheet with macro and missing sheets.
- Eight usable [Numbers fixtures](https://github.com/masaccio/numbers-parser/tree/f72e75448dfb9a82588004357ede4745e75416c4/tests/data) included test-1, test-2, test-3, test-6, test-formats, test-titles, date_formats and issue-102-v15.1. test-1 produced three tables across two sheets. test-3 included 600 columns. The 15.1 example retained four merges. Dates may carry format codes without display text. Table positions, custom formatting and formula expressions are lossy. An encrypted example and an old bundle sample with no IWA data were rejected.
- Apple's Quick Look can preview both families on this Mac. Embedding an AppKit view in a webview would complicate split geometry, selection, menus and cross-platform behavior. Calamine provides useful Excel capabilities but needs another reader for Numbers. Use one local parser and one Lite view.

## Interaction

Use a standard restorable tab and the existing split, tab history and associated-application actions. Show an A1 grid with sticky headings, resizable columns, selectable ranges and a bottom sheet strip. Keep the document free of a permanent toolbar. Show the selected address and selection statistics. Open workbook Find on demand, with forward and reverse cycling. Preserve the last sheet and viewport. Explain unsupported files in place and offer an explicit external open on local desktops.

## Architecture

Resolve xlsx, xls, xlsm, xlsb, ods and single-file numbers by extension before the binary fallback. Preserve custom default editors, explicit external associations and existing CSV/TSV modes. Lazy-load a worker when a workbook is opened. Reuse the host file probe and ranged reads. Return a sparse typed model with preformatted text and display metadata. Use Lite tabs, actions, menu, keyboard dispatcher, theme tokens and virtualization. Test in headless WebKit and Chromium with real files and deterministic regression cases.

## Review 1 · Data fidelity

The original plan assumed the parser's formatted value was sufficient. In the account fixture A2 arrived as 42490 with no display text. Formatting its date code produces 4/30/16. Use formatted text or format from the supplied code, keep text identifiers, and exclude dates and booleans from numeric summaries. Show saved results, which can be stale. SheetJS synthesizes zero for some XML formulas without a cache. Patch that specific conversion in both module entry points, and test a true zero beside an uncached formula. Label a missing result explicitly when detectable. Do not execute formulas, macros or links.

Skip hidden sheets, hidden rows and columns when marked by the parser. Preserve the original cell coordinates. Present Numbers tables separately, with a note about simplified display. Support ordinary files. Numbers directory packages keep their existing tree behavior. Ignore non-grid sheets and report when no sheet can be shown.

## Review 2 · Large and untrusted files

A small workbook can declare an entire spreadsheet as its used range. The job-change sample declared widths for 16,384 columns on a sheet with eight populated columns and a declared width of nine. Determine extents from cells and merges, never from formatting alone. The existing database grid virtualizes rows but renders every column and assumes SQL types and unmerged cells. Use the shared tab, button, clipboard and menu primitives with a grid that windows both axes. Keep original numeric coordinates even for sparse sheets. Avoid constructing rectangular arrays for aggregates or search.

Check file size before reading. Validate every chunk and stop reads immediately on close. Use a dedicated worker with a timeout, terminate it on success, failure and unmount, and never send workbook HTML to the webview. Bound input, declared ZIP expansion, visible cell count, merge coverage, text and clipboard allocations. Reject unsupported archives and encrypted input. Never silently truncate a financial table to fit a limit. Limits reduce exposure but cannot guarantee a hard memory ceiling inside a third-party parser. No cloud service, runtime downloads or new host permissions.

## Review 3 · Editor integration and release criteria

Keyboard focus, mouse actions and menu dispatch must use the intended pane even when the same path is split. Route the standard Find command as well as the configured shortcut. Escape closes search and returns focus. Reuse the project tree and tab Open In actions. Persist bounded view coordinates with a content fingerprint, never sheet contents, queries or raw paths. Limit selection copy explicitly. Provide keyboard focus, accessible names, compact sheet overflow and localized English and Chinese text.

Release checks cover real XLSX and Numbers inputs end to end, cached and missing results, dates, merges, wide and tall data, keyboard and pointer selection, copy, statistics, cross-sheet find, returning to a sheet, split Markdown, external handoff, error states, cancellation and no eager parser load. Review Islands Light, Dark and narrow views, run the static checks, build with the WebKit target and check the packaged worker. A desktop handoff remains a manual check. The spreadsheet worktree follows the fork's lite branch. It shares the editor's Find routing and leaves the PDF viewer implementation unchanged.

## Review 4 · Integration and data fidelity

The integration review used lite at `e2c163f2a`. Use the active editor tab to route Find, Next and Previous. Two views of one path can have independent queries. Let the IDE handle modified shortcuts such as Find Action. Reveal a result once per navigation so resizing a column after scrolling does not jump back to the last match.

Copy one cell as plain text and ranges as tab-separated values with escaping where needed. Exclude values suppressed by number formats from selection statistics. Preserve a formula's saved empty string as blank. Show a missing result only when no cache is available. Ignore XML hyperlink metadata and bound XML cell records before materializing them. A reader limit must fail the workbook as a whole.

## Implementation notes

The project tree uses the ordinary file editor resolver. Existing external association rules still win, including an explicit list saved with an older version. A workbook changed on disk offers Reload. A changed file opens at the start because view coordinates belong to the old content. Width adjustments are local to the open viewer. At most 48 SHA-256 fingerprints and their coordinates are retained when browser storage and Web Crypto are available.

| Resource      | Preview limit                                                                                             |
| ------------- | --------------------------------------------------------------------------------------------------------- |
| Input         | 16 MiB, read in 1 MiB ranges                                                                              |
| Decompression | 64 MiB of declared ZIP entries and a separate 64 MiB for Numbers IWA                                      |
| Worker        | 20 seconds after reading the input                                                                        |
| Excel XML     | 300,000 cell records across sheets, including hidden cells and formatting records                         |
| Workbook      | 256 sheets, 250,000 visible values, 12 million text and formula characters                                |
| Geometry      | 250,000 rows and 16,384 columns per sheet, 600,000 combined axis entries, 250,000 cells covered by merges |
| Clipboard     | 100,000 cells and 4 million characters per copy                                                           |

The lockfile pins the official SheetJS tarball and the patch digest. The patch changes both entry points. It checks archive sizes, bounds ODS repeats and IWA expansion, rejects failed IWA decodes, and preserves missing formula caches. Recheck both entry points and rerun real-file tests on upgrades. The production bundle includes the SheetJS license. The parser stays in a dedicated worker and loads only when needed.

## Verification

Both WebKit and Chromium opened workbooks from a headless project tree. The test desktop supplied bytes over the existing file commands. It recorded clipboard and external-open requests. The wide Numbers fixture reached WB1 with fewer than 30 grid cells mounted. The employment workbook found 102 occurrences of Edinburgh. Additional checks exercised keyboard and drag selection, column sizing, sheet changes, search in a split with Markdown, reopening and reloading a file, and failure states.

The production worker ran under the desktop content security policy in both engines against 20 real files each. Eighteen yielded worksheets, including just the data sheet of the XLSM fixture with a partial-workbook warning. The two expected rejections were the encrypted and legacy Numbers inputs. The headless checks do not exercise the macOS file association or native clipboard. The remaining desktop check is to copy a small range into a plain-text buffer and use Open in Associated Application on a local spreadsheet.
