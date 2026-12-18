// PDF.js's legacy bundle still calls these newer APIs in the viewer and worker.
// Install the missing statics only when opening a PDF on an older WebKit.
if (!("withResolvers" in Promise)) {
  Object.defineProperty(Promise, "withResolvers", {
    configurable: true,
    writable: true,
    value: function <T>(this: PromiseConstructor) {
      let resolve!: (value: T | PromiseLike<T>) => void;
      let reject!: (reason?: unknown) => void;
      const promise = new this<T>((res, rej) => {
        resolve = res;
        reject = rej;
      });
      return { promise, resolve, reject };
    },
  });
}

if (!("any" in AbortSignal)) {
  Object.defineProperty(AbortSignal, "any", {
    configurable: true,
    writable: true,
    value(signals: Iterable<AbortSignal>) {
      const controller = new AbortController();
      for (const signal of signals) {
        if (signal.aborted) {
          controller.abort(signal.reason);
          break;
        }
        signal.addEventListener("abort", () => controller.abort(signal.reason), {
          once: true,
          signal: controller.signal,
        });
      }
      return controller.signal;
    },
  });
}
