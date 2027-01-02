import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow, powerMonitor, screen } from "electron";
import type { ComputerHelperClient } from "../../src/main/computer/helperClient";
import type { ComputerAction, ComputerActionStep } from "../../src/shared/computer/actions";
import type { ComputerEvent, ComputerObservation } from "../../src/shared/computer/protocol";
import type { ComputerTaskSnapshot } from "../../src/shared/computer/tasks";

interface Display {
  bounds: number[];
  work: number[];
  primary: boolean;
}
interface FixtureEvent {
  event: string;
  id?: number;
  kind?: string;
  injected?: boolean;
  stage?: number;
  atMs: number;
  pid?: number;
  displays?: Display[];
  bounds?: number[];
  dpi?: number;
  shiftDown?: boolean;
  pointerCount?: number;
  buttonCount?: number;
  down?: boolean;
}
interface CaseResult {
  id: string;
  status: "passed" | "failed" | "pending" | "unavailable";
  details: unknown;
}
const root = process.env.PIDESK_MATRIX_ROOT;
const report = process.env.PIDESK_MATRIX_REPORT;
const temp = process.env.PIDESK_MATRIX_TEMP;
assert.ok(root && report && temp);
const interactive = process.env.PIDESK_MATRIX_INTERACTIVE === "1";
app.setPath("userData", path.join(temp, "userData"));
app.commandLine.appendSwitch("lang", "en-US");
app.on("window-all-closed", () => {});

async function main() {
  assert.ok(root && report);
  const mainPath = (file: string) => path.join(root, "dist/main", `${file}.js`);
  const fixtureExe = path.join(
    root,
    "native/computer-windows/target/release/pidesk-computer-fixture.exe",
  );
  const fixture = spawn(fixtureExe, ["--matrix", ...(interactive ? ["--allow-lock"] : [])], {
    windowsHide: true,
    stdio: ["pipe", "pipe", "pipe"],
  });
  fixture.stderr.resume();
  fixture.stdin.on("error", () => {});
  let fixtureError = "";
  fixture.once("error", () => {
    fixtureError = "FIXTURE_UNAVAILABLE";
  });
  const native: FixtureEvent[] = [];
  let buffer = "";
  fixture.stdout.setEncoding("utf8");
  fixture.stdout.on("data", (chunk: string) => {
    buffer += chunk;
    let end = buffer.indexOf("\n");
    while (end >= 0) {
      const line = buffer.slice(0, end).trim();
      buffer = buffer.slice(end + 1);
      if (line.startsWith("matrix=")) native.push(JSON.parse(line.slice(7)) as FixtureEvent);
      end = buffer.indexOf("\n");
    }
  });
  const cases: CaseResult[] = [];
  const hostEvents: { client: number; event: ComputerEvent }[] = [];
  const closed: { client: number; atMs: number }[] = [];
  const snapshots: ComputerTaskSnapshot[] = [];
  const power: { event: string; atMs: number }[] = [];
  const clients: ComputerHelperClient[] = [];
  let observedDisplays: Display[] = [];
  const displayDpi: number[] = [];
  let phase = "startup";
  const save = async () => {
    const result = {
      at: new Date().toISOString(),
      environment: "development",
      interactive,
      os: { platform: process.platform, release: os.release() },
      nativeDisplays: observedDisplays,
      observedDpi: displayDpi,
      electronDisplays: screen
        .getAllDisplays()
        .map((d) => ({ bounds: d.bounds, workArea: d.workArea, scaleFactor: d.scaleFactor })),
      phase,
      cases,
      hostEvents,
      closed,
      power,
      native,
      snapshots: snapshots.map((s) => ({
        id: s.id,
        state: s.state,
        reason: s.reason,
        steps: s.steps.length,
        observations: s.observations,
      })),
    };
    await writeFile(path.join(report, "result.json"), JSON.stringify(result, null, 2));
    await writeFile(
      path.join(report, "report.md"),
      "# 物理键鼠、锁屏与显示布局验收\n\n" +
        "环境：开发态，专用原生窗口；确定性测试会话身份，复用生产 ComputerHost/TaskBroker/helper。\n\n" +
        "当前阶段：" +
        phase +
        "；活动显示器：" +
        observedDisplays.length +
        "；实测 DPI：" +
        displayDpi.join(", ") +
        "。\n\n" +
        "| 项目 | 结果 | 证据/限制 |\n| --- | --- | --- |\n" +
        cases
          .map(
            (c) =>
              "| " +
              c.id +
              " | " +
              c.status +
              " | " +
              JSON.stringify(c.details).replaceAll("|", "/") +
              " |",
          )
          .join("\n") +
        "\n\n[完整时序与结果](./result.json)。截图只包含专用测试窗口。物理项要求非注入源事件；条件不足项不能算通过。\n",
    );
  };
  const waitFor = async (condition: () => unknown, label: string, ms = 5000) => {
    const until = Date.now() + ms;
    while (!condition()) {
      assert.ok(
        !fixtureError && fixture.exitCode === null,
        fixtureError || `Fixture exited during ${label}`,
      );
      if (Date.now() >= until) throw new Error(`TIMEOUT: ${label}`);
      await delay(20);
    }
  };
  let commandId = 0;
  const command = async (op: string, params: object = {}): Promise<FixtureEvent> => {
    if (power.at(-1)?.event === "lock-screen") throw new Error("DESKTOP_LOCKED_UNLOCK_REQUIRED");
    const id = ++commandId;
    fixture.stdin.write(`${JSON.stringify({ id, op, ...params })}\n`);
    await waitFor(() => native.some((e) => e.id === id), `fixture ${op}`);
    const result = native.find((e) => e.id === id);
    assert.ok(result && result.event === "ack", `Fixture rejected ${op}`);
    return result;
  };
  let host:
    | ReturnType<typeof import("../../src/main/computer/computerHost")["getComputerHost"]>
    | undefined;
  let win: BrowserWindow | undefined;
  const sessionId = "hardware-matrix";
  const token = {};
  let inputId = "";
  let observation: ComputerObservation | undefined;
  let callId = 0;
  let currentClient: ComputerHelperClient | undefined;
  let releaseProbe: ComputerHelperClient | undefined;
  let localUserAvailable = true;
  let validationPause: { entered: () => void; wait: Promise<void> } | undefined;
  let resumeValidation: (() => void) | undefined;
  const runCase = async (id: string, check: () => Promise<unknown>) => {
    phase = id;
    await save();
    try {
      const details = await check();
      cases.push({ id, status: "passed", details });
      console.log(`Matrix ${id}: passed`);
    } catch (error) {
      const waitingForUser =
        error instanceof Error && error.message.startsWith("TIMEOUT: user Start:");
      if (waitingForUser) localUserAvailable = false;
      cases.push({
        id,
        status: waitingForUser ? "pending" : "failed",
        details: error instanceof Error ? error.message : "CHECK_FAILED",
      });
      host?.broker.stop(sessionId);
      console.log(`Matrix ${id}: ${waitingForUser ? "pending local operation" : "failed"}`);
    }
    await save();
  };
  const record = (id: string, status: "pending" | "unavailable", details: string) =>
    cases.push({ id, status, details });
  const manualCase = async (id: string, check: () => Promise<unknown>) => {
    if (localUserAvailable) await runCase(id, check);
    else
      record(id, "pending", "No local user Start was received; later manual stages were skipped");
  };
  const recordLock = () => power.push({ event: "lock-screen", atMs: Date.now() });
  const recordUnlock = () => power.push({ event: "unlock-screen", atMs: Date.now() });
  powerMonitor.on("lock-screen", recordLock);
  powerMonitor.on("unlock-screen", recordUnlock);
  try {
    await waitFor(() => native.some((e) => e.event === "ready"), "fixture ready");
    const ready = native.find((e) => e.event === "ready");
    assert.ok(ready?.pid && ready.displays?.length);
    observedDisplays = ready.displays;
    win = new BrowserWindow({
      show: true,
      width: 440,
      height: 150,
      x: screen.getPrimaryDisplay().bounds.x + 820,
      y: 40,
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
    });
    await win.loadURL(
      "data:text/html;charset=utf-8," +
        encodeURIComponent(
          "<!doctype html><meta http-equiv='Content-Security-Policy' content=\"default-src 'none'\"><h3>PiDesk hardware matrix</h3><p>Follow the dedicated native test window. No model or credentials are used.</p>",
        ),
    );
    win.show();
    await waitFor(() => win?.isVisible() && !win.isMinimized(), "matrix host visible");
    const send = win.webContents.send.bind(win.webContents);
    win.webContents.send = (channel: string, ...args: unknown[]) => {
      if (channel === "pidesk:computer:changed") {
        const snapshot = structuredClone(args[0]) as ComputerTaskSnapshot;
        snapshots.push(snapshot);
        if (snapshot.state === "stopped" || snapshot.state === "finished") resumeValidation?.();
      }
      send(channel, ...args);
    };
    // This isolated harness supplies session/model/access state. The production host,
    // lock-screen subscription, revocation and native dispatch remain real.
    const windows: typeof import("../../src/main/window/createMainWindow") = require(
      mainPath("window/createMainWindow"),
    );
    windows.getMainWindow = () => win ?? null;
    const api: typeof import("../../src/main/session/piSession") = require(
      mainPath("session/piSession"),
    );
    api.getSessionProcessToken = () => token;
    api.hasPendingSessionRequests = () => false;
    api.fetchSessionState = async () => ({
      model: { name: "Hardware acceptance", input: ["text", "image"] },
      isStreaming: false,
      isCompacting: false,
      isRetrying: false,
      pendingMessageCount: 0,
      activeTaskCount: 0,
      computerAvailable: true,
      computerPermission: "write",
    });
    const coordinator: typeof import("../../src/main/session/runtimeCoordinator") = require(
      mainPath("session/runtimeCoordinator"),
    );
    coordinator.getWatchedSession = () => sessionId;
    coordinator.getRuntimeState = () => "idle";
    const viewHost: typeof import("../../src/main/view/viewHost") = require(
      mainPath("view/viewHost"),
    );
    // No SDK Runtime is created here; live mode registration has its own SDK/Host checks.
    viewHost.areSessionAccessModesConfirmed = (id) => id === sessionId;
    const settings: typeof import("../../src/main/settings/settings") = require(
      mainPath("settings/settings"),
    );
    settings.updateSettings({
      nativeFeatures: { ...settings.getSettings().nativeFeatures, computer: true },
    });
    const locator: typeof import("../../src/main/computer/helperPath") = require(
      mainPath("computer/helperPath"),
    );
    const helperExe = path.join(root, "native/computer-windows/target/release/pidesk-computer.exe");
    locator.computerHelperPath = () => helperExe;
    const helpers: typeof import("../../src/main/computer/helperClient") = require(
      mainPath("computer/helperClient"),
    );
    const startHelper = helpers.startComputerHelper;
    helpers.startComputerHelper = (exe, options) => {
      const client = startHelper(exe, options);
      const request = client.request.bind(client);
      client.request = async (method, params, signal) => {
        const result = await request(method, params, signal);
        if (method === "watch" && validationPause) {
          const paused = validationPause;
          validationPause = undefined;
          paused.entered();
          await paused.wait;
        }
        return result;
      };
      const id = clients.push(client);
      client.subscribe((event) => hostEvents.push({ client: id, event }));
      client.onClosed(() => closed.push({ client: id, atMs: Date.now() }));
      currentClient = client;
      return client;
    };
    const production: typeof import("../../src/main/computer/computerHost") = require(
      mainPath("computer/computerHost"),
    );
    host = production.getComputerHost();
    const broker = host.broker;
    const run = (request: Parameters<typeof broker.run>[2]) =>
      broker.run(sessionId, token, request);
    const observe = async () => {
      const value = await run({ action: "observe", inputId });
      assert.equal(value.kind, "observation");
      if (value.kind !== "observation") throw new Error("NO_OBSERVATION");
      observation = value.observation;
      return observation;
    };
    const begin = async () => {
      broker.stop(sessionId);
      assert.ok(win?.isVisible() && !win.isMinimized(), "MATRIX_HOST_NOT_VISIBLE");
      assert.equal(windows.getMainWindow(), win, "MATRIX_HOST_WINDOW_BINDING");
      assert.equal(coordinator.getWatchedSession(), sessionId, "MATRIX_WATCHED_SESSION");
      assert.equal(settings.getSettings().nativeFeatures.computer, true, "MATRIX_COMPUTER_ENABLED");
      const choices = (await broker.choices(sessionId)).choices.filter(
        (c) => c.title === "PiDesk Hardware Matrix",
      );
      assert.equal(choices.length, 1, "Select only the dedicated native matrix window");
      await broker.begin(sessionId, choices[0].id, "foreground", "write");
      inputId = `hardware-${++callId}`;
      broker.activity({
        sessionId,
        token,
        kind: "input",
        origin: { source: "local", id: inputId },
      });
      broker.activity({ sessionId, token, kind: "accepted", inputId, disposition: "started" });
      await observe();
    };
    const element = (id: string) => {
      const found = observation?.elements.find((e) => e.automationId === id);
      assert.ok(found, `Missing fixture element ${id}`);
      return found;
    };
    const step = (action: ComputerAction): ComputerActionStep => {
      assert.ok(observation);
      return {
        observationId: observation.observationId,
        description: "Explicit hardware matrix fixture action",
        action,
      };
    };
    const startAction = async (action: ComputerAction, pause = false) => {
      const requested = step(action);
      const request = {
        action: "act" as const,
        inputId,
        callId: `matrix-${++callId}`,
        step: requested,
      };
      let entered: Promise<void> | undefined;
      if (pause) {
        const wait = new Promise<void>((resolve) => {
          resumeValidation = resolve;
        });
        entered = new Promise<void>((resolve) => {
          validationPause = { entered: resolve, wait };
        });
      }
      const startedAt = Date.now();
      const pending = run(request);
      void pending.catch(() => {});
      if (entered)
        await Promise.race([
          entered,
          pending.then(() => {
            throw new Error("MISSING_PREFLIGHT");
          }),
        ]);
      return { pending, request, startedAt };
    };
    const act = async (action: ComputerAction) => {
      const { pending } = await startAction(action);
      const value = await pending;
      assert.equal(value.kind, "action");
      if (value.kind !== "action") throw new Error("NO_ACTION_RECEIPT");
      assert.equal(value.receipt.status, "executed", value.receipt.reason);
      assert.ok(
        value.observation && value.observation.captureStartedAtMs > value.receipt.finishedAtMs,
      );
      observation = value.observation;
      return value;
    };
    const saveImage = async (name: string) => {
      assert.ok(observation);
      assert.ok(observation.image);
      await writeFile(
        path.join(report, `${name}.jpg`),
        Buffer.from(observation.image.base64, "base64"),
      );
    };
    for (const [index, display] of observedDisplays.entries()) {
      await runCase(`display_${index + 1}_input_mapping`, async () => {
        await command("stage", { stage: "auto" });
        const [x, y, width, height] = display.work;
        assert.ok(
          width >= 760 && height >= 440,
          "Available work area is too small for this fixture",
        );
        await command("place", { bounds: [x + 20, y + 20, 680, 370] });
        await begin();
        assert.ok(observation);
        displayDpi.push(observation.geometry.dpi);
        assert.equal(observation.target.pid, ready.pid);
        const text = `Matrix 中文 English ${index + 1}`;
        await act({ kind: "type", elementId: element("1").id, mode: "replace", text });
        assert.equal(element("1").value, text);
        const bounds = element("20").bounds;
        const geometry = observation.geometry;
        const point = {
          x:
            ((bounds[0] + bounds[2] / 2 - geometry.bounds[0]) * geometry.width) /
            geometry.bounds[2],
          y:
            ((bounds[1] + bounds[3] / 2 - geometry.bounds[1]) * geometry.height) /
            geometry.bounds[3],
        };
        const before = (await command("state")).pointerCount ?? 0;
        const clicked = await act({
          kind: "doubleClick",
          x: Math.round(point.x),
          y: Math.round(point.y),
        });
        assert.equal(clicked.receipt.method, "input", "Exercise real absolute pointer injection");
        const after = (await command("state")).pointerCount ?? 0;
        assert.ok(
          after > before,
          "The selected native target must independently receive the pointer input",
        );
        await saveImage(`display-${index + 1}`);
        return {
          physicalBounds: observation.geometry.bounds,
          dpi: observation.geometry.dpi,
          unicodeReadback: true,
          pointerMethod: clicked.receipt.method,
          pointerReceipts: after - before,
        };
      });
      await runCase(`display_${index + 1}_move_resize_minimize`, async () => {
        assert.ok(observation && broker.holds(sessionId));
        const stale = step({ kind: "click", elementId: element("3").id });
        const before = (await command("state")).buttonCount;
        const [x, y] = display.work;
        await command("place", { bounds: [x + 50, y + 40, 720, 390] });
        await assert.rejects(
          run({ action: "act", inputId, callId: `stale-${++callId}`, step: stale }),
          /COMPUTER_STALE_OBSERVATION/,
        );
        await observe();
        assert.ok(observation);
        const minimized = step({ kind: "click", elementId: element("3").id });
        await command("minimize");
        await assert.rejects(
          run({ action: "act", inputId, callId: `minimized-${++callId}`, step: minimized }),
          /COMPUTER_STALE_OBSERVATION|COMPUTER_AUTHORITY/,
        );
        await command("restore");
        const after = (await command("state")).buttonCount;
        assert.equal(after, before, "Stale or minimized actions must never reach the button");
        broker.stop(sessionId);
        return { moveResizeRejected: true, minimizedRejected: true, staleButtonInvocations: 0 };
      });
      broker.stop(sessionId);
    }
    if (observedDisplays.length < 2)
      record(
        "multiple_displays",
        "unavailable",
        "Only one active physical display; no simulated multi-display pass",
      );
    else
      record(
        "cross_display_transition",
        "pending",
        "Per-display mapping ran; moving a live task across displays still needs a distinct check",
      );
    if (!observedDisplays.some((d) => d.bounds[0] < 0 || d.bounds[1] < 0))
      record("negative_origin_display", "unavailable", "No display with a negative desktop origin");
    if (new Set(displayDpi).size < 2)
      record("mixed_dpi_displays", "unavailable", "No two measured displays with different DPI");
    const manualStart = async (stage: string, number: number) => {
      broker.stop(sessionId);
      await command("restore");
      const start = native.length;
      await command("stage", { stage });
      phase = `waiting_for_physical_${stage}`;
      await save();
      console.log(`Awaiting physical ${stage}: click Start in PiDesk Hardware Matrix`);
      await waitFor(
        () => native.slice(start).some((e) => e.event === "start" && e.stage === number),
        `user Start: ${stage}`,
        90_000,
      );
      await delay(350);
      await begin();
    };
    if (interactive) {
      for (const [stage, number] of [
        ["mouse", 1],
        ["key", 2],
      ] as const) {
        await manualCase(`physical_${stage}_takeover`, async () => {
          await manualStart(stage, number);
          await act({
            kind: "type",
            elementId: element("1").id,
            mode: "replace",
            text: `Hardware ${stage}`,
          });
          const eventStart = hostEvents.length;
          const sourceStart = native.length;
          const armed = await command("arm");
          await waitFor(
            () => hostEvents.slice(eventStart).some((e) => e.event.event === "takeover"),
            "hardware takeover",
            45_000,
          );
          await waitFor(
            () =>
              native
                .slice(sourceStart)
                .some((e) => e.event === "physical" && e.kind === stage && e.injected === false),
            "non-injected hardware source",
            1500,
          );
          await waitFor(() => !broker.holds(sessionId), "production host revocation");
          await assert.rejects(run({ action: "observe", inputId }), /COMPUTER_AUTHORITY/);
          const source = native
            .slice(sourceStart)
            .find((e) => e.event === "physical" && e.kind === stage);
          const event = hostEvents
            .slice(eventStart)
            .find((e) => e.event.event === "takeover")?.event;
          assert.ok(
            source &&
              event &&
              source.atMs >= armed.atMs - 100 &&
              Math.abs(event.atMs - source.atMs) <= 500,
          );
          return { source, nativeEvent: event, authorityRevoked: true };
        });
      }
      await manualCase("physical_double_escape", async () => {
        await manualStart("escape", 3);
        const before = (await command("state")).buttonCount;
        const eventStart = hostEvents.length;
        const sourceStart = native.length;
        const { pending, request } = await startAction(
          {
            kind: "click",
            elementId: element("3").id,
          },
          true,
        );
        const ended = pending.then(
          () => "unexpected_execution",
          () => "cancelled",
        );
        await command("arm");
        await waitFor(
          () => hostEvents.slice(eventStart).some((e) => e.event.event === "stopped"),
          "physical double Escape",
          45_000,
        );
        assert.equal(await ended, "cancelled");
        const sources = native
          .slice(sourceStart)
          .filter((e) => e.event === "physical" && e.kind === "escape" && e.injected === false);
        assert.ok(sources.length >= 2 && sources[1].atMs - sources[0].atMs <= 500);
        assert.ok(!broker.holds(sessionId));
        await assert.rejects(run(request), /COMPUTER_AUTHORITY/);
        assert.equal((await command("state")).buttonCount, before);
        return {
          sources,
          pendingActionCancelled: true,
          staleAuthorityRejected: true,
          buttonInvocations: 0,
        };
      });
      await manualCase("lock_screen_revocation_and_release", async () => {
        await manualStart("lock", 4);
        const before = (await command("state")).buttonCount;
        const { pending, request, startedAt } = await startAction(
          {
            kind: "click",
            elementId: element("3").id,
          },
          true,
        );
        const ended = pending.then(
          () => "unexpected_execution",
          () => "cancelled",
        );
        await command("arm");
        await delay(250);
        assert.ok(observation);
        releaseProbe = startHelper(helperExe, { fixtureInput: true });
        await releaseProbe.ready;
        const holding = releaseProbe.request("fixtureHold", observation.target).catch(() => null);
        await waitFor(
          () => native.some((e) => e.event === "shift" && e.down && e.atMs >= startedAt),
          "fixture-owned Shift",
        );
        assert.equal((await command("state")).shiftDown, true);
        const lockStart = power.length;
        const clientId = clients.indexOf(currentClient as ComputerHelperClient) + 1;
        const cancelProbe = () => {
          releaseProbe?.dispose();
        };
        powerMonitor.once("lock-screen", cancelProbe);
        try {
          phase = "lock_started_unlock_manually";
          await save();
          console.log("Locking once now. Unlock Windows manually; no lock-screen automation runs.");
          await command("lock");
          await waitFor(
            () => power.slice(lockStart).some((e) => e.event === "lock-screen"),
            "real Electron lock-screen event",
            20_000,
          );
          assert.equal(await ended, "cancelled");
          assert.ok(!broker.holds(sessionId));
          const lock = power.slice(lockStart).find((e) => e.event === "lock-screen");
          assert.ok(lock);
          await waitFor(
            () => closed.some((c) => c.client === clientId && c.atMs >= lock.atMs),
            "production helper closes on lock",
          );
          phase = "locked_waiting_for_manual_unlock";
          await save();
          // Passive OS-event waiting only. No capture or app input while the desktop is locked.
          await waitFor(
            () => power.slice(lockStart).some((e) => e.event === "unlock-screen"),
            "manual Windows unlock",
            240_000,
          );
          await holding;
          await delay(600);
          const state = await command("state");
          assert.equal(
            state.shiftDown,
            false,
            "Fixture-owned Shift must be released after manual unlock",
          );
          assert.equal(state.buttonCount, before, "Lock must cancel the pending button invocation");
          await assert.rejects(run(request), /COMPUTER_AUTHORITY/);
          await assert.rejects(run({ action: "observe", inputId }), /COMPUTER_AUTHORITY/);
          const stopped = snapshots
            .slice()
            .reverse()
            .find((s) => s.state === "stopped");
          assert.equal(stopped?.reason, "suspended");
          return {
            realLockUnlockEvents: power.slice(lockStart),
            productionHelperClosed: true,
            revokedReason: stopped.reason,
            pendingActionCancelled: true,
            staleAuthorityRejected: true,
            fixtureProbe:
              "separate fixed Shift-hold helper terminated on lock; released after unlock",
            shiftReleasedAfterUnlock: true,
            buttonInvocations: 0,
          };
        } finally {
          powerMonitor.off("lock-screen", cancelProbe);
          releaseProbe?.dispose();
        }
      });
    } else {
      for (const id of [
        "physical_mouse_takeover",
        "physical_key_takeover",
        "physical_double_escape",
        "lock_screen_revocation_and_release",
      ])
        record(
          id,
          "pending",
          "Requires --interactive and a local user for physical input/manual unlock",
        );
    }
    record("suspend_resume", "pending", "Actual sleep/resume is outside this lock-only run");
    phase = "complete";
    if (power.at(-1)?.event !== "lock-screen") await command("stage", { stage: "complete" });
    await save();
  } finally {
    host?.dispose();
    releaseProbe?.dispose();
    for (const client of clients) client.dispose();
    powerMonitor.off("lock-screen", recordLock);
    powerMonitor.off("unlock-screen", recordUnlock);
    await save();
    if (fixture.exitCode === null && fixture.pid)
      spawnSync(
        path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
        ["/PID", String(fixture.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
    win?.destroy();
  }
  return cases.some((c) => c.status === "failed") ? 1 : 0;
}
void app
  .whenReady()
  .then(main)
  .then((code) => app.exit(code))
  .catch(async (error: unknown) => {
    if (report)
      await writeFile(
        path.join(report, "failure.txt"),
        error instanceof Error ? error.message : "MATRIX_FAILED",
      );
    app.exit(1);
  });
