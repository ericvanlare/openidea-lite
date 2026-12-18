# LITE-014 · Read more file types beside Markdown

**Parked** · [Roadmap](../ROADMAP.md#parked) · [PDF reader](LITE-012-pdf-reader.md)

Keep a Markdown note open while browsing a folder of reference material. Open a file beside the note, find a passage and copy it into the draft. Give priority to formats that frequently interrupt this workflow by opening another app.

Lite already handles PDFs, common images, audio and video, CSV and TSV tables, HTML previews and Mermaid diagrams in Markdown. Spreadsheet reading is a separate effort (LITE-013). Revisit these ideas after trying that reader alongside real notes. No milestone is assigned.

## Suggested order

Evaluate Word and Pages together first, then presentations. The remaining order can change based on which files people actually open alongside notes.

| Priority | Files                                                | What a reader should make easy                                                       |
| -------- | ---------------------------------------------------- | ------------------------------------------------------------------------------------ |
| 1        | Word (`.docx`, `.doc`)                               | Find and quote a clause in a contract or a paragraph in a report, proposal or draft. |
| 2        | Pages (`.pages`)                                     | Compare a Pages draft with a Word document without leaving Lite.                     |
| 3        | PowerPoint and Keynote (`.pptx`, `.key`)             | Step through a deck while taking notes, then return to the last slide.               |
| 4        | Photos and scans (`.heic`, `.heif`, `.tiff`, `.tif`) | View phone photos and scanned pages in the existing image viewer.                    |
| 5        | Rich text and OpenDocument (`.rtf`, `.rtfd`, `.odt`) | Read formatted text and copy passages into a draft.                                  |
| 6        | Saved email (`.eml`, `.msg`)                         | Review correspondence filed alongside related documents.                             |
| 7        | E-books (`.epub`)                                    | Search a book and resume reading while collecting research notes.                    |
| 8        | Diagrams (`.drawio`, `.excalidraw`, `.mmd`)          | Inspect a drawing or standalone Mermaid diagram beside a plan.                       |

## Shared reading experience

Follow the PDF reader’s conventions.

- Open files read-only by default in ordinary tabs. Let each split pane keep its own position and zoom, and restore them on return.
- Use the tab row and context menus instead of adding a permanent toolbar. Support ⌘F, selection and copying where the content allows.
- Respect explicit file associations and keep **Open In** available for editing in the associated app.

## Copy as Markdown

Copy a passage from Word or a PDF with useful formatting, or copy a range of spreadsheet cells as a Markdown table. Offer to include a link to the source file relative to the note. For example, a pasted table could end with `[Source workbook](../data/survey.xlsx)`.

## Other ideas to investigate

- **Browse ZIP files in the Project tree.** Check how far Lite’s existing archive support goes. Aim to expand an archive like a folder and open PDFs, images and documents inside it without extracting the archive first.
- **Quick Look on macOS.** Explore whether the system preview can cover less common formats while preserving tab behaviour, split layout and keyboard focus. Test text selection, search and copying before deciding which formats need a dedicated reader.
