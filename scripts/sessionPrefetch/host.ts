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
  fs.readFileSync(process.env.PIDESK_STARTUP_CONFIG as string, "utf8"),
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
    mode: config.mode,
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
  renderer: [],
  server: { requests: 0, historyVerified: false, modes: [], turns: [], timings: {} },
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
}, 75000);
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
    ipcMain.handle("startup-check:clock", () => performance.now());
    ipcMain.handle("startup-check:click", (event, x: number, y: number) => {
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
    ipcMain.handle("startup-check:type", (event, text: string) => {
      assert.ok(
        text === "/" ||
          text === `SESSION_STARTUP:${config.id}:cold` ||
          text === `SESSION_STARTUP:${config.id}:reuse`,
      );
      return trusted(event).webContents.insertText(text);
    });
    ipcMain.handle("startup-check:clear", (event) => {
      const contents = trusted(event).webContents;
      contents.sendInputEvent({ type: "keyDown", keyCode: "A", modifiers: ["control"] });
      contents.sendInputEvent({ type: "keyUp", keyCode: "A", modifiers: ["control"] });
      contents.sendInputEvent({ type: "keyDown", keyCode: "Backspace" });
      contents.sendInputEvent({ type: "keyUp", keyCode: "Backspace" });
    });
    let reusedPid: number | null = null;
    ipcMain.handle("startup-check:check", (event, stage: string) => {
      trusted(event);
      assert.match(
        stage,
        /^(cold|reuse):(initial|navigation|opened|menu|modes|dwell|before-send)$/,
      );
      const ids = api.listLiveSessions();
      sample(stage);
      if (stage.startsWith("cold:")) {
        assert.deepEqual(ids, [], `Browsing or mode selection created a Runtime: ${stage}`);
      } else {
        assert.equal(ids.length, 1);
        const pid = api.getSessionPid(ids[0]);
        assert.ok(pid);
        if (reusedPid === null) reusedPid = pid;
        assert.equal(pid, reusedPid, "Navigation replaced the existing Runtime");
      }
    });
    ipcMain.on("startup-check:mark", (event, stage: string, rendererMs: number) => {
      if (event.sender !== activeWindow?.webContents) return;
      record({ stage: `renderer:${stage}`, rendererMs });
    });
  });
  // Wrap only the real start/prompt handlers to retain admission, ready barriers, and normal send behavior.
  const register = ipcMain.handle.bind(ipcMain);
  ipcMain.handle = (channel, listener) =>
    register(
      channel,
      channel === "pidesk:session:start" || channel === "pidesk:session:prompt"
        ? async (event, req: SessionStartRequest) => {
            const prior = coordinator
              .listRuntimeSnapshots()
              .find(
                (row) =>
                  row.sessionId === req?.sessionId ||
                  (!!req?.sessionFile && row.sessionFile === req.sessionFile),
              );
            const isStart = channel.endsWith(":start");
            let planActive: boolean | undefined;
            if (!isStart) {
              assert.ok(req.sessionId);
              const catalog: typeof import("../../src/main/extension/contributionCatalog") = require(
                main("extension/contributionCatalog.js"),
              );
              const views: typeof import("../../src/main/view/viewHost") = require(
                main("view/viewHost.js"),
              );
              const plan = catalog
                .getCatalogSnapshot(prior?.cwd)
                .entries.find(
                  (entry) => entry.packageId === "pidesk-plan" && entry.placement === "access-mode",
                );
              assert.ok(plan);
              const viewId = views.getContributionViewId(req.sessionId, plan.key);
              assert.ok(viewId, "Missing live plan mode before prompt admission");
              planActive = views.getViewModeState(viewId)?.active;
              assert.equal(
                planActive,
                config.mode === "plan",
                "Prompt arrived before selected mode was confirmed",
              );
              assert.ok(views.areSessionAccessModesConfirmed(req.sessionId, [plan.key]));
            }
            record({
              stage: isStart ? "start-ipc" : "prompt-ipc",
              planActive,
              sessionId: req?.sessionId,
              state: prior?.state ?? "cold",
              createdBy: prior?.createdBy,
            });
            const response: unknown = await listener(event, req);
            if (isStart) {
              const live = coordinator.listLiveSessionSnapshots();
              assert.equal(live.length, 1);
              record({
                stage: "start-ready",
                sessionId: live[0].sessionId,
                state: live[0].state,
                createdBy: live[0].createdBy,
              });
            }
            return response;
          }
        : listener,
    );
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
  for (const turn of ["cold", "reuse"] as const) {
    const renderer = await win.webContents.executeJavaScript(
      `(${runRendererTrial.toString()})(${JSON.stringify({ ...config, turn })})`,
      true,
    );
    result.renderer.push(renderer);
    sample(`complete-${turn}`);
    fs.writeFileSync(
      path.join(config.directory, `complete-${turn}.png`),
      (await win.webContents.capturePage()).toPNG(),
    );
    const history: typeof import("../../src/main/session/sessionHistory") = require(
      main("session/sessionHistory.js"),
    );
    const liveHistory = await Promise.all(
      api.listLiveSessions().map(async (sessionId) => {
        const file = api.getLiveSessionFile(sessionId);
        return {
          sessionId,
          file,
          exists: file !== null && fs.existsSync(file),
          metadata: file ? await history.getSessionMeta(file) : null,
        };
      }),
    );
    fs.writeFileSync(
      path.join(config.directory, `history-${turn}.json`),
      JSON.stringify({ live: liveHistory, listed: await history.listAllSessions() }, null, 2),
    );
  }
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
    if (api) {
      const ids = api.listLiveSessions();
      const runtimePids = ids.flatMap((id) => {
        const pid = api.getSessionPid(id);
        return pid ? [pid] : [];
      });
      result.cleanup = { runtimePids, remainingSessions: ids.length, completed: false };
      ids.forEach(api.disposeSession);
      await Promise.all(ids.map(api.waitForSessionDisposal));
      result.cleanup.remainingSessions = api.listLiveSessions().length;
      const processesGone = () =>
        runtimePids.every((pid) => {
          try {
            process.kill(pid, 0);
            return false;
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code === "ESRCH") return true;
            throw error;
          }
        });
      // Chromium's exit event can precede the final Windows process-handle release.
      const cleanupDeadline = performance.now() + 3000;
      while (!processesGone() && performance.now() < cleanupDeadline) await delay(25);
      result.cleanup.completed = result.cleanup.remainingSessions === 0 && processesGone();
      if (!result.cleanup.completed) {
        result.status = "failed";
        result.error = `${result.error ? `${result.error}\n` : ""}Runtime cleanup did not finish`;
      }
    }
    fixture.server.closeAllConnections();
    fixture.server.close();
    save();
    app.once("will-quit", () => app.exit(result.status === "passed" ? 0 : 1));
    app.quit();
  });
