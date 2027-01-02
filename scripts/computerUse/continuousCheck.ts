import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ComputerServiceRequest, ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
import { helperExecutable, NativeFixture, startComputerHelper } from "./backgroundHarness.ts";

const require = createRequire(import.meta.url);
const { ComputerTaskBroker }: typeof import("../../src/main/computer/taskBroker") = require(
  path.resolve("dist/main/computer/taskBroker.js"),
);
const activity: typeof import("../../src/main/session/sessionActivity") = require(
  path.resolve("dist/main/session/sessionActivity.js"),
);
const args = process.argv.slice(2);
const long = args.includes("--long");
const packagedIndex = args.indexOf("--packaged");
const packaged = packagedIndex >= 0 ? args[packagedIndex + 1] : undefined;
assert.ok(!args.some((arg) => !["--long", "--packaged", packaged].includes(arg)));
interface State {
  op: string;
  pid: number;
  value: string;
  pressed: number;
  dialogValue: string;
}
const fixtures = [
  new NativeFixture<State>(["--background", "--long-task"], "background="),
  new NativeFixture<State>(["--background", "--long-task"], "background="),
];
const helper = startComputerHelper(helperExecutable(packaged));
const token = {};
const inputId = randomUUID();
const sessionId = "continuous-native-acceptance";
const parent = path.resolve("artifacts/computer-continuous");
await mkdir(parent, { recursive: true });
const report = await mkdtemp(path.join(parent, long ? "long-" : "cross-app-"));
let snapshots = 0;
let latest: ComputerTaskSnapshot | undefined;
let broker: InstanceType<typeof ComputerTaskBroker> | undefined;
let completedActions = 0;
let nativeReceipt: unknown;
let nativeFailure: { method: string; error: string } | undefined;
const captureTimes: { startedAtMs: number; finishedAtMs: number }[] = [];
const started = Date.now();
const save = (data: unknown) =>
  writeFile(path.join(report, "result.json"), JSON.stringify(data, null, 2));
try {
  const ready = await Promise.all(fixtures.map((fixture) => fixture.state("ready")));
  assert.ok((await helper.ready).capabilities.includes("continuousDesktop"));
  const pids = new Set(ready.map((value) => value.pid));
  let consents = 0;
  broker = new ComputerTaskBroker({
    backend: {
      windows: async (signal) =>
        (await helper.request("windows", undefined, signal)).filter((window) =>
          pids.has(window.target.pid),
        ),
      desktopWindows: async (query, signal) => {
        const result = await helper.request("desktopWindows", query, signal);
        return {
          ...result,
          windows: result.windows.filter(
            (window) =>
              pids.has(window.target.pid) &&
              ["PiDesk Background UIA Target", "PiDesk Background UIA Dialog"].includes(
                window.title,
              ),
          ),
        };
      },
      window: (target, signal) => helper.request("desktopWindow", target, signal),
      observe: (target, signal) => helper.request("observe", target, signal),
      observeControls: async (target, signal) => {
        try {
          const observation = await helper.request("observeControls", target, signal);
          captureTimes.push({
            startedAtMs: observation.captureStartedAtMs,
            finishedAtMs: observation.capturedAtMs,
          });
          if (captureTimes.length > 2) captureTimes.shift();
          return observation;
        } catch (error) {
          nativeFailure = { method: "observeControls", error: String(error) };
          throw error;
        }
      },
      act: async (request, signal) => {
        try {
          const receipt = await helper.request("act", request, signal);
          nativeReceipt = receipt;
          return receipt;
        } catch (error) {
          nativeFailure = { method: "act", error: String(error) };
          throw error;
        }
      },
      watch: async (enabled) => {
        await helper.request("watch", { enabled });
      },
      stop: () => {
        void helper.stop().catch(() => {});
      },
    },
    owner: async () => ({
      token,
      idle: false,
      vision: false,
      modelLabel: "Native fixture",
      permission: "write",
    }),
    currentToken: () => token,
    visible: () => false,
    enabled: () => true,
    ensureConsent: async () => {
      if (consents === 0) consents++;
    },
    access: async () => "write",
    changed: (value) => {
      snapshots++;
      latest = value;
      assert.ok(value.steps.length <= 50);
    },
    toolWait: (binding) =>
      activity.getSessionComputerWait(
        binding.sessionId,
        binding.token,
        binding.inputId,
        binding.callId,
      ),
    revokeInput: activity.revokeSessionComputerInput,
    evidenceRoot: path.join(report, "evidence"),
  });
  broker.setTechnique("background");
  activity.publishSessionActivity({
    sessionId,
    token,
    kind: "input",
    origin: { id: inputId, source: "local" },
  });
  activity.publishSessionActivity({
    sessionId,
    token,
    kind: "accepted",
    inputId,
    disposition: "started",
  });
  const names = {
    windows: "computer_windows",
    selectWindow: "computer_select_window",
    observe: "computer_observe",
    act: "computer_act",
  };
  async function run(request: ComputerServiceRequest) {
    assert.ok(broker);
    const callId = randomUUID();
    activity.noteSessionComputerTool(
      sessionId,
      token,
      callId,
      names[request.action as keyof typeof names],
    );
    try {
      return await broker.run(sessionId, token, { ...request, callId });
    } finally {
      activity.noteSessionComputerTool(sessionId, token, callId);
    }
  }
  const windows = await run({ action: "windows", inputId, query: "PiDesk Background UIA Target" });
  assert.equal(windows.kind, "windows");
  if (windows.kind !== "windows") throw new Error("windows result");
  assert.equal(windows.windows.length, 2);
  const refs = windows.windows.map((window) => window.id);
  const windowsByPid = new Map<number, string>();
  assert.ok(!JSON.stringify(windows).includes("hwnd"));
  for (let i = 0; i < 64; i++) {
    const selected = await run({ action: "selectWindow", windowId: refs[i % 2], inputId });
    if (selected.kind !== "observation") throw new Error("selection result");
    windowsByPid.set(selected.observation.target.pid, refs[i % 2]);
    const field = selected.observation.elements.find((element) => element.automationId === "1");
    assert.ok(field);
    const result = await run({
      action: "act",
      inputId,
      callId: randomUUID(),
      step: {
        observationId: selected.observation.observationId,
        description: "Update disposable cross-application fixture",
        action: { kind: "type", elementId: field.id, text: `continuous-${i}`, mode: "replace" },
      },
    });
    assert.equal(result.kind, "action");
    if (result.kind !== "action") throw new Error("action result");
    assert.equal(result.receipt.status, "executed");
    assert.equal(result.receipt.sequence, i + 1);
    completedActions++;
  }
  const states = await Promise.all(fixtures.map((fixture) => fixture.command("snapshot")));
  assert.deepEqual(
    new Set(states.map((state) => state.value)),
    new Set(["continuous-62", "continuous-63"]),
  );
  for (let i = 0; i < 4200; i++) await helper.request("watch", { enabled: false });
  assert.ok(broker.active());
  console.log(
    "PASS 64 cross-application actions, 128 observations, 4200 additional native requests; one consent",
  );
  async function replace(windowId: string, text: string) {
    const selected = await run({ action: "selectWindow", windowId, inputId });
    if (selected.kind !== "observation") throw new Error("selection result");
    const field = selected.observation.elements.find((element) => element.automationId === "1");
    assert.ok(field);
    const result = await run({
      action: "act",
      inputId,
      callId: randomUUID(),
      step: {
        observationId: selected.observation.observationId,
        description: "Update disposable dialog or rebuilt application",
        action: { kind: "type", elementId: field.id, text, mode: "replace" },
      },
    });
    assert.equal(result.kind === "action" && result.receipt.status, "executed");
  }
  await fixtures[0].command("open-dialog");
  const dialogPage = await run({
    action: "windows",
    inputId,
    query: "PiDesk Background UIA Dialog",
  });
  if (dialogPage.kind !== "windows") throw new Error("dialog windows");
  assert.equal(dialogPage.windows.length, 1, "owned modal is a separate selectable root");
  const dialogId = dialogPage.windows[0].id;
  await replace(dialogId, "dialog result");
  assert.equal((await fixtures[0].command("snapshot")).dialogValue, "dialog result");
  await fixtures[0].command("close-dialog");
  await assert.rejects(
    run({ action: "selectWindow", windowId: dialogId, inputId }),
    /COMPUTER_TARGET/,
  );
  assert.equal(broker.active()?.state, "active");
  // Close a window after discovery, then recreate the same title in a distinct process.
  pids.delete(ready[0].pid);
  await fixtures[0].close();
  const closedId = windowsByPid.get(ready[0].pid);
  assert.ok(closedId);
  await assert.rejects(
    run({ action: "selectWindow", windowId: closedId, inputId }),
    /COMPUTER_TARGET/,
  );
  assert.equal(broker.active()?.state, "active");
  fixtures[0] = new NativeFixture<State>(["--background", "--long-task"], "background=");
  const replacement = await fixtures[0].state("ready");
  pids.add(replacement.pid);
  const rebuilt = await run({ action: "windows", inputId, query: "PiDesk Background UIA Target" });
  if (rebuilt.kind !== "windows") throw new Error("rebuilt windows");
  const replacementId = rebuilt.windows.find((window) => !refs.includes(window.id))?.id;
  assert.ok(replacementId);
  await replace(replacementId, "rebuilt result");
  assert.equal((await fixtures[0].command("snapshot")).value, "rebuilt result");
  console.log(
    "PASS owned modal discovery/readback, closed reference rejection and same-title process recreation without consent",
  );
  if (long) {
    while (Date.now() - started < 610_000) {
      await delay(10_000);
      const observed = await run({ action: "observe", inputId });
      assert.equal(observed.kind, "observation");
      await save({
        status: "running",
        elapsedMs: Date.now() - started,
        snapshots,
        observations: latest?.observations,
      });
    }
    console.log("PASS real task lifetime exceeded ten minutes");
  }
  assert.equal(consents, 1);
  const beforeStop = latest;
  broker.stop(sessionId);
  assert.equal(broker.active(), null);
  await assert.rejects(run({ action: "windows", inputId }), /COMPUTER_AUTHORITY/);
  await save({
    status: "passed",
    elapsedMs: Date.now() - started,
    completedActions,
    nativeReceipt,
    nativeFailure,
    captureTimes,
    actions: 66,
    crossWindowCases: [
      "two independent same-title processes",
      "owned modal dialog",
      "closed target",
      "same-title process recreation",
    ],
    extraNativeRequests: 4200,
    observations: beforeStop?.observations,
    consents,
    snapshots,
    limits: [
      "Disposable standard UIA windows only; physical input, lock/suspend and multi-monitor acceptance remain manual.",
    ],
  });
  console.log(`Continuous desktop report: ${report}`);
} catch (error) {
  await save({
    status: "failed",
    error: error instanceof Error ? error.message : String(error),
    elapsedMs: Date.now() - started,
    completedActions,
    nativeReceipt,
    nativeFailure,
    captureTimes,
  });
  throw error;
} finally {
  broker?.close();
  helper.dispose();
  activity.publishSessionActivity({ sessionId, token, kind: "exit" });
  await Promise.all(fixtures.map((fixture) => fixture.close()));
}
