import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import type { ComputerAction } from "../../src/shared/computer/actions";
import type { ComputerNativeAction, ComputerObservation } from "../../src/shared/computer/protocol";
import type { PiAgentEvent } from "../../src/shared/ipc";
import { createReconciliationTask } from "./liveReconciliation";

export interface LiveComputerTask {
  title: string;
  args: string[];
  instruction: string;
  timeoutMs: number;
  maxTools: number;
  minActions: number;
  summary: string;
  allow(action: { action: ComputerAction; controlId?: string }, output: string): boolean;
  verify(output: string): object;
}

function basicTask(): LiveComputerTask {
  const text = "PiDesk 中文 English P2";
  let typed = false;
  let clicked = false;
  return {
    title: "PiDesk Computer Fixture",
    args: [],
    timeoutMs: 150000,
    maxTools: 10,
    minActions: 2,
    summary: "two automatic actions, one button receipt, verified evidence",
    instruction:
      "This is an authorized test of the single shared PiDesk Computer Fixture. Use only computer_observe, computer_act, computer_finish. Observe first. Replace the Name control (automationId 1) with exactly " +
      JSON.stringify(text) +
      ", then click Press me (automationId 3) exactly once. Avoid the password control. The fixture test backend permits only these exact two actions. Execute them without requesting per-action confirmation. Inspect the new screenshot and UIA after every action. Call computer_finish with the latest observationId and a value check on the Name control equal to the requested text. Only report success after computer_finish returns verified. Do not use filesystem, shell, browser, or any other tool. Never repeat an uncertain action. End with a brief factual result.",
    allow({ action: a, controlId }) {
      if (
        !typed &&
        a.kind === "type" &&
        a.mode === "replace" &&
        a.text === text &&
        controlId === "1"
      ) {
        typed = true;
        return true;
      }
      if (typed && !clicked && a.kind === "click" && controlId === "3") {
        clicked = true;
        return true;
      }
      return false;
    },
    verify(output) {
      assert.ok(typed && clicked);
      assert.equal(output.split(`pressed name=${text}`).length - 1, 1);
      return { buttonReceipts: 1 };
    },
  };
}

function toolJson(value: unknown): Record<string, unknown> {
  assert.ok(
    value && typeof value === "object" && "content" in value && Array.isArray(value.content),
  );
  const content = value.content.find(
    (part: unknown): part is { type: "text"; text: string } =>
      !!part &&
      typeof part === "object" &&
      "type" in part &&
      part.type === "text" &&
      "text" in part &&
      typeof part.text === "string",
  );
  assert.ok(content);
  const parsed: unknown = JSON.parse(content.text);
  assert.ok(parsed && typeof parsed === "object" && !Array.isArray(parsed));
  return parsed as Record<string, unknown>;
}

/** Explicit paid-model opt-in, isolated credentials, and exact fixture-only dispatch limits. */
export async function checkLiveComputerSession(win: BrowserWindow): Promise<string> {
  const root = process.env.PIDESK_P0_ROOT;
  const agent = process.env.PI_CODING_AGENT_DIR;
  const fixtureExe = process.env.PIDESK_COMPUTER_FIXTURE;
  const modelId = process.env.PIDESK_COMPUTER_LIVE_MODEL;
  assert.ok(root && agent && fixtureExe && modelId);
  const task =
    process.env.PIDESK_COMPUTER_LIVE_TASK === "reconciliation"
      ? createReconciliationTask()
      : basicTask();
  const main = (file: string) => path.join(root, "dist/main", file);
  const api: typeof import("../../src/main/session/piSession") = require(
    main("session/piSession.js"),
  );
  const events: typeof import("../../src/main/session/sessionEvents") = require(
    main("session/sessionEvents.js"),
  );
  const settings: typeof import("../../src/main/settings/settings") = require(
    main("settings/settings.js"),
  );
  const windows: typeof import("../../src/main/window/createMainWindow") = require(
    main("window/createMainWindow.js"),
  );
  const locator: typeof import("../../src/main/computer/helperPath") = require(
    main("computer/helperPath.js"),
  );
  const host: typeof import("../../src/main/computer/computerHost") = require(
    main("computer/computerHost.js"),
  );
  const coordinator: typeof import("../../src/main/session/runtimeCoordinator") = require(
    main("session/runtimeCoordinator.js"),
  );
  const getWindow = windows.getMainWindow;
  const helperPath = locator.computerHelperPath;
  windows.getMainWindow = () => win;
  locator.computerHelperPath = (paths) => helperPath({ ...paths, appPath: root });
  const fixture = spawn(fixtureExe, task.args, {
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  fixture.stderr.resume();
  let output = "";
  fixture.stdout.setEncoding("utf8");
  fixture.stdout.on("data", (chunk: string) => {
    output += chunk;
  });
  const stream: PiAgentEvent[] = [];
  let transportError = false;
  let sessionId: string | undefined;
  let phase = "SETUP";
  let dispatchedActions = 0;
  const helpers: typeof import("../../src/main/computer/helperClient") = require(
    main("computer/helperClient.js"),
  );
  const startHelper = helpers.startComputerHelper;
  helpers.startComputerHelper = (...args) => {
    const client = startHelper(...args);
    const request = client.request.bind(client);
    let observed: ComputerObservation | undefined;
    client.request = async (method, params, signal) => {
      if (method === "act") {
        const native = params as ComputerNativeAction;
        assert.ok(sessionId && observed);
        assert.equal(host.getComputerHost().broker.snapshot(sessionId)?.title, task.title);
        assert.deepEqual(native.target, observed.target);
        assert.equal(native.observationId, observed.observationId);
        const a = native.action;
        const element =
          "elementId" in a ? observed.elements.find((e) => e.id === a.elementId) : undefined;
        phase = "ACTION_POLICY";
        assert.ok(
          task.allow({ action: a, controlId: element?.automationId }, output),
          "model action must match the fixture task policy",
        );
        dispatchedActions++;
        if (process.env.PIDESK_COMPUTER_LIVE_REPORT)
          await writeFile(
            path.join(process.env.PIDESK_COMPUTER_LIVE_REPORT, "progress.json"),
            JSON.stringify({ dispatchedActions, action: a.kind, control: element?.automationId }),
          );
        phase = "MODEL_TURN";
      }
      const result = await request(method, params, signal);
      if (method === "observe") observed = result as ComputerObservation;
      return result;
    };
    return client;
  };
  const unlisten = events.subscribeSessionEvents((message) => {
    if (message.type === "event") stream.push(message.payload);
    if (message.type === "eventBatch") stream.push(...message.payload);
    if (message.type === "error") transportError = true;
  });
  try {
    const cwd = path.join(agent, "live-computer-workspace");
    await mkdir(cwd, { recursive: true });
    await mkdir(path.join(agent, "extensions"), { recursive: true });
    await writeFile(
      path.join(agent, "extensions/computer-fixture-limit.ts"),
      'export default function(pi) { const tools = ["computer_observe", "computer_act", "computer_finish"]; pi.on("session_start", () => pi.setActiveTools(tools)); pi.on("tool_call", (event) => { if (!tools.includes(event.toolName)) return { block: true, reason: "Only computer fixture tools are available" }; }); }',
    );
    const flags = Object.fromEntries(
      Object.keys(settings.getSettings().nativeFeatures).map((k) => [
        k,
        k === "computer" || k === "newapi",
      ]),
    );
    settings.updateSettings({
      nativeFeatures: flags as ReturnType<typeof settings.getSettings>["nativeFeatures"],
    });
    const start = Date.now();
    while (!output.includes("ready pid=")) {
      assert.ok(Date.now() - start < 5000, "live fixture startup");
      await delay(20);
    }
    win.show();
    phase = "START_SESSION";
    sessionId = await api.startSession({ cwd });
    coordinator.noteWatchedSession(sessionId);
    coordinator.markRuntimeReady(sessionId);
    await api.setSessionModel(sessionId, "newapi", modelId);
    phase = "MODEL_CAPABILITY";
    const state = (await api.fetchSessionState(sessionId, 30000)) as {
      sessionFile: string;
      model: { id: string; input: string[] };
      computerAvailable: boolean;
    };
    assert.equal(state.model.id, modelId);
    assert.ok(state.model.input.includes("image") && state.computerAvailable);
    phase = "LOCAL_GRANT";
    const broker = host.getComputerHost().broker;
    const choice = (await broker.choices(sessionId)).choices.find((v) => v.title === task.title);
    assert.ok(choice);
    await broker.begin(sessionId, choice.id, "foreground", "write");
    phase = "MODEL_TURN";
    const turnStarted = Date.now();
    assert.equal(
      await api.promptSession(sessionId, task.instruction, { source: "local" }),
      "started",
    );
    const until = turnStarted + task.timeoutMs;
    while (!stream.some((e) => e.type === "agent_settled")) {
      assert.ok(
        Date.now() < until && !transportError && api.hasSession(sessionId),
        "live computer turn must settle",
      );
      assert.ok(
        stream.filter((e) => e.type === "tool_execution_start").length <= task.maxTools,
        "live tool budget",
      );
      assert.equal("confirmation" in (broker.snapshot(sessionId) ?? {}), false);
      await delay(20);
    }
    const assistantError = stream.find(
      (e) =>
        e.type === "message_end" &&
        e.message.role === "assistant" &&
        e.message.stopReason === "error",
    );
    if (assistantError?.type === "message_end") {
      const diagnostic = assistantError.message.errorMessage ?? "";
      phase = /schema|anyOf|oneOf|additionalProperties|required/i.test(diagnostic)
        ? "MODEL_SCHEMA_REJECTED"
        : /401|403|auth/i.test(diagnostic)
          ? "MODEL_AUTH_REJECTED"
          : /429|rate.?limit|concurrent|busy/i.test(diagnostic)
            ? "MODEL_BUSY"
            : "MODEL_ERROR";
      throw new Error("model failed");
    }
    const toolFailure = stream.find((e) => e.type === "tool_execution_end" && e.isError);
    if (toolFailure?.type === "tool_execution_end") {
      const diagnostic = JSON.stringify(toolFailure.result) ?? "";
      const code = /COMPUTER_[A-Z_]+/.exec(diagnostic)?.[0];
      const helperCode = /Computer helper: ([a-z_]{1,64})/.exec(diagnostic)?.[1];
      const tool =
        toolFailure.toolName === "computer_observe"
          ? "OBSERVE"
          : toolFailure.toolName === "computer_act"
            ? "ACT"
            : toolFailure.toolName === "computer_finish"
              ? "FINISH"
              : "UNKNOWN";
      phase = code
        ? `TOOL_${code}`
        : helperCode
          ? `TOOL_${tool}_HELPER_${helperCode.toUpperCase()}`
          : /Validation failed for tool|Invalid arguments for tool/.test(diagnostic)
            ? `TOOL_${tool}_ARGUMENTS_REJECTED`
            : `TOOL_${tool}_ERROR`;
      throw new Error("tool failed");
    }
    phase = "RESULT_ACTIONS";
    assert.ok(dispatchedActions >= task.minActions);
    phase = "RESULT_NATIVE_RECEIPTS";
    const details = task.verify(output);
    const results = stream.filter((e) => e.type === "tool_execution_end");
    assert.ok(results.every((e) => e.type === "tool_execution_end" && !e.isError));
    phase = "RESULT_FRESH_ACTIONS";
    const actions = results.filter((e) => e.toolName === "computer_act");
    assert.equal(actions.length, dispatchedActions);
    for (const action of actions) {
      const value = toolJson(action.result);
      const receipt = value.receipt;
      const observation = value.observation;
      assert.ok(
        receipt &&
          typeof receipt === "object" &&
          "status" in receipt &&
          receipt.status === "executed" &&
          "finishedAtMs" in receipt &&
          typeof receipt.finishedAtMs === "number",
      );
      assert.ok(
        observation &&
          typeof observation === "object" &&
          "captureStartedAtMs" in observation &&
          typeof observation.captureStartedAtMs === "number" &&
          observation.captureStartedAtMs > receipt.finishedAtMs,
      );
      assert.equal(value.requiresObservation, false);
    }
    phase = "RESULT_FINISH_MISSING";
    const finish = results.find((e) => e.toolName === "computer_finish");
    assert.ok(finish);
    phase = "RESULT_FINISH_FORMAT";
    const result = finish.result;
    assert.ok(
      result && typeof result === "object" && "content" in result && Array.isArray(result.content),
    );
    // Tool JSON is encoded inside a text block; stringifying the envelope escapes its quotes.
    const verification = toolJson(result);
    phase = "RESULT_FINISH_UNVERIFIED";
    assert.ok(
      verification &&
        typeof verification === "object" &&
        "kind" in verification &&
        verification.kind === "finish" &&
        "status" in verification &&
        verification.status === "verified",
    );
    phase = "RESULT_JSONL";
    const jsonl = await readFile(state.sessionFile, "utf8");
    assert.ok(jsonl.includes('"type":"image"') && !jsonl.includes("fixture-secret"));
    const report = process.env.PIDESK_COMPUTER_LIVE_REPORT;
    if (report) {
      phase = "RESULT_REPORT";
      await mkdir(report, { recursive: true });
      await writeFile(
        path.join(report, "result.json"),
        JSON.stringify(
          {
            at: new Date().toISOString(),
            environment: process.env.PIDESK_P0_PACKAGED ? "win-unpacked" : "development",
            model: modelId,
            task: task.title,
            status: "verified",
            dispatchedActions,
            toolCalls: results.length,
            elapsedMs: Date.now() - turnStarted,
            details,
          },
          null,
          2,
        ),
      );
      const image = result.content.find(
        (part: unknown): part is { type: "image"; data: string; mimeType: "image/jpeg" } =>
          !!part &&
          typeof part === "object" &&
          "type" in part &&
          part.type === "image" &&
          "mimeType" in part &&
          part.mimeType === "image/jpeg" &&
          "data" in part &&
          typeof part.data === "string",
      );
      assert.ok(image);
      await writeFile(path.join(report, "final.jpg"), Buffer.from(image.data, "base64"));
    }
    console.log(
      `Computer P2 live ${modelId}: ${task.summary}; ${dispatchedActions} automatic actions: OK`,
    );
    return `${task.summary}; ${dispatchedActions} automatic actions: OK`;
  } catch {
    // Provider diagnostics may contain account details. Only this fixed stage escapes.
    throw new Error(`COMPUTER_LIVE_${phase}`);
  } finally {
    if (sessionId) {
      host.getComputerHost().broker.stop(sessionId);
      api.disposeSession(sessionId);
      await api.waitForSessionDisposal(sessionId);
    }
    host.getComputerHost().dispose();
    await rm(path.join(agent, "extensions/computer-fixture-limit.ts"), { force: true });
    coordinator.noteWatchedSession(null);
    unlisten();
    if (fixture.exitCode === null && fixture.pid)
      spawnSync(
        path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
        ["/PID", String(fixture.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
    windows.getMainWindow = getWindow;
    locator.computerHelperPath = helperPath;
    helpers.startComputerHelper = startHelper;
  }
}
