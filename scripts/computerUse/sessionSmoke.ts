import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import type { ComputerNativeAction, ComputerObservation } from "../../src/shared/computer/protocol";
import type { PiAgentEvent } from "../../src/shared/ipc";

/** Real SDK + production host and helper, using only the dedicated native fixture. */
export async function checkComputerSession(win: BrowserWindow): Promise<void> {
  const root = process.env.PIDESK_P0_ROOT;
  const agent = process.env.PI_CODING_AGENT_DIR;
  const fixtureExe = process.env.PIDESK_COMPUTER_FIXTURE;
  assert.ok(root && agent && fixtureExe);
  const main = (file: string) => path.join(root, "dist/main", file);
  const cwd = path.join(agent, "computer-workspace");
  await mkdir(cwd, { recursive: true });
  await mkdir(agent, { recursive: true });

  const fixture = spawn(fixtureExe, [], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
  fixture.stderr.resume();
  let fixtureOutput = "";
  let secondFixture: ReturnType<typeof spawn> | undefined;
  let secondOutput = "";
  let crossTargets: string[] = [];
  let crossReviews = 0;
  let crossActions = 0;
  fixture.stdout.setEncoding("utf8");
  const ready = new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("Computer SDK fixture timed out")), 5000);
    fixture.once("error", (error) => {
      clearTimeout(timer);
      reject(error);
    });
    fixture.stdout.on("data", (chunk: string) => {
      fixtureOutput += chunk;
      if (fixtureOutput.includes("ready pid=")) {
        clearTimeout(timer);
        resolve();
      }
    });
  });
  let round = 0;
  let request = 0;
  let imageSent = false;
  let observationId = "";
  let fixtureElement = "";
  let modelError: unknown;
  let executionVerified = false;
  let backgroundVerified = false;
  let backgroundRead = false;
  let completionReviews = 0;
  const server = createServer(async (req, res) => {
    try {
      assert.equal(req.url, "/v1/chat/completions");
      let text = "";
      for await (const chunk of req) text += chunk;
      const body = JSON.parse(text) as {
        tools?: { function: { name: string } }[];
        messages: { role: string; content: unknown }[];
      };
      if (
        body.messages.some(
          (m) =>
            m.role === "system" &&
            typeof m.content === "string" &&
            m.content.startsWith("Independently verify completion of a local desktop task"),
        )
      ) {
        assert.ok(round === 3 || round === 4 || round === 14);
        assert.equal(body.tools?.length ?? 0, 0, "completion review has no executable tools");
        const users = body.messages.filter((m) => m.role === "user");
        assert.equal(users.length, 1, "review uses only isolated task evidence");
        const content = users[0].content as { type: string; text?: string }[];
        assert.ok(Array.isArray(content));
        const data = content.filter((c) => c.type === "text").map((c) => JSON.parse(c.text ?? ""));
        const goal = data.find((d) => d.originalGoal);
        assert.equal(
          goal?.originalGoal,
          round === 14
            ? "Update both dedicated applications and verify each result"
            : round === 3
              ? "Enter bilingual fixture text and verify the result"
              : "Enter background bilingual fixture text and verify the result",
        );
        assert.equal(goal.criteria[0].kind, round === 3 ? "visual" : "semantic");
        assert.equal(content.filter((c) => c.type === "image_url").length, round === 3 ? 2 : 0);
        const before = data.find((d) => d.stage === "baseline");
        const after = data.find((d) => d.stage === "fresh");
        const expected =
          round === 14
            ? after.controls.find((c: { automationId: string }) => c.automationId === "1")?.value
            : round === 3
              ? "SDK 前台 English"
              : "SDK 后台 English";
        if (round === 14) {
          assert.ok(["Cross app A", "Cross app B"].includes(expected));
          assert.ok(["stage", "task"].includes(goal.scope));
          if (goal.scope === "task") assert.equal(goal.stages.length, 2);
        }
        assert.notEqual(
          before.controls.find((c: { automationId: string }) => c.automationId === "1")?.value,
          expected,
        );
        assert.equal(
          after.controls.find((c: { automationId: string }) => c.automationId === "1")?.value,
          expected,
        );
        assert.ok(data.every((d) => !JSON.stringify(d).includes("hwnd")));
        if (round === 14) crossReviews++;
        else completionReviews++;
        res.writeHead(200, { "Content-Type": "text/event-stream" });
        for (const [delta, finish_reason] of [
          [
            {
              role: "assistant",
              content: JSON.stringify({
                goal: "met",
                criteria: [
                  {
                    before: "not_met",
                    after: "met",
                    evidence: `The requested result is visible: ${expected}`,
                  },
                ],
              }),
            },
            null,
          ],
          [{}, "stop"],
        ])
          res.write(
            `data: ${JSON.stringify({ id: `review-${round}`, object: "chat.completion.chunk", model: "fixture-vision", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
          );
        res.end("data: [DONE]\n\n");
        return;
      }
      const registered = (body.tools ?? []).map((tool) => tool.function.name);
      assert.ok(
        registered.includes("computer_observe"),
        `Expected desktop tools in round ${round}, request ${request + 1}; registered: ${registered.join(", ")}`,
      );
      assert.equal(registered.includes("computer_act"), [3, 4, 14].includes(round));
      assert.ok(registered.includes("computer_windows"));
      assert.ok(registered.includes("computer_select_window"));
      assert.ok(registered.includes("computer_finish"));
      assert.deepEqual(
        registered.filter((name) => name.startsWith("computer_")).sort(),
        [
          "computer_windows",
          "computer_select_window",
          "computer_observe",
          "computer_locate",
          "computer_finish",
          ...([3, 4, 14].includes(round) ? ["computer_act"] : []),
        ].sort(),
      );
      request++;
      const lastTool = body.messages.filter((message) => message.role === "tool").at(-1);
      if (
        typeof lastTool?.content === "string" &&
        /^Application service [a-z ]+$/.test(lastTool.content)
      )
        throw new Error(
          `SDK desktop tool failed in round ${round}, request ${request}: ${lastTool.content}`,
        );
      const emit = (delta: object, finish_reason: string | null = null) =>
        res.write(
          `data: ${JSON.stringify({ id: `computer-${round}-${request}`, object: "chat.completion.chunk", model: "fixture-vision", choices: [{ index: 0, delta, finish_reason }] })}\n\n`,
        );
      res.writeHead(200, { "Content-Type": "text/event-stream" });
      emit({ role: "assistant" });
      const call = (name: string, args: object) => {
        emit({
          tool_calls: [
            {
              index: 0,
              id: `tool-${round}-${request}`,
              type: "function",
              function: { name, arguments: JSON.stringify(args) },
            },
          ],
        });
        emit({}, "tool_calls");
      };
      if (round === 14) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        const value = request === 1 ? undefined : JSON.parse(String(tool?.content));
        const observation = value?.observation ?? value;
        const field = observation?.elements?.find(
          (e: { automationId: string }) => e.automationId === "1",
        );
        if (request === 1) call("computer_windows", { query: "PiDesk Computer Fixture" });
        else if (request === 2) {
          assert.equal(value.kind, "windows");
          assert.equal(value.windows.length, 2);
          assert.ok(!/hwnd|created|"pid"/.test(String(tool?.content)));
          crossTargets = value.windows.map((window: { id: string }) => window.id);
          call("computer_select_window", { windowId: crossTargets[0] });
        } else if (request === 3 || request === 7) {
          assert.ok(field);
          assert.equal(observation.source, "uia");
          call("computer_act", {
            observationId: observation.observationId,
            description: "Update a dedicated application",
            action: {
              kind: "type",
              elementId: field.id,
              mode: "replace",
              text: request === 3 ? "Cross app A" : "Cross app B",
            },
          });
        } else if (request === 4 || request === 8) {
          assert.equal(value.receipt.status, "executed");
          const button = observation.elements.find(
            (e: { automationId: string }) => e.automationId === "3",
          );
          assert.ok(button);
          call("computer_act", {
            observationId: observation.observationId,
            description: "Record independent application readback",
            action: { kind: "click", elementId: button.id },
          });
        } else if (request === 5 || request === 9) {
          const expected = request === 5 ? "Cross app A" : "Cross app B";
          assert.equal(field.value, expected);
          call("computer_finish", {
            windowId: request === 5 ? crossTargets[0] : crossTargets[1],
            observationId: observation.observationId,
            summary: request === 5 ? "First application complete" : "Both applications complete",
            ...(request === 5 ? { checkpoint: true } : {}),
            checks: [{ elementId: field.id, property: "value", equals: expected }],
            criteria: [{ kind: "semantic", condition: `The Name field displays ${expected}` }],
          });
        } else if (request === 6) {
          assert.equal(value.status, "checkpoint");
          call("computer_select_window", { windowId: crossTargets[1] });
        } else {
          assert.equal(request, 10);
          assert.equal(value.status, "verified");
          emit({ content: "Both applications independently verified." });
          emit({}, "stop");
        }
      } else if (round >= 9 && request === 1) {
        call("computer_windows", { query: "PiDesk Computer Fixture" });
      } else if (round >= 9) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        if (round === 9) {
          assert.equal(tool.content, request === 2 ? "COMPUTER_CONSENT" : "COMPUTER_AUTHORITY");
          if (request === 2) call("computer_windows", { query: "PiDesk Computer Fixture" });
          else {
            emit({ content: "Continue with text help after cancellation." });
            emit({}, "stop");
          }
        } else {
          assert.equal(tool.content, "COMPUTER_AUTHORITY");
          emit({ content: "Only an original local input can request sharing." });
          emit({}, "stop");
        }
      } else if (request === 1) {
        call("computer_observe", {});
      } else if (round === 5) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        const value = JSON.parse(tool.content);
        assert.equal(value.permission, "read");
        assert.equal(value.technique, "background");
        if (request === 2) {
          assert.equal(value.source, "uia");
          assert.equal(value.image, undefined);
          call("computer_locate", {
            observationId: value.observationId,
            selector: { automationId: "1", role: 50004 },
          });
        } else {
          assert.equal(request, 3);
          assert.equal(value.status, "matched");
          backgroundRead = true;
          emit({ content: "Read-only background suggestion" });
          emit({}, "stop");
        }
      } else if (round === 3 || round === 4) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        assert.ok(
          tool.content.trimStart().startsWith("{"),
          `Expected tool JSON in round ${round}, request ${request}; error: ${/^(COMPUTER_[A-Z_]+|Application service [a-z ]+)$/.test(tool.content) ? tool.content : "non-JSON result"}`,
        );
        const value = JSON.parse(tool.content);
        const o = value.observation ?? value;
        const background = round === 4;
        const expected = background ? "SDK 后台 English" : "SDK 前台 English";
        const firstType = background ? 3 : 2;
        const clickAt = background ? 11 : 9;
        if (value.kind === "action") {
          assert.equal(
            value.receipt.status,
            "executed",
            `SDK round ${round}, request ${request}: ${value.receipt.reason ?? value.receipt.status}`,
          );
          assert.ok(o.captureStartedAtMs > value.receipt.finishedAtMs);
          if (background) {
            assert.equal(o.source, "uia");
            assert.equal(o.image, undefined);
            assert.equal(win.isFocused(), true, "background preserves the other foreground window");
          }
        }
        if (background && (request === 2 || request === 10)) {
          call("computer_locate", {
            observationId: o.observationId,
            selector: {
              automationId: request === 2 ? "1" : "3",
              role: request === 2 ? 50004 : 50000,
            },
          });
        } else if (request >= firstType && request < firstType + 7) {
          const n = request - firstType + 1;
          const input =
            value.element ??
            o.elements.find((e: { automationId: string }) => e.automationId === "1");
          assert.ok(input);
          call("computer_act", {
            observationId: o.observationId,
            description: `Automatic bilingual step ${n}`,
            action: {
              kind: "type",
              elementId: input.id,
              mode: "replace",
              text: n === 7 ? expected : `${expected} ${n}`,
            },
          });
        } else if (request === clickAt) {
          const button =
            value.element ??
            o.elements.find((e: { automationId: string }) => e.automationId === "3");
          assert.ok(button);
          call("computer_act", {
            observationId: o.observationId,
            description: "Invoke the fixture once as the eighth automatic action",
            action: { kind: "click", elementId: button.id },
          });
        } else if (request === clickAt + 1) {
          const input = o.elements.find((e: { automationId: string }) => e.automationId === "1");
          assert.equal(input?.value, expected);
          call("computer_finish", {
            observationId: o.observationId,
            summary: "Eight automatic actions completed with bilingual readback",
            checks: [{ elementId: input.id, property: "value", equals: expected }],
            criteria: [
              {
                kind: background ? "semantic" : "visual",
                condition: "The Name field displays the requested bilingual text",
              },
            ],
          });
        } else {
          assert.equal(value.status, "verified");
          assert.equal(value.verification.method, "model");
          if (background) backgroundVerified = true;
          else executionVerified = true;
          emit({ content: "Verified eight automatic actions" });
          emit({}, "stop");
        }
      } else if (round === 0 && request === 2) {
        imageSent = text.includes("data:image/jpeg;base64,");
        assert.ok(imageSent, "the SDK must deliver the native frame to the vision adapter");
        for (const message of body.messages) {
          if (message.role !== "tool" || typeof message.content !== "string") continue;
          try {
            const value = JSON.parse(message.content);
            if (typeof value.observationId !== "string") continue;
            observationId = value.observationId;
            fixtureElement = value.elements.find(
              (element: { automationId: string }) => element.automationId === "3",
            )?.id;
            assert.equal(
              value.elements.some(
                (element: { automationId: string }) => element.automationId === "2",
              ),
              false,
            );
          } catch (error) {
            if (error instanceof assert.AssertionError) throw error;
          }
        }
        assert.ok(observationId && fixtureElement);
        assert.ok(!text.includes("fixture-secret"));
        call("computer_locate", {
          observationId,
          selector: { automationId: "3", role: 50000 },
        });
      } else {
        if (round === 0) {
          const tool = body.messages.filter((message) => message.role === "tool").at(-1);
          assert.ok(typeof tool?.content === "string");
          const location = JSON.parse(tool.content);
          assert.equal(location.status, "matched");
          assert.equal(location.element.id, fixtureElement);
        } else {
          // A fresh task cannot be activated by remote or origin-less prompts.
          const tool = body.messages.filter((message) => message.role === "tool").at(-1);
          assert.ok(JSON.stringify(tool).includes("COMPUTER_AUTHORITY"));
        }
        emit({
          content:
            round === 0
              ? "Observed and located the button; press it yourself"
              : "Desktop access denied",
        });
        emit({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    } catch (error) {
      modelError ??= error;
      if (!res.headersSent) res.writeHead(500);
      res.end();
    }
  });
  const windows: typeof import("../../src/main/window/createMainWindow") = require(
    main("window/createMainWindow.js"),
  );
  const getWindow = windows.getMainWindow;
  const locator: typeof import("../../src/main/computer/helperPath") = require(
    main("computer/helperPath.js"),
  );
  const getHelperPath = locator.computerHelperPath;
  // The verification shell lives outside the app; retain the production resource lookup.
  locator.computerHelperPath = (paths) => getHelperPath({ ...paths, appPath: root });
  windows.getMainWindow = () => win;
  const api: typeof import("../../src/main/session/piSession") = require(
    main("session/piSession.js"),
  );
  const events: typeof import("../../src/main/session/sessionEvents") = require(
    main("session/sessionEvents.js"),
  );
  const coordinator: typeof import("../../src/main/session/runtimeCoordinator") = require(
    main("session/runtimeCoordinator.js"),
  );
  const settings: typeof import("../../src/main/settings/settings") = require(
    main("settings/settings.js"),
  );
  const helpers: typeof import("../../src/main/computer/helperClient") = require(
    main("computer/helperClient.js"),
  );
  const startHelper = helpers.startComputerHelper;
  const dispatched = new Map<number, number>();
  helpers.startComputerHelper = (...args) => {
    const client = startHelper(...args);
    const request = client.request.bind(client);
    let observed: ComputerObservation | undefined;
    client.request = async (method, params, signal) => {
      if (method === "act") {
        try {
          const action = params as ComputerNativeAction;
          assert.ok(
            round === 3 || round === 4 || round === 14,
            "only fixture execution rounds may dispatch",
          );
          assert.ok(observed);
          assert.deepEqual(action.target, observed.target);
          assert.equal(action.observationId, observed.observationId);
          const n = (dispatched.get(round) ?? 0) + 1;
          const a = action.action;
          const control =
            "elementId" in a ? observed.elements.find((e) => e.id === a.elementId) : undefined;
          if (round === 14) {
            const pids = [fixtureOutput, secondOutput].map((text) =>
              Number(/ready pid=([0-9]+)/.exec(text)?.[1]),
            );
            assert.ok(pids.includes(action.target.pid));
            assert.equal(action.mode, "background");
            assert.ok(n <= 4);
            assert.equal(control?.automationId, n % 2 ? "1" : "3");
            if (n % 2) {
              assert.equal(a.kind, "type");
              if (a.kind !== "type") throw new Error("Invalid cross-application fixture action");
              assert.equal(a.text, n === 1 ? "Cross app A" : "Cross app B");
              assert.equal(a.mode, "replace");
            } else assert.equal(a.kind, "click");
            crossActions++;
          } else if (n <= 7) {
            assert.equal(control?.automationId, "1");
            const expected = round === 3 ? "SDK 前台 English" : "SDK 后台 English";
            assert.equal(a.kind, "type");
            if (a.kind !== "type") throw new Error("Invalid fixture action");
            assert.equal(a.mode, "replace");
            assert.equal(a.text, n === 7 ? expected : `${expected} ${n}`);
          } else {
            assert.equal(n, 8);
            assert.equal(control?.automationId, "3");
            assert.equal(a.kind, "click");
          }
          dispatched.set(round, n);
        } catch (error) {
          modelError ??= error;
          throw error;
        }
      }
      const result = await request(method, params, signal);
      if (method === "desktopWindows" && round === 14) {
        const page =
          result as import("../../src/shared/computer/protocol").ComputerNativeWindowPage;
        const pids = [fixtureOutput, secondOutput].map((text) =>
          Number(/ready pid=([0-9]+)/.exec(text)?.[1]),
        );
        return {
          ...page,
          windows: page.windows.filter((window) => pids.includes(window.target.pid)),
        };
      }
      if (method === "observe" || method === "observeControls")
        observed = result as ComputerObservation;
      return result;
    };
    return client;
  };
  const host: typeof import("../../src/main/computer/computerHost") = require(
    main("computer/computerHost.js"),
  );
  const remote: typeof import("../../src/main/remote/readAdapter") = require(
    main("remote/readAdapter.js"),
  );
  const stream: PiAgentEvent[] = [];
  let sessionId: string | undefined;
  const unsubscribe = events.subscribeSessionEvents((message) => {
    if (message.type === "event") stream.push(message.payload);
    if (message.type === "eventBatch") stream.push(...message.payload);
  });
  try {
    await ready;
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    assert.ok(address && typeof address !== "string");
    await writeFile(
      path.join(agent, "settings.json"),
      JSON.stringify({
        defaultProvider: "computer-fixture",
        defaultModel: "fixture-vision",
        defaultProjectTrust: "never",
        retry: { enabled: false },
        // This deterministic endpoint handles desktop turns and completion review only.
        compaction: { enabled: false },
      }),
    );
    await writeFile(
      path.join(agent, "models.json"),
      JSON.stringify({
        providers: {
          "computer-fixture": {
            api: "openai-completions",
            baseUrl: `http://127.0.0.1:${address.port}/v1`,
            apiKey: "isolated-fixture",
            models: [
              {
                id: "fixture-vision",
                name: "Local Vision Fixture",
                reasoning: false,
                input: ["text", "image"],
                contextWindow: 64000,
                maxTokens: 4096,
              },
            ],
          },
        },
      }),
    );
    const flags = Object.fromEntries(
      Object.keys(settings.getSettings().nativeFeatures).map((key) => [
        key,
        key === "computer" || key === "plan",
      ]),
    );
    settings.updateSettings({
      nativeFeatures: flags as ReturnType<typeof settings.getSettings>["nativeFeatures"],
    });
    win.show();
    sessionId = await api.startSession({ cwd });
    coordinator.noteWatchedSession(sessionId);
    const state = (await api.fetchSessionState(sessionId, 15000)) as {
      sessionFile: string;
      computerAvailable: boolean;
    };
    assert.equal(state.computerAvailable, true);
    coordinator.markRuntimeReady(sessionId);
    const desktop = host.getComputerHost();
    const broker = desktop.broker;
    assert.equal(
      desktop.consent.snapshot().accepted,
      false,
      "old enabled flag is not device consent",
    );
    const firstConsent = desktop.consent.request();
    assert.ok(firstConsent.requestId);
    desktop.consent.decide({ requestId: firstConsent.requestId, accept: true });
    assert.equal(desktop.consent.allowed, true);
    const runComputer = broker.run.bind(broker);
    broker.run = async (...args) => {
      try {
        return await runComputer(...args);
      } catch (error) {
        if (args[2].action === "act") modelError ??= error;
        throw error;
      }
    };
    const observeOnly = process.env.PIDESK_COMPUTER_OBSERVE_ONLY === "1";
    const crossAppOnly = process.env.PIDESK_COMPUTER_CROSS_APP_ONLY === "1";
    const views: typeof import("../../src/main/view/viewHost") = require(main("view/viewHost"));
    const catalog: typeof import("../../src/main/extension/contributionCatalog") = require(
      main("extension/contributionCatalog"),
    );
    const modeKeys = catalog
      .getCatalogSnapshot(cwd)
      .entries.filter((entry) => entry.placement === "access-mode")
      .map((entry) => entry.key);
    for (round of crossAppOnly
      ? [14]
      : observeOnly
        ? [0, 1, 2, 5]
        : [0, 1, 2, 3, 4, 5, 9, 10, 11, 14]) {
      const writable = [3, 4, 14].includes(round);
      await api.promptSession(sessionId, writable ? "/plan off" : "/plan on", { source: "local" });
      const modeDeadline = Date.now() + 10000;
      while (!views.areSessionAccessModesConfirmed(sessionId, modeKeys)) {
        assert.ok(Date.now() < modeDeadline, "The real access-mode registration must be confirmed");
        await delay(20);
      }
      const access = (await api.fetchSessionState(sessionId)) as { computerPermission: string };
      assert.equal(access.computerPermission, writable ? "write" : "read");
      request = 0;
      stream.length = 0;
      assert.equal(settings.getSettings().nativeFeatures.computer, true);
      assert.equal(windows.getMainWindow(), win);
      assert.equal(win.isVisible(), true, "verification main window must be visible");
      assert.equal(win.isMinimized(), false);
      assert.equal(coordinator.getWatchedSession(), sessionId);
      // Give newly spawned fixture helpers the verification shell's foreground ownership.
      // Keep the message loop free while Windows confirms the actual focused window.
      win.focus();
      const focusDeadline = Date.now() + 1000;
      while (!win.isFocused() && Date.now() < focusDeadline) await delay(15);
      assert.equal(win.isFocused(), true, "the SDK verification shell must own foreground");
      if (round < 7) {
        const choice = (await broker.choices(sessionId)).choices.find(
          (value) => value.title === "PiDesk Computer Fixture",
        );
        assert.ok(choice, "only the dedicated fixture window is shared");
        await broker.begin(
          sessionId,
          choice.id,
          round === 4 || round === 5 ? "background" : "foreground",
          writable ? "write" : "read",
        );
      }
      if (round === 4 || round === 5) win.focus();
      if (round === 9) {
        broker.invalidate("consent_reset");
        desktop.consent.reset();
      }
      if (round === 14) {
        secondFixture = spawn(fixtureExe, [], {
          windowsHide: true,
          stdio: ["ignore", "pipe", "pipe"],
        });
        secondFixture.stderr?.resume();
        secondFixture.stdout?.setEncoding("utf8");
        secondFixture.stdout?.on("data", (chunk: string) => {
          secondOutput += chunk;
        });
        const deadline = Date.now() + 5000;
        while (!secondOutput.includes("ready pid=")) {
          assert.ok(Date.now() < deadline, "second SDK fixture must start");
          await delay(15);
        }
        broker.setTechnique("background");
        win.focus();
      }
      const options =
        round === 10
          ? { source: "remote" as const }
          : round === 11
            ? undefined
            : round === 0 || round >= 3
              ? { source: "local" as const }
              : round === 1
                ? { source: "remote" as const }
                : undefined;
      assert.equal(
        await api.promptSession(
          sessionId,
          round === 14
            ? "Update both dedicated applications and verify each result"
            : round === 3
              ? "Enter bilingual fixture text and verify the result"
              : round === 4
                ? "Enter background bilingual fixture text and verify the result"
                : "Observe and locate only, then explain in text",
          options,
        ),
        "started",
      );
      const until = Date.now() + 40000;
      let decidedRequest: string | undefined;
      while (!stream.some((event) => event.type === "agent_settled")) {
        if (modelError) throw modelError;
        assert.ok(Date.now() < until, "SDK desktop round must settle");
        assert.equal("confirmation" in (broker.snapshot(sessionId) ?? {}), false);
        const consent = desktop.consent.snapshot();
        if (consent.requestId && decidedRequest !== consent.requestId) {
          assert.equal(round, 9, "saved consent is reused across local tasks");
          decidedRequest = consent.requestId;
          assert.equal(broker.active(), null);
          desktop.consent.decide({ requestId: consent.requestId, accept: false });
        }
        await delay(15);
      }
      if (modelError) throw modelError;
      if (round === 9) {
        const consent = desktop.consent.request();
        assert.ok(consent.requestId);
        desktop.consent.decide({ requestId: consent.requestId, accept: true });
      }
      assert.equal(broker.holds(sessionId), false);
      if (round === 3 || round === 4)
        console.log(
          `Computer SDK ${round === 3 ? "foreground" : "background"}: eight automatic actions settled without confirmation`,
        );
      const tools = stream.filter((event) => event.type === "tool_execution_end");
      assert.equal(
        tools.length,
        round === 14 ? 9 : [0, 5, 9].includes(round) ? 2 : round === 4 ? 12 : round === 3 ? 10 : 1,
      );
      if (round === 4 || round === 5 || round === 14)
        assert.ok(
          tools.every((e) => !JSON.stringify(e).includes('"type":"image"')),
          "background tools must return text-only evidence",
        );
      assert.ok(
        tools.every(
          (event) =>
            event.type === "tool_execution_end" &&
            event.isError === [1, 2, 9, 10, 11].includes(round),
        ),
      );
    }
    if (!crossAppOnly) {
      assert.ok(imageSent);
      assert.equal(dispatched.get(3) ?? 0, observeOnly ? 0 : 8);
      assert.equal(dispatched.get(4) ?? 0, observeOnly ? 0 : 8);
      assert.equal(completionReviews, observeOnly ? 0 : 2);
    }
    if (!observeOnly) {
      assert.equal(crossActions, 4);
      assert.equal(
        crossReviews,
        4,
        "checkpoint stage, two final stages and the full goal are isolated reviews",
      );
      const readbacks = [fixtureOutput, secondOutput]
        .map((text) => /pressed name=(Cross app [AB])/.exec(text)?.[1])
        .sort();
      assert.deepEqual(readbacks, ["Cross app A", "Cross app B"]);
      console.log(
        "Computer cross-application SDK: real discovery/selection, two same-title processes, independent readbacks, phase checkpoint and four isolated reviews, final verified: OK",
      );
    }
    if (!crossAppOnly)
      assert.ok(
        backgroundRead,
        "Plan mode must complete real background observe, locate and suggestions",
      );
    assert.ok(
      fixtureOutput.split("pressed name=SDK 前台 English").length - 1 ===
        (observeOnly || crossAppOnly ? 0 : 1),
      "only the explicitly authorized foreground turn invokes the native button once",
    );
    assert.equal(executionVerified, !observeOnly && !crossAppOnly);
    assert.equal(backgroundVerified, !observeOnly && !crossAppOnly);
    assert.equal(
      fixtureOutput.split("pressed name=SDK 后台 English").length - 1,
      observeOnly || crossAppOnly ? 0 : 1,
      "only the authorized background action invokes the button; read-only help adds no clicks",
    );
    const messages = await api.fetchSessionMessages(sessionId);
    const jsonl = await readFile(state.sessionFile, "utf8");
    assert.ok(!jsonl.includes("finishReview") && !jsonl.includes("reviewId"));
    if (crossAppOnly) assert.equal(jsonl.includes('"type":"image"'), false);
    else assert.ok(jsonl.includes('"type":"image"') && jsonl.includes(observationId));
    assert.ok(!jsonl.includes("fixture-secret"));
    const projected = remote.projectRemoteMessages(messages);
    assert.ok(projected.length > 0);
    assert.ok(
      projected.every(
        (message) =>
          message.role === "user" ||
          message.text === "Desktop activity is available on this computer.",
      ),
    );
    assert.ok(!JSON.stringify(projected).includes("base64"));
    // Navigation/visibility preserves the logical task; an explicit stop consumes its execution.
    await api.promptSession(sessionId, "/plan on", { source: "local" });
    const finalModeDeadline = Date.now() + 10000;
    while (!views.areSessionAccessModesConfirmed(sessionId, modeKeys)) {
      assert.ok(
        Date.now() < finalModeDeadline,
        "Final read-only share requires confirmed plan mode",
      );
      await delay(20);
    }
    const {
      choices: [choice],
    } = await broker.choices(sessionId);
    await broker.begin(sessionId, choice.id, "foreground", "read");
    win.hide();
    assert.equal(broker.holds(sessionId), true);
    broker.stop(sessionId);
    assert.equal(broker.holds(sessionId), false);
    console.log(
      crossAppOnly
        ? "Computer cross-application: production host/SDK/JSONL, background evidence/privacy, hidden task retention and explicit stop: OK"
        : observeOnly
          ? "Computer read-only: production host/SDK/JSONL, remote/unknown denial, hidden task retention and explicit stop: OK"
          : "Computer foreground/background: first-use consent reused across SDK tasks, eight actions each, isolated completion review, JSONL/privacy, reset/decline, hidden task retention and explicit stop: OK",
    );
    if (!observeOnly && !crossAppOnly)
      console.log(
        "Computer completion review: real SDK foreground visual and background semantic review, original local goal, isolated tool-free model requests, independent host recapture and final verified results: OK",
      );
  } finally {
    if (sessionId) {
      api.disposeSession(sessionId);
      await api.waitForSessionDisposal(sessionId);
    }
    host.getComputerHost().dispose();
    unsubscribe();
    coordinator.noteWatchedSession(null);
    windows.getMainWindow = getWindow;
    locator.computerHelperPath = getHelperPath;
    helpers.startComputerHelper = startHelper;
    if (fixture.exitCode === null && fixture.pid)
      spawnSync(
        path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
        ["/PID", String(fixture.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
    if (secondFixture?.exitCode === null && secondFixture.pid)
      spawnSync(
        path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
        ["/PID", String(secondFixture.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
    server.closeAllConnections();
    server.close();
  }
}
