import "./compat";
import { AnnotationEditorType, AnnotationMode, getDocument, PDFWorker } from "pdfjs-dist/legacy/build/pdf.mjs";
import WorkerPort from "./worker.ts?worker&inline";
import { recall, remember, type Position } from "./position";

export interface View {
  page: number;
  pages: number;
  scale: number;
  fit: boolean;
  width: number;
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
  // A tab can close before the viewer attaches.
  let detach = () => {};
  let sizingPages: Promise<void> | undefined;
  const destroy = () => {
    detach();
    void task
      .destroy()
      .catch(() => {})
      .finally(() => {
        worker.destroy();
        port.terminate();
      });
  };
  signal.addEventListener(
    "abort",
    () => {
      // A restored page can be requested even before the first paint.
      // Let outstanding measurements settle before detaching their views.
      // Bound the wait for slow or broken documents.
      if (sizingPages) {
        void Promise.race([sizingPages, new Promise((resolve) => setTimeout(resolve, 250))]).then(destroy, destroy);
      } else destroy();
    },
    { once: true },
  );
  const doc = await task.promise;
  if (signal.aborted) return;
  // PDFViewer resets its page promises on detach. Resolve the cached first
  // page here so a quick close can't reject a new, unobserved promise.
  await doc.getPage(1);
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
  const saved = id ? recall(id, doc.numPages) : undefined;
  // PDF.js uses the first page's dimensions as placeholders until pagesloaded.
  // Don't overwrite the saved coordinates with a provisional scroll position.
  let restoring = !!saved && saved.pageNumber > 1;
  const interruptRestore = () => {
    restoring = false;
  };
  if (restoring) {
    for (const type of ["wheel", "pointerdown", "keydown"]) {
      container.addEventListener(type, interruptRestore, { signal, once: true, passive: true });
    }
  }
  function restore(pos: Position) {
    viewer.scrollPageIntoView({
      pageNumber: pos.pageNumber,
      destArray: [null, { name: "XYZ" }, pos.left, pos.top, null],
      ignoreDestinationZoom: true,
      allowNegativeOffset: true,
    });
  }
  let last: Position | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const save = () => {
    clearTimeout(timer);
    if (!restoring && last && id) remember(id, last);
  };
  const fit = () => viewer.currentScaleValue === "page-width";
  const notify = () => {
    events.view({
      page: viewer.currentPageNumber,
      pages: doc.numPages,
      scale: viewer.currentScale,
      fit: fit(),
      width: container.clientWidth,
    });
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
    },
    { once: true },
  );
  eventBus.on(
    "pagesinit",
    () => {
      viewer.currentScaleValue = String(saved ? saved.zoom : "page-width");
      if (saved) restore(saved);
      resize.observe(container);
      notify();
      viewer.update();
    },
    { signal },
  );
  eventBus.on(
    "pagesloaded",
    () => {
      if (!restoring || !saved) return;
      restoring = false;
      if (!viewer.hasEqualPageSizes) {
        if (saved.zoom === "page-width") {
          viewer.currentPageNumber = saved.pageNumber;
          viewer.currentScaleValue = "page-width";
        }
        restore(saved);
        viewer.update();
      }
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
  detach = () => {
    viewer.setDocument(null);
    linkService.setDocument(null);
  };
  viewer.setDocument(doc);
  const pages: Promise<void> = viewer.pagesPromise;
  sizingPages = pages;
  void pages.then(() => {
    sizingPages = undefined;
  }, events.failed);
  return {
    goToPage(page: number) {
      if (!Number.isInteger(page) || page < 1 || page > viewer.pagesCount) return;
      interruptRestore();
      viewer.currentPageNumber = page;
      // The width preset is relative to the selected page, which may be a different size.
      if (fit()) {
        viewer.currentScaleValue = "page-width";
        viewer.currentPageNumber = page;
      }
      viewer.update();
      notify();
    },
    zoom(value: "in" | "out" | "fit" | number) {
      if (!viewer.pagesCount) return;
      interruptRestore();
      if (value === "fit") viewer.currentScaleValue = "page-width";
      else {
        const scale = typeof value === "number" ? value : viewer.currentScale * 1.2 ** (value === "in" ? 1 : -1);
        viewer.currentScale = Math.max(0.1, Math.min(5, scale));
      }
      viewer.update();
      notify();
    },
    find(query: string, previous?: boolean) {
      interruptRestore();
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
