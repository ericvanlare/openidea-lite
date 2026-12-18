import { AnnotationEditorType, AnnotationMode, getDocument, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import WorkerPort from "pdfjs-dist/legacy/build/pdf.worker.min.mjs?worker&inline";
import { recall, remember, type Position } from "./position";

export interface View {
  page: number;
  pages: number;
  scale: number;
  fit: boolean;
}

export interface Count {
  current: number;
  total: number;
}

interface Events {
  view: (view: View) => void;
  matches: (count: Count | null) => void;
  failed: () => void;
}

class LocalResources {
  async fetch({ kind, filename }: { kind: string; filename: string }) {
    return (await import("./assets")).resource(kind, filename);
  }
}

// Load the viewer after the matching PDF.js runtime has installed its exports.
export async function openReader(container: HTMLDivElement, bytes: Uint8Array, signal: AbortSignal, events: Events) {
  const { EventBus, FindState, PDFFindController, PDFLinkService, PDFViewer } =
    await import("pdfjs-dist/legacy/web/pdf_viewer.mjs");
  if (signal.aborted) return;
  const port = new WorkerPort();
  const worker = PDFWorker.create({ port });
  port.addEventListener(
    "error",
    () => {
      worker.destroy();
      port.terminate();
      events.failed();
    },
    { once: true, signal },
  );
  const task = getDocument({
    data: bytes,
    worker,
    BinaryDataFactory: LocalResources,
    useWorkerFetch: false,
    enableXfa: false,
    // Downsample oversized scans instead of silently omitting the page image.
    canvasMaxAreaInBytes: 64 * 1024 * 1024,
  });
  signal.addEventListener(
    "abort",
    () => {
      void task
        .destroy()
        .catch(() => {})
        .finally(() => {
          worker.destroy();
          port.terminate();
        });
    },
    { once: true },
  );
  const doc = await task.promise;
  if (signal.aborted) return;

  const eventBus = new EventBus();
  const linkService = new PDFLinkService({ eventBus });
  const findController = new PDFFindController({ linkService, eventBus });
  const options = {
    container,
    eventBus,
    linkService,
    findController,
    abortSignal: signal,
    annotationMode: AnnotationMode.DISABLE,
    annotationEditorMode: AnnotationEditorType.DISABLE,
    enableAutoLinking: false,
    enableSelectionRendering: false,
    maxCanvasPixels: 8 * 1024 * 1024,
  };
  const viewer = new PDFViewer(options);
  linkService.setViewer(viewer);
  linkService.setDocument(doc);

  const id = doc.fingerprints[0];
  const saved = id && recall(id, doc.numPages);
  let last: Position | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    if (last && id) remember(id, last);
  };
  const fit = () => viewer.currentScaleValue === "page-width";
  const notify = () => {
    events.view({ page: viewer.currentPageNumber, pages: doc.numPages, scale: viewer.currentScale, fit: fit() });
  };
  const resize = new ResizeObserver(() => {
    if (container.clientWidth && fit()) viewer.currentScaleValue = "page-width";
    viewer.update();
  });
  signal.addEventListener(
    "abort",
    () => {
      resize.disconnect();
      save();
      viewer.setDocument(null);
      linkService.setDocument(null);
    },
    { once: true },
  );
  eventBus.on(
    "pagesinit",
    () => {
      viewer.currentScaleValue = String(saved ? saved.zoom : "page-width");
      if (saved) {
        viewer.scrollPageIntoView({
          pageNumber: saved.pageNumber,
          destArray: [null, { name: "XYZ" }, saved.left, saved.top, null],
          ignoreDestinationZoom: true,
        });
      }
      resize.observe(container);
      notify();
      viewer.update();
    },
    { signal },
  );
  eventBus.on(
    "updateviewarea",
    ({ location }: { location: Omit<Position, "zoom"> }) => {
      const { pageNumber, top, left } = location;
      last = { pageNumber, top, left, zoom: fit() ? "page-width" : viewer.currentScale };
      clearTimeout(timer);
      timer = setTimeout(save, 350);
      notify();
    },
    { signal },
  );
  eventBus.on(
    "pagerendered",
    ({ error }: { error?: unknown }) => {
      if (error) events.failed();
    },
    { signal },
  );
  eventBus.on("updatefindmatchescount", ({ matchesCount }: { matchesCount: Count }) => events.matches(matchesCount), {
    signal,
  });
  eventBus.on(
    "updatefindcontrolstate",
    ({ matchesCount, state }: { matchesCount: Count; state: number }) => {
      events.matches(state === FindState.PENDING ? null : matchesCount);
    },
    { signal },
  );
  viewer.setDocument(doc);
  void viewer.pagesPromise.catch(events.failed);
  return {
    zoom(step: -1 | 0 | 1) {
      if (!viewer.pagesCount) return;
      if (step === 0) viewer.currentScaleValue = "page-width";
      else viewer.currentScale = Math.max(0.1, Math.min(5, viewer.currentScale * 1.2 ** step));
      notify();
    },
    find(query: string, previous?: boolean) {
      if (!query.trim()) eventBus.dispatch("findbarclose", { source: viewer });
      else
        eventBus.dispatch("find", {
          source: viewer,
          type: previous === undefined ? "" : "again",
          query: query.trim(),
          highlightAll: true,
          findPrevious: !!previous,
          caseSensitive: false,
          entireWord: false,
          matchDiacritics: false,
        });
    },
  };
}

export type Reader = NonNullable<Awaited<ReturnType<typeof openReader>>>;
