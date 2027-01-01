import assert from "node:assert/strict";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app, BrowserWindow } from "electron";
import type { ComputerNativeGuide } from "../../src/shared/computer/guide";
import type { ComputerGuideRequestSnapshot } from "../../src/shared/computer/guideRequest";
import type { ComputerObservation } from "../../src/shared/computer/protocol";
import type { ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
import type { PiAgentEvent } from "../../src/shared/ipc";
import { guideUntil, startGuideBrowser } from "./guideBrowser";

const root = process.env.PIDESK_GUIDE_ROOT;
const temp = process.env.PIDESK_GUIDE_TEMP;
const report = process.env.PIDESK_GUIDE_REPORT;
const model = process.env.PIDESK_GUIDE_MODEL;
const agent = process.env.PI_CODING_AGENT_DIR;
assert.ok(root && temp && report && model && agent);
const evidence: { name: string; details: unknown }[] = [];
let phase = "SETUP";
let browser: Awaited<ReturnType<typeof startGuideBrowser>> | undefined;
let win: BrowserWindow | undefined;
let sessionId: string | undefined;
const main = (file: string) => path.join(root, "dist/main", `${file}.js`);
const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
const events: typeof import("../../src/main/session/sessionEvents") = require(
  main("session/sessionEvents"),
);
const settings: typeof import("../../src/main/settings/settings") = require(
  main("settings/settings"),
);
const windows: typeof import("../../src/main/window/createMainWindow") = require(
  main("window/createMainWindow"),
);
const locator: typeof import("../../src/main/computer/helperPath") = require(
  main("computer/helperPath"),
);
const native: typeof import("../../src/main/computer/helperClient") = require(
  main("computer/helperClient"),
);
const originalNative = native.startComputerHelper;
let client: ReturnType<typeof originalNative> | undefined;
const observations = new Map<string, ComputerObservation>();
const annotations = new Map<string, ComputerNativeGuide>();
let searchGate: { entered: () => void; wait: Promise<void> } | undefined;
let releaseSearch: (() => void) | undefined;
// Pass through the production transport unchanged; retain only approved capture/mark evidence.
native.startComputerHelper = (...args) => {
  const current = originalNative(...args);
  client = current;
  const request = current.request.bind(current);
  current.request = async (method, params, signal) => {
    const result = await request(method, params, signal);
    if (method === "guideWindows" && searchGate) {
      const gate = searchGate;
      searchGate = undefined;
      gate.entered();
      await gate.wait;
    }
    if (method === "observe") {
      const value = result as ComputerObservation;
      observations.set(value.observationId, structuredClone(value));
    } else if (method === "guide") {
      const value = params as ComputerNativeGuide;
      annotations.set(value.guideId, structuredClone(value));
    }
    return result;
  };
  return current;
};
const host: typeof import("../../src/main/computer/computerHost") = require(
  main("computer/computerHost"),
);
const coordinator: typeof import("../../src/main/session/runtimeCoordinator") = require(
  main("session/runtimeCoordinator"),
);
const ipc: typeof import("../../src/main/computer/computerIpc") = require(
  main("computer/computerIpc"),
);
const activity: typeof import("../../src/main/session/sessionActivity") = require(
  main("session/sessionActivity"),
);
const activityLog: { kind: string; ms: number }[] = [];
const removeActivity = activity.subscribeSessionActivity((event) => {
  if (event.sessionId === sessionId) activityLog.push({ kind: event.kind, ms: Date.now() });
});
const originalWindow = windows.getMainWindow;
const originalHelper = locator.computerHelperPath;
const allowed = [
  "computer_request_guide",
  "computer_observe",
  "computer_locate",
  "computer_demo_step",
  "computer_finish",
];
const tools: {
  name: string;
  error: boolean;
  code?: string;
  diagnostic?: string;
  result: unknown;
  at: number;
}[] = [];
const tasks: ComputerTaskSnapshot[] = [];
const stream: PiAgentEvent[] = [];
let transportError = false;
let removeEvents = () => {};
const timeout = setTimeout(() => app.exit(1), 450_000);
const progress = setInterval(() => {
  void writeFile(
    path.join(report, "progress.json"),
    JSON.stringify({
      phase,
      tools: tools.map((tool) => ({
        name: tool.name,
        error: tool.error,
        result: tool.name === "computer_request_guide" ? tool.result : undefined,
      })),
      sharing: sessionId
        ? host.getComputerHost().broker.guideRequests.snapshot(sessionId)?.state
        : null,
      watched: coordinator.getWatchedSession() === sessionId,
      visible: win?.isVisible(),
      minimized: win?.isMinimized(),
      state: sessionId ? host.getComputerHost().broker.snapshot(sessionId)?.state : null,
    }),
  );
}, 2000);
app.on("window-all-closed", () => {});

function toolResult(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== "object" || !("content" in value) || !Array.isArray(value.content))
    return;
  for (const part of value.content) {
    if (part?.type !== "text" || typeof part.text !== "string") continue;
    try {
      return JSON.parse(part.text) as Record<string, unknown>;
    } catch {
      /* Provider/tool diagnostics are not exported. */
    }
  }
}

void app.whenReady().then(async () => {
  try {
    const cwd = path.join(agent, "guide-workspace");
    await mkdir(cwd, { recursive: true });
    await mkdir(path.join(agent, "extensions"), { recursive: true });
    await writeFile(
      path.join(agent, "extensions/guide-only.ts"),
      "export default function(pi) { const tools = " +
        JSON.stringify(allowed) +
        "; pi.on('session_start', () => pi.setActiveTools(tools)); pi.on('tool_call', (event) => { if (!tools.includes(event.toolName)) return { block: true, reason: 'Only read-only Guide tools are available in this acceptance session' }; }); }",
    );
    const flags = Object.fromEntries(
      Object.keys(settings.getSettings().nativeFeatures).map((key) => [
        key,
        ["computer", "plan", "newapi"].includes(key),
      ]),
    );
    settings.updateSettings({
      nativeFeatures: flags as ReturnType<typeof settings.getSettings>["nativeFeatures"],
    });
    win = new BrowserWindow({
      show: false,
      x: 1030,
      y: 30,
      width: 650,
      height: 700,
      webPreferences: {
        preload: path.join(root, "dist/preload/index.js"),
        contextIsolation: true,
        sandbox: false,
        nodeIntegration: false,
      },
    });
    const window = win;
    window.once("ready-to-show", () => window.show());
    window.on("hide", () =>
      evidence.push({ name: "acceptance window hidden", details: { phase, ms: Date.now() } }),
    );
    window.webContents.on("preload-error", (_event, _file, error) => {
      evidence.push({ name: "acceptance preload error", details: { message: error.message } });
    });
    windows.getMainWindow = () => window;
    locator.computerHelperPath = (paths) => originalHelper({ ...paths, appPath: root });
    ipc.registerComputerIpc();
    removeEvents = events.subscribeSessionEvents((message) => {
      if (message.sessionId !== sessionId) return;
      const incoming =
        message.type === "event"
          ? [message.payload]
          : message.type === "eventBatch"
            ? message.payload
            : [];
      if (message.type === "error") transportError = true;
      for (const event of incoming) {
        stream.push(event);
        if (event.type === "tool_execution_end")
          tools.push({
            name: event.toolName ?? "",
            error: !!event.isError,
            code: /COMPUTER_[A-Z_]+|Computer helper: [a-z_]+/.exec(
              JSON.stringify(event.result),
            )?.[0],
            diagnostic:
              event.isError &&
              event.result &&
              typeof event.result === "object" &&
              "content" in event.result &&
              Array.isArray(event.result.content)
                ? event.result.content
                    .filter((part: { type: string; text?: string }) => part.type === "text")
                    .map((part: { text?: string }) => part.text)
                    .join("\n")
                    .slice(0, 1600)
                : undefined,
            result: toolResult(event.result),
            at: Date.now(),
          });
      }
    });
    const broker = host.getComputerHost().broker;
    const run = broker.run.bind(broker);
    broker.run = async (...args) => {
      try {
        return await run(...args);
      } catch (error) {
        evidence.push({
          name: "host rejection",
          details: {
            action: args[2].action,
            code:
              error instanceof Error
                ? /^(?:COMPUTER_[A-Z_]+|Computer helper: [a-z_]+)$/.exec(error.message)?.[0]
                : undefined,
          },
        });
        throw error;
      }
    };
    // Observe pushed snapshots without changing their production transport or contents.
    const send = window.webContents.send.bind(window.webContents);
    window.webContents.send = (channel, ...args: unknown[]) => {
      if (channel === "pidesk:computer:changed")
        tasks.push(structuredClone(args[0]) as ComputerTaskSnapshot);
      if (channel === "pidesk:computer:guideChanged") {
        const snapshot = args[0] as ComputerGuideRequestSnapshot;
        evidence.push({
          name: "sharing state",
          details: { state: snapshot.state, reason: snapshot.reason, ms: Date.now() },
        });
      }
      send(channel, ...args);
    };
    phase = "BROWSER_START";
    browser = await startGuideBrowser(
      temp,
      process.env.PIDESK_GUIDE_BROWSER === "edge" ? "edge" : "chrome",
    );
    const page = browser;
    phase = "SESSION_START";
    sessionId = await api.startSession({ cwd });
    const id = sessionId;
    coordinator.noteWatchedSession(id);
    coordinator.markRuntimeReady(id);
    await api.setSessionModel(id, "newapi", model);
    const { levels } = (await api.fetchAvailableThinkingLevels(id)) as { levels: string[] };
    if (levels.includes("low")) await api.setThinkingLevel(id, "low");
    await api.promptSession(id, "/plan on", { source: "local" });
    const state = (await api.fetchSessionState(id, 30000)) as {
      sessionFile: string;
      model: { id: string; input: string[] };
      computerPermission: string;
      computerGuideAvailable: boolean;
      thinkingLevel: string;
    };
    assert.equal(state.model.id, model);
    assert.ok(state.model.input.includes("image") && state.computerGuideAvailable);
    assert.equal(state.computerPermission, "read");
    await window.loadFile(path.join(__dirname, "index.html"), { query: { session: id } });
    window.show();
    await guideUntil(
      async () => (window.isVisible() ? true : undefined),
      "GUIDE_ACCEPTANCE_VISIBLE",
    );
    await guideUntil(
      async () =>
        (await window.webContents.executeJavaScript(
          "!!window.pidesk?.computer && !!document.querySelector('h2')",
        ))
          ? true
          : undefined,
      "GUIDE_ACCEPTANCE_RENDERED",
    );
    const js = <T>(source: string) => window.webContents.executeJavaScript(source) as Promise<T>;
    const button = async (label: string) => {
      await guideUntil(
        async () =>
          (await js<boolean>(
            "(() => { const b = [...document.querySelectorAll('button')].find(e => e.textContent === " +
              JSON.stringify(label) +
              "); return !!b && !b.disabled; })()",
          ))
            ? true
            : undefined,
        "GUIDE_UI_BUTTON",
      );
      await js(
        "[...document.querySelectorAll('button')].find(e => e.textContent === " +
          JSON.stringify(label) +
          ").click()",
      );
    };
    const sharing = () => broker.guideRequests.snapshot(id);
    const choose = async (value: ComputerGuideRequestSnapshot, title: string) => {
      const choice = value.choices.filter((item) => item.title.includes(title));
      assert.equal(
        choice.length,
        1,
        "Only the new disposable browser's requested title is selected",
      );
      if (value.complete && value.choices.length === 1) return;
      await guideUntil(
        async () =>
          (await js<boolean>("!!document.querySelector('[role=combobox]')")) ? true : undefined,
        "GUIDE_UI_SELECTION",
      );
      await js("document.querySelector('[role=combobox]').click()");
      await guideUntil(
        async () =>
          (await js<boolean>(
            "[...document.querySelectorAll('[role=option]')].some(e => e.textContent.includes(" +
              JSON.stringify(title) +
              "))",
          ))
            ? true
            : undefined,
        "GUIDE_UI_OPTION",
      );
      await js(
        "[...document.querySelectorAll('[role=option]')].find(e => e.textContent.includes(" +
          JSON.stringify(title) +
          ")).click()",
      );
    };
    const waitSharing = () =>
      guideUntil(
        async () => {
          const value = sharing();
          if (value && ["unavailable", "invalidated", "failed", "busy"].includes(value.state))
            throw new Error(`GUIDE_REQUEST_${value.state.toUpperCase()}`);
          return value?.state === "choosing" ? value : undefined;
        },
        "GUIDE_REQUEST_MISSING",
        100_000,
      );
    const startTurn = async (reset = false) => {
      stream.length = 0;
      assert.equal(
        await api.promptSession(
          id,
          (reset ? "我已把页面恢复到了未展开‘桌面引导’的使用说明页。请重新开始这次引导。" : "") +
            "我在" +
            (process.env.PIDESK_GUIDE_BROWSER === "edge" ? "Microsoft Edge" : "Google Chrome") +
            "里打开了 PiDesk 使用说明页面。请一步步在窗口上标出来，先教我展开“桌面引导”，再打开其中的“查看隐私说明”。我自己操作，你看到隐私说明打开后告诉我就好。",
          { source: "local" },
        ),
        "started",
      );
    };
    const checkTurn = () => {
      assert.ok(!transportError && api.hasSession(id), "GUIDE_SESSION_LOST");
      assert.ok(
        stream.filter((event) => event.type === "tool_execution_start").length <= 24,
        "GUIDE_TOOL_BUDGET",
      );
      const failure = stream.find(
        (event) =>
          event.type === "message_end" &&
          event.message.role === "assistant" &&
          event.message.stopReason === "error",
      );
      if (failure) throw new Error("GUIDE_MODEL_ERROR");
      const unexpected = stream.find(
        (event) => event.type === "tool_execution_start" && !allowed.includes(event.toolName),
      );
      assert.ok(!unexpected, "GUIDE_NON_READONLY_TOOL");
    };
    const settled = () => stream.some((event) => event.type === "agent_settled");
    const finishTurn = async () => {
      await guideUntil(
        async () => {
          checkTurn();
          return settled() ? true : undefined;
        },
        "GUIDE_TURN_TIMEOUT",
        100_000,
      );
      assert.equal(broker.snapshot(id), null);
    };

    phase = "ORIGINAL_QUESTION";
    await startTurn();
    let candidate = await waitSharing();
    assert.equal(broker.snapshot(id), null);
    assert.equal(tasks.length, 0, "No capture/task exists before consent");
    assert.ok(
      candidate.choices.some((item) => item.title.includes(page.title)) &&
        candidate.choices.some((item) => item.title.includes(page.otherTitle)),
    );
    await writeFile(
      path.join(report, "confirmation.png"),
      (await window.webContents.capturePage()).toPNG(),
    );
    phase = "CLOSED_CANDIDATE";
    await choose(candidate, page.otherTitle);
    await page.closeOther();
    await delay(200);
    await button("共享并开始引导");
    candidate = await guideUntil(async () => {
      const value = sharing();
      return value?.state === "choosing" && value.reason === "target_changed" ? value : undefined;
    }, "GUIDE_CLOSED_CANDIDATE");
    assert.equal(broker.snapshot(id), null);
    assert.ok(!candidate.choices.some((item) => item.title.includes(page.otherTitle)));
    evidence.push({
      name: "multiple windows and selected window closed before confirmation",
      details: { granted: false, refreshed: true },
    });
    phase = "TITLE_CHANGED";
    await choose(candidate, page.title);
    const renamed = `${page.title} 已更新`;
    await page.rename(renamed);
    await guideUntil(async () => {
      const value = await client?.request("guideWindows", undefined);
      return value?.windows.some(
        (item) => item.target.pid === page.pid && item.title.includes(renamed),
      )
        ? true
        : undefined;
    }, "GUIDE_NATIVE_TITLE");
    await button("共享并开始引导");
    candidate = await guideUntil(async () => {
      const value = sharing();
      return value?.state === "choosing" &&
        value.reason === "target_changed" &&
        value.choices.some((item) => item.title.includes(renamed))
        ? value
        : undefined;
    }, "GUIDE_TITLE_RECONFIRM");
    assert.equal(broker.snapshot(id), null);
    await choose(candidate, renamed);
    await button("共享并开始引导");
    evidence.push({
      name: "changed title requires fresh confirmation",
      details: { oldSelectionGranted: false },
    });
    phase = "MODEL_GUIDANCE";
    const followed = new Set<string>();
    const deadline = Date.now() + 160_000;
    while (!settled()) {
      checkTurn();
      assert.ok(Date.now() < deadline, "GUIDE_STEPS_TIMEOUT");
      const task = broker.snapshot(id);
      if (task?.guide?.state === "waiting" && !followed.has(task.guide.id)) {
        assert.equal(task.permission, "read");
        followed.add(task.guide.id);
        assert.ok(followed.size <= 2, "GUIDE_REPEATED_STEPS");
        const mark = annotations.get(task.guide.id);
        const observation = mark && observations.get(mark.observationId);
        assert.ok(mark && observation, "GUIDE_MARK_EVIDENCE");
        assert.ok(observation.image, "GUIDE_SCREENSHOT_REQUIRED");
        const expected = followed.size === 1 ? "桌面引导" : "查看隐私说明";
        const targets = observation.elements.filter(
          (element) =>
            element.name === expected &&
            !element.offscreen &&
            element.bounds[2] > 0 &&
            element.bounds[3] > 0,
        );
        assert.ok(targets.length, "GUIDE_EXPECTED_CONTROL");
        const correct = mark.marks.some((item) =>
          targets.some((element) => {
            const [x, y, width, height] = element.bounds;
            const left = x - observation.geometry.bounds[0];
            const top = y - observation.geometry.bounds[1];
            if (item.kind === "arrow")
              return (
                item.to[0] >= left - 8 &&
                item.to[0] <= left + width + 8 &&
                item.to[1] >= top - 8 &&
                item.to[1] <= top + height + 8
              );
            const [bx, by, bw, bh] = item.bounds;
            const intersection =
              Math.max(0, Math.min(bx + bw, left + width) - Math.max(bx, left)) *
              Math.max(0, Math.min(by + bh, top + height) - Math.max(by, top));
            return intersection >= width * height * 0.7 && bw * bh <= width * height * 4;
          }),
        );
        assert.ok(correct, "GUIDE_MARK_TARGET");
        const layer = await page.snapshotLayer(mark.target.hwnd);
        assert.equal(layer.value.visible, 1, "GUIDE_LAYER_VISIBLE");
        assert.equal(layer.value.printed, true, "GUIDE_LAYER_PRINTED");
        assert.ok(
          (layer.value.accentPixels ?? 0) > 50 && (layer.value.textPixels ?? 0) > 10,
          "GUIDE_LAYER_PIXELS",
        );
        await writeFile(path.join(report, `step-${followed.size}-layer.bmp`), layer.bitmap);
        await writeFile(
          path.join(report, `step-${followed.size}.jpg`),
          Buffer.from(observation.image.base64, "base64"),
        );
        await writeFile(
          path.join(report, `step-${followed.size}.json`),
          JSON.stringify(
            {
              description: task.guide.description,
              expected,
              marks: mark.marks,
              geometry: observation.geometry,
              controls: targets.map(({ name, bounds }) => ({ name, bounds })),
              correct,
              layer: layer.value,
            },
            null,
            2,
          ),
        );
        await delay(250);
        await page.click(followed.size === 1 ? "#guide > summary" : "#privacy");
        if (followed.size === 1)
          assert.equal(
            await page.evaluate<boolean>("document.querySelector('details').open"),
            true,
          );
        else
          await guideUntil(
            async () =>
              (await page
                .evaluate<string>("document.title")
                .then((value) => value.includes("隐私说明")))
                ? true
                : undefined,
            "GUIDE_FINAL_PAGE",
          );
      }
      await delay(30);
    }
    assert.equal(followed.size, 2, "GUIDE_TWO_STEPS_REQUIRED");
    const demos = tools.filter((tool) => tool.name === "computer_demo_step" && !tool.error);
    assert.equal(demos.length, 2);
    const captures = tasks.filter(
      (task, index) => task.observations > (tasks[index - 1]?.observations ?? 0),
    );
    assert.ok(captures.length >= 3, "Guide steps must receive independent observations");
    assert.ok(
      demos.every(
        (tool) => tool.result && typeof tool.result === "object" && "observation" in tool.result,
      ),
    );
    await finishTurn();
    await writeFile(
      path.join(report, "guidance.json"),
      JSON.stringify(
        {
          question: stream.filter(
            (event) => event.type === "message_end" && event.message.role === "user",
          ).length,
          steps: tasks
            .filter((task) => task.guide?.state === "waiting")
            .map((task) => task.guide?.description)
            .filter((value, index, all) => all.indexOf(value) === index),
          tools,
        },
        null,
        2,
      ),
    );
    evidence.push({
      name: "original question, actual confirmation component, two model annotations, simulated user clicks and fresh next-step evidence",
      details: {
        steps: 2,
        captures: captures.length,
        model: state.model.id,
        browser: page.product,
        computerActions: 0,
        physicalInput: false,
      },
    });

    phase = "CANCEL_DURING_APPROVAL";
    await page.reset();
    await startTurn(true);
    candidate = await waitSharing();
    const priorTools = tools.length;
    const priorCaptures = observations.size;
    await choose(candidate, page.title);
    let enter!: () => void;
    let release!: () => void;
    const entered = new Promise<void>((resolve) => {
      enter = resolve;
    });
    searchGate = {
      entered: enter,
      wait: new Promise<void>((resolve) => {
        release = resolve;
      }),
    };
    releaseSearch = release;
    const oldChoice = candidate.choices.find((item) => item.title.includes(page.title));
    assert.ok(oldChoice);
    const oldDecision = {
      sessionId: id,
      requestId: candidate.requestId,
      action: "approve",
      choiceId: oldChoice.choiceId,
    };
    await button("共享并开始引导");
    await entered;
    assert.equal(sharing()?.state, "starting");
    await button("取消");
    await finishTurn();
    assert.equal(sharing()?.state, "cancelled");
    assert.equal(observations.size, priorCaptures);
    assert.ok(tools.slice(priorTools).every((tool) => tool.name === "computer_request_guide"));
    evidence.push({
      name: "cancel during real native approval settles without capture or reprompt",
      details: { state: sharing()?.state },
    });

    phase = "CLOSE_WHILE_GUIDING";
    await startTurn(true);
    candidate = await waitSharing();
    const currentRequestId = candidate.requestId;
    release();
    releaseSearch = undefined;
    await delay(150);
    assert.equal(sharing()?.requestId, currentRequestId);
    assert.equal(sharing()?.state, "choosing");
    assert.equal(broker.snapshot(id), null);
    const lateDecision = await js<{ ok: boolean }>(
      `window.pidesk.computer.guideDecide(${JSON.stringify(oldDecision)})`,
    );
    assert.equal(lateDecision.ok, false);
    assert.equal(sharing()?.requestId, currentRequestId);
    evidence.push({
      name: "late native result and old approval cannot grant or stop the next real request",
      details: { lateApprovalRejected: true, newRequestPreserved: true },
    });
    await choose(candidate, page.title);
    await button("共享并开始引导");
    await guideUntil(
      async () => {
        checkTurn();
        return broker.snapshot(id)?.guide?.state === "waiting" ? true : undefined;
      },
      "GUIDE_CLOSE_WAITING",
      100_000,
    );
    await page.closeTarget();
    await guideUntil(
      async () => (broker.snapshot(id) === null ? true : undefined),
      "GUIDE_CLOSED_TASK_RELEASE",
      10000,
    );
    await finishTurn();
    assert.ok(
      tasks.some((task) => task.state === "stopped" && task.reason === "target_unavailable"),
    );
    evidence.push({
      name: "closed window clears annotation and releases sharing",
      details: { task: null, replacementGranted: false },
    });

    phase = "JSONL";
    const jsonl = await readFile(state.sessionFile, "utf8");
    assert.ok(jsonl.includes('"type":"image"'));
    assert.ok(!jsonl.includes(page.otherTitle), "Unselected candidate is local only");
    assert.ok(!/"(?:choiceId|hwnd|created)":/.test(jsonl));
    assert.ok(!tools.some((tool) => tool.name === "computer_act"));
    phase = "COMPLETE";
    await writeFile(
      path.join(report, "result.json"),
      JSON.stringify(
        {
          status: "passed",
          phase,
          model,
          at: new Date().toISOString(),
          browser: page.product,
          thinkingLevel: state.thinkingLevel,
          environment: process.env.PIDESK_GUIDE_PACKAGED ? "win-unpacked" : "development",
          evidence,
          pending: [
            "physical keyboard/mouse",
            "animation-heavy applications",
            "lock/sleep",
            "other Windows/display layouts",
          ],
        },
        null,
        2,
      ),
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : "";
    const code = /^(?:GUIDE_[A-Za-z0-9_]+|COMPUTER_[A-Z_]+)/.exec(message)?.[0];
    await writeFile(
      path.join(report, "result.json"),
      JSON.stringify(
        {
          status: "failed",
          phase,
          code,
          at: new Date().toISOString(),
          model,
          evidence,
          progress: stream
            .filter((event) => event.type === "tool_execution_start")
            .map((event) => event.toolName),
          toolErrors: tools
            .filter((tool) => tool.error)
            .map((tool) => ({
              tool: tool.name,
              code: tool.code,
              diagnostic: tool.diagnostic,
              result: tool.result,
            })),
          taskStates: tasks.map(({ state, reason, guide, observations }) => ({
            state,
            reason,
            guide,
            observations,
          })),
          calls: stream.filter(
            (event) =>
              event.type === "tool_execution_start" && event.toolName === "computer_demo_step",
          ),
          activity: activityLog,
          visible: win?.isVisible(),
          minimized: win?.isMinimized(),
          watched: coordinator.getWatchedSession() === sessionId,
        },
        null,
        2,
      ),
    );
    process.exitCode = 1;
  } finally {
    releaseSearch?.();
    if (sessionId) {
      host.getComputerHost().broker.stop(sessionId);
      api.disposeSession(sessionId);
      await api.waitForSessionDisposal(sessionId);
    }
    host.getComputerHost().dispose();
    coordinator.noteWatchedSession(null);
    removeEvents();
    removeActivity();
    await browser?.close();
    windows.getMainWindow = originalWindow;
    locator.computerHelperPath = originalHelper;
    native.startComputerHelper = originalNative;
    win?.destroy();
    clearTimeout(timeout);
    clearInterval(progress);
    app.exit(process.exitCode ? 1 : 0);
  }
});
