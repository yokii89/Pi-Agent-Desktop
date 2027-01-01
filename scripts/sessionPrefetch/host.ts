import assert from "node:assert/strict";
import fs from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import { fileURLToPath } from "node:url";
import type { IpcMainInvokeEvent } from "electron";
import { app, type BrowserWindow, ipcMain, session } from "electron";
import type { SessionStartRequest } from "../../src/shared/ipc";
import { analyzeTrial } from "./analyze.js";
import { prepareFixture } from "./modelFixture.js";
import { runRendererTrial } from "./renderer.js";
import type { ResourceSample, TraceEvent, TrialConfig, TrialResult } from "./types";

const config = JSON.parse(
  fs.readFileSync(process.env.PIDESK_PREFETCH_CONFIG as string, "utf8"),
) as TrialConfig;
const require = createRequire(import.meta.url);
const hostDirectory = fileURLToPath(new URL(".", import.meta.url));
const main = (file: string) => path.join(config.root, "dist/main", file);
// Resolve the real application's assets while the disposable host owns process startup.
app.getAppPath = () => config.root;
app.setPath("userData", config.profile);
const trace: TraceEvent[] = [];
const resources: ResourceSample[] = [];
let sampling: ReturnType<typeof setInterval> | undefined;
let activeWindow: BrowserWindow | null = null;
const record = (event: Omit<TraceEvent, "trialId" | "mainMs"> & { mainMs?: number }) => {
  trace.push({ trialId: config.id, mainMs: performance.now(), ...event });
};
let api: typeof import("../../src/main/session/piSession");
let coordinator: typeof import("../../src/main/session/runtimeCoordinator");
function sample(label: string) {
  if (!api) return;
  const collectionStart = performance.now();
  const processes = app.getAppMetrics();
  const runtimes = api.listLiveSessions().flatMap((sessionId) => {
    const pid = api.getSessionPid(sessionId);
    const process = processes.find((row) => row.pid === pid);
    return pid
      ? [
          {
            sessionId,
            pid,
            workingSetMiB: (process?.memory.workingSetSize ?? 0) / 1024,
            privateMiB: (process?.memory.privateBytes ?? 0) / 1024,
          },
        ]
      : [];
  });
  resources.push({
    mainMs: performance.now(),
    collectionMs: performance.now() - collectionStart,
    label,
    processes: processes.length,
    workingSetMiB: processes.reduce((sum, row) => sum + row.memory.workingSetSize / 1024, 0),
    privateMiB: processes.reduce((sum, row) => sum + (row.memory.privateBytes ?? 0) / 1024, 0),
    runtimes,
  });
}
const result: TrialResult = {
  config: {
    id: config.id,
    round: config.round,
    scenario: config.scenario,
    enabled: config.enabled,
    dwellMs: config.dwellMs,
    thinking: config.thinking,
  },
  status: "failed",
  environment: {
    electron: process.versions.electron ?? "",
    chromium: process.versions.chrome ?? "",
    node: process.version,
  },
  trace,
  resources,
  server: { requests: 0, historyVerified: false, timings: {} },
};
const save = () =>
  fs.writeFileSync(
    path.join(config.directory, "result.json"),
    `${JSON.stringify(result, null, 2)}\n`,
  );
const deadline = setTimeout(() => {
  result.error = "Trial timeout";
  save();
  app.exit(1);
}, 45000);
// Electron waits for ESM evaluation. Prepare files before ready, then let the real entry register schemes.
const fixture = await prepareFixture(config);
result.server = fixture.observation;

async function run() {
  app.whenReady().then(() => {
    session.defaultSession.registerPreloadScript({
      type: "frame",
      filePath: path.join(hostDirectory, "preload.js"),
    });
    const trusted = (event: IpcMainInvokeEvent) => {
      assert.ok(
        activeWindow &&
          event.sender === activeWindow.webContents &&
          event.senderFrame === event.sender.mainFrame,
      );
      return activeWindow;
    };
    ipcMain.handle("prefetch-bench:clock", () => performance.now());
    ipcMain.handle("prefetch-bench:click", (event, x: number, y: number) => {
      const win = trusted(event);
      win.webContents.sendInputEvent({
        type: "mouseDown",
        x: Math.round(x),
        y: Math.round(y),
        button: "left",
        clickCount: 1,
      });
      win.webContents.sendInputEvent({
        type: "mouseUp",
        x: Math.round(x),
        y: Math.round(y),
        button: "left",
        clickCount: 1,
      });
    });
    ipcMain.handle("prefetch-bench:type", (event, text: string) => {
      assert.equal(text, `PREFETCH_BENCH:${config.id}`);
      return trusted(event).webContents.insertText(text);
    });
    ipcMain.on("prefetch-bench:mark", (event, stage: string, rendererMs: number) => {
      if (event.sender !== activeWindow?.webContents) return;
      record({ stage: `renderer:${stage}`, rendererMs });
      if (stage === "open" || stage === "send") sample(stage);
    });
  });
  // Wrap only the real start/prompt handlers to retain admission, ready barriers, and normal send behavior.
  const register = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    register(
      channel,
      channel === "pidesk:session:start" || channel === "pidesk:session:prompt"
        ? (event, req: SessionStartRequest) => {
            const prior = coordinator
              .listRuntimeSnapshots(true)
              .find(
                (row) =>
                  row.sessionId === req?.sessionId ||
                  (!!req?.sessionFile && row.sessionFile === req.sessionFile),
              );
            record({
              stage: channel.endsWith(":start") ? "start-ipc" : "prompt-ipc",
              sessionId: req?.sessionId,
              state: prior?.state ?? "cold",
              createdBy: prior?.createdBy,
            });
            return listener(event, req);
          }
        : listener,
    );
  const diagnostics: typeof import("../../src/main/session/prefetchDiagnostics") = require(
    main("session/prefetchDiagnostics.js"),
  );
  diagnostics.subscribePrefetchDiagnostics((event) => {
    record(event);
  });
  api = require(main("session/piSession.js"));
  coordinator = require(main("session/runtimeCoordinator.js"));
  const activity: typeof import("../../src/main/session/sessionActivity") = require(
    main("session/sessionActivity.js"),
  );
  activity.subscribeSessionActivity((event) => {
    if (event.kind === "accepted")
      record({
        stage: "accepted",
        sessionId: event.sessionId,
        inputId: event.inputId,
        disposition: event.disposition,
      });
    if (event.kind === "settled") record({ stage: "settled", sessionId: event.sessionId });
  });
  const windowReady = new Promise<BrowserWindow>((resolve) =>
    app.once("browser-window-created", (_event, win) => {
      activeWindow = win;
      win.webContents.once("did-finish-load", () => resolve(win));
    }),
  );
  require(main("index.js"));
  const win = await windowReady;
  win.show();
  win.focus();
  const visibleDeadline = performance.now() + 3000;
  while (!win.isVisible() && performance.now() < visibleDeadline) await delay(10);
  assert.ok(!win.isMinimized() && win.isVisible());
  sampling = setInterval(() => sample("interval"), 100);
  sample("loaded");
  result.renderer = await win.webContents.executeJavaScript(
    `(${runRendererTrial.toString()})(${JSON.stringify(config)})`,
    true,
  );
  sample("complete");
  // No screenshot IPC in timed frames; capture the completed real application as independent evidence.
  fs.writeFileSync(
    path.join(config.directory, "complete.png"),
    (await win.webContents.capturePage()).toPNG(),
  );
  analyzeTrial(result);
  result.status = "passed";
  fixture.server.closeAllConnections();
  fixture.server.close();
}

void run()
  .catch(async (error: unknown) => {
    result.error = error instanceof Error ? error.stack : String(error);
    if (activeWindow && !activeWindow.isDestroyed()) {
      const screenshot = await activeWindow.webContents.capturePage().catch(() => null);
      if (screenshot)
        fs.writeFileSync(path.join(config.directory, "failure.png"), screenshot.toPNG());
      const body = await activeWindow.webContents
        .executeJavaScript("document.body.innerText")
        .catch(() => "");
      fs.writeFileSync(path.join(config.directory, "failure.txt"), String(body));
    }
  })
  .finally(async () => {
    clearTimeout(deadline);
    clearInterval(sampling);
    save();
    if (api) {
      const ids = api.listLiveSessions();
      ids.forEach(api.disposeSession);
      await Promise.all(ids.map(api.waitForSessionDisposal));
    }
    app.exit(result.status === "passed" ? 0 : 1);
  });
