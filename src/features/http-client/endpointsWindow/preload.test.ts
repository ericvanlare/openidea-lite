import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { Settings } from "@/bindings";
import * as ipc from "@/platform/ipc";
import { commands, emitLocalIdeEvent } from "@/platform/ipc";
import * as remote from "@/platform/remote";
import * as web from "@/platform/webBridge";
import { deferred } from "@/test/deferred";
import { useProject } from "@/platform/project";
import { endpointsChanged, notifyBuildSynced, registerEndpointProvider } from "@/workbench/contributions";
import { registerAspnetEndpointProvider } from "../aspnet/routeIndex";
import { registerJaxrsEndpointProvider } from "../jaxrs/routeIndex";
import { registerPhpEndpointProvider } from "../php/routeIndex";
import { registerPythonEndpointProvider } from "../python/routeIndex";
import { registerSpringEndpointProvider } from "../spring/routeIndex";
import { installEndpointsStore, refreshEndpoints, useEndpoints } from "./store";

const project = (root: string, trusted = true) => ({ root, name: "app", trusted, settings: {}, isGit: false });
const index = (indexing: boolean, files = 10) => emitLocalIdeEvent({ type: "indexState", indexing, files, symbols: 0 });
const routes = () => useEndpoints.getState().endpoints.map((e) => e.path);
const disposers: (() => void)[] = [];

describe("idle endpoint preload", () => {
  const scan = vi.fn(async () => []);
  const idle = vi.fn<(callback: () => void) => number>();
  const cancel = vi.fn();

  beforeEach(() => {
    const previous = useProject.getState().settings;
    disposers.push(() => useProject.setState({ settings: previous }));
    vi.useFakeTimers();
    vi.stubGlobal("requestIdleCallback", idle.mockReturnValue(7));
    vi.stubGlobal("cancelIdleCallback", cancel);
    useProject.setState({ project: project("/p") });
  });

  afterEach(() => {
    for (const dispose of disposers.splice(0).reverse()) dispose();
    useProject.setState({ project: null, opening: false });
    useEndpoints.setState(useEndpoints.getInitialState());
    vi.clearAllMocks();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    vi.useRealTimers();
  });

  function install() {
    disposers.push(registerEndpointProvider({ id: "http.test", endpoints: scan }), installEndpointsStore());
  }

  function setIndexing(backgroundIndexing: boolean) {
    useProject.setState({ settings: { lite: { backgroundIndexing } } as Settings });
  }

  it("keeps Lite endpoint scans on demand without subscribing to the filename index", async () => {
    setIndexing(false);
    const listen = vi.spyOn(ipc, "onIdeEvent");
    install();
    expect(listen).not.toHaveBeenCalledWith("indexState", expect.any(Function));
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    expect(scan).not.toHaveBeenCalled();
    await refreshEndpoints();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/p");
  });

  it("resumes canceled work once and stays warm across settings changes", async () => {
    install();
    index(false);
    await vi.runAllTimersAsync();
    const callback = idle.mock.lastCall![0];
    setIndexing(false);
    expect(cancel).toHaveBeenCalledWith(7);
    setIndexing(true);
    callback();
    expect(scan).not.toHaveBeenCalled();
    index(false);
    setIndexing(true);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/p");
    setIndexing(false);
    setIndexing(true);
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).toHaveBeenCalledTimes(2);
  });

  it.each(["project", "trust"])("resets warmth on a %s change while disabled", async (change) => {
    install();
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    setIndexing(false);
    if (change === "trust") useProject.setState({ project: project("/p", false) });
    const root = change === "trust" ? "/p" : "/other";
    useProject.setState({ project: project(root) });
    setIndexing(true);
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).toHaveBeenCalledTimes(2);
    idle.mock.lastCall![0]();
    expect(scan.mock.calls).toEqual([["/p"], [root]]);
  });

  it("ignores pending index status after disabling and disposing preload", async () => {
    install();
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const pending = deferred<void>();
    const status = vi.spyOn(commands, "indexStatus").mockImplementation(async () => {
      await pending.promise;
      return { status: "ok", data: { indexing: false, files: 10, symbols: 0 } };
    });
    useProject.setState({ project: project("/next") });
    await vi.runAllTimersAsync();
    expect(status).toHaveBeenCalledTimes(1);
    setIndexing(false);
    pending.resolve();
    await vi.runAllTimersAsync();
    disposers.pop()!();
    setIndexing(true);
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    expect(status).toHaveBeenCalledTimes(1);
  });

  it.each(["remote", "web"])("skips %s preload at scheduling and dispatch", async (kind) => {
    const active = kind === "remote" ? vi.spyOn(remote, "isRemoteWindow") : vi.spyOn(web, "isWebMode");
    active.mockReturnValue(true);
    install();
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    active.mockReturnValue(false);
    index(false);
    await vi.runAllTimersAsync();
    active.mockReturnValue(true);
    idle.mock.lastCall![0]();
    expect(scan).not.toHaveBeenCalled();
  });

  it("waits for the index and an idle turn, then warms once without opening or refreshing the panel", async () => {
    install();
    index(false, 0);
    await vi.runAllTimersAsync();
    index(true);
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    index(false);
    index(false);
    expect(idle).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(idle).toHaveBeenCalledTimes(1);
    expect(scan).not.toHaveBeenCalled();
    idle.mock.calls[0]![0]();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/p");
    endpointsChanged();
    index(true);
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).toHaveBeenCalledTimes(1);
    expect(useEndpoints.getState()).toEqual(useEndpoints.getInitialState());
  });

  it.each([
    ["reindex", () => index(true)],
    ["project switch", () => useProject.setState({ project: project("/b") })],
    ["project close", () => useProject.setState({ project: null })],
    ["trust revocation", () => useProject.setState({ project: project("/p", false) })],
    ["disposal", () => disposers.pop()!()],
  ] as const)("cancels a queued callback on %s", async (_, invalidate) => {
    install();
    index(false);
    await vi.runAllTimersAsync();
    const callback = idle.mock.lastCall![0];
    invalidate();
    expect(cancel).toHaveBeenCalledWith(7);
    callback();
    expect(scan).not.toHaveBeenCalled();
  });

  it("skips untrusted projects and yields to a window opened before the callback", async () => {
    useProject.setState({ project: project("/p", false) });
    install();
    index(false);
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    useProject.setState({ project: project("/p") });
    index(false);
    await vi.runAllTimersAsync();
    await refreshEndpoints();
    idle.mock.lastCall![0]();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/p");
  });

  it("handles an index that finished during open and falls back to a timer without requestIdleCallback", async () => {
    vi.stubGlobal("requestIdleCallback", undefined);
    useProject.setState({ project: null, opening: true });
    install();
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    const status = vi.spyOn(commands, "indexStatus").mockResolvedValue({
      status: "ok",
      data: { indexing: false, files: 2, symbols: 0 },
    });
    index(false);
    useProject.setState({ project: project("/small") });
    await vi.runAllTimersAsync();
    expect(scan).not.toHaveBeenCalled();
    useProject.setState({ opening: false });
    expect(status).not.toHaveBeenCalled();
    await vi.runAllTimersAsync();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/small");
  });

  it("ignores an old status reply if indexing restarted and waits for the next completion", async () => {
    install();
    vi.stubGlobal("__TAURI_INTERNALS__", {});
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    const status = vi.spyOn(commands, "indexStatus").mockImplementation(async () => {
      await gate;
      return { status: "ok", data: { indexing: false, files: 10, symbols: 0 } };
    });
    useProject.setState({ project: project("/next") });
    await vi.runAllTimersAsync();
    expect(status).toHaveBeenCalledTimes(1);
    index(true);
    release();
    await vi.runAllTimersAsync();
    expect(idle).not.toHaveBeenCalled();
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    expect(scan).toHaveBeenCalledExactlyOnceWith("/next");
  });

  it("retries a failed background scan when the window opens", async () => {
    const php = vi
      .spyOn(commands, "phpRouteSources")
      .mockRejectedValueOnce(new Error("busy"))
      .mockResolvedValue({
        status: "ok",
        data: [{ path: "/p/routes/web.php", text: "<?php\nRoute::get('/blog', [BlogController::class, 'index']);" }],
      });
    disposers.push(registerPhpEndpointProvider(), installEndpointsStore());
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    await vi.runAllTimersAsync();
    expect(useEndpoints.getState()).toEqual(useEndpoints.getInitialState());
    await refreshEndpoints();
    expect(php).toHaveBeenCalledTimes(2);
    expect(routes()).toEqual(["/blog"]);
  });

  it("reads the new jar prefix if a sync finishes between preload and first open", async () => {
    const java = vi.spyOn(commands, "springRouteSources").mockResolvedValue({
      status: "ok",
      data: [
        {
          path: "/p/Api.java",
          text: 'import com.lib.ApiPaths;\n@RestController @RequestMapping(ApiPaths.BASE) class Api { @GetMapping("/list") String list() {} }',
        },
      ],
    });
    vi.spyOn(commands, "findFilesNamed").mockResolvedValue({ status: "ok", data: [] });
    const jar = vi.spyOn(commands, "javaLibraryConstants");
    const prefix = (base: string) => ({
      status: "ok" as const,
      data: `package com.lib; public interface ApiPaths { String BASE = "${base}"; }`,
    });
    jar.mockResolvedValue(prefix("/v1"));
    disposers.push(registerSpringEndpointProvider(), installEndpointsStore());
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    await vi.runAllTimersAsync();
    expect(jar).toHaveBeenCalledExactlyOnceWith("com.lib.ApiPaths");
    jar.mockResolvedValue(prefix("/v2"));
    notifyBuildSynced("maven", true);
    await vi.runAllTimersAsync();
    expect(jar).toHaveBeenCalledTimes(1);
    await refreshEndpoints();
    expect(routes()).toEqual(["/v2/list"]);
    expect(java).toHaveBeenCalledTimes(1);
  });

  it("drops warmed files when a project closes, even if the next open is at the same path", async () => {
    const scans = (["pythonRouteSources", "phpRouteSources", "aspnetRouteSources"] as const).map((name) =>
      vi.spyOn(commands, name).mockResolvedValue({ status: "ok", data: [] }),
    );
    disposers.push(
      registerPythonEndpointProvider(),
      registerPhpEndpointProvider(),
      registerAspnetEndpointProvider(),
      installEndpointsStore(),
    );
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    await vi.runAllTimersAsync();
    useProject.setState({ project: null });
    useProject.setState({ project: project("/p") });
    await refreshEndpoints();
    for (const command of scans) expect(command).toHaveBeenCalledTimes(2);
  });

  it("shares the five built-in providers' scans with the first open and leaves plugins on demand", async () => {
    const java = vi.spyOn(commands, "springRouteSources").mockResolvedValue({
      status: "ok",
      data: [
        { path: "/p/Api.java", text: '@RestController class Api { @GetMapping("/spring") String list() {} }' },
        {
          path: "/p/Orders.java",
          text: 'import jakarta.ws.rs.*;\n@Path("/orders") class Orders { @GET String list() {} }',
        },
      ],
    });
    vi.spyOn(commands, "fsReadTexts").mockImplementation(async (paths) => ({
      status: "ok",
      data: paths.map(() => null),
    }));
    const python = vi.spyOn(commands, "pythonRouteSources").mockResolvedValue({
      status: "ok",
      data: [
        {
          path: "/p/main.py",
          text: 'from fastapi import FastAPI\napp = FastAPI()\n@app.get("/items")\ndef items(): ...',
        },
      ],
    });
    const php = vi.spyOn(commands, "phpRouteSources").mockResolvedValue({
      status: "ok",
      data: [{ path: "/p/routes/web.php", text: "<?php\nRoute::get('/blog', [BlogController::class, 'index']);" }],
    });
    const aspnet = vi.spyOn(commands, "aspnetRouteSources").mockResolvedValue({
      status: "ok",
      data: [{ path: "/p/Program.cs", text: 'var app = builder.Build();\napp.MapGet("/health", () => 1);' }],
    });
    const plugin = vi.fn(async () => []);
    disposers.push(
      registerSpringEndpointProvider(),
      registerJaxrsEndpointProvider(),
      registerPythonEndpointProvider(),
      registerPhpEndpointProvider(),
      registerAspnetEndpointProvider(),
      registerEndpointProvider({ id: "plugin:example", endpoints: plugin }),
      installEndpointsStore(),
    );
    index(false);
    await vi.runAllTimersAsync();
    idle.mock.lastCall![0]();
    expect(plugin).not.toHaveBeenCalled();
    for (const command of [java, python, php, aspnet]) expect(command).toHaveBeenCalledTimes(1);
    await refreshEndpoints();
    expect(plugin).toHaveBeenCalledTimes(1);
    expect(routes()).toEqual(["/spring", "/orders", "/items", "/blog", "/health"]);
    for (const command of [java, python, php, aspnet]) expect(command).toHaveBeenCalledTimes(1);
  });
});
