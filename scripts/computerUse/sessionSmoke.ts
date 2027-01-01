import assert from "node:assert/strict";
import { type ChildProcessByStdio, spawn, spawnSync } from "node:child_process";
import { once } from "node:events";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import type { Readable } from "node:stream";
import { setTimeout as delay } from "node:timers/promises";
import type { BrowserWindow } from "electron";
import type { ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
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
  let demonstration = false;
  let observationId = "";
  let fixtureElement = "";
  let modelError: unknown;
  let executionVerified = false;
  let backgroundVerified = false;
  let backgroundRead = false;
  let completionReviews = 0;
  let guideFollowed = false;
  let automaticShares = 0;
  let automaticGuides = 0;
  let voiceFeedbacks = 0;
  let voiceAcceptedAt = 0;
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
        assert.ok(round === 3 || round === 4);
        assert.equal(body.tools?.length ?? 0, 0, "completion review has no executable tools");
        const users = body.messages.filter((m) => m.role === "user");
        assert.equal(users.length, 1, "review uses only isolated task evidence");
        const content = users[0].content as { type: string; text?: string }[];
        assert.ok(Array.isArray(content));
        const data = content.filter((c) => c.type === "text").map((c) => JSON.parse(c.text ?? ""));
        const goal = data.find((d) => d.originalGoal);
        assert.equal(
          goal?.originalGoal,
          round === 3
            ? "Enter bilingual fixture text and verify the result"
            : "Enter background bilingual fixture text and verify the result",
        );
        assert.equal(goal.criteria[0].kind, round === 3 ? "visual" : "semantic");
        assert.equal(content.filter((c) => c.type === "image_url").length, round === 3 ? 2 : 0);
        const before = data.find((d) => d.stage === "baseline");
        const after = data.find((d) => d.stage === "fresh");
        const expected = round === 3 ? "SDK 前台 English" : "SDK 后台 English";
        assert.notEqual(
          before.controls.find((c: { automationId: string }) => c.automationId === "1")?.value,
          expected,
        );
        assert.equal(
          after.controls.find((c: { automationId: string }) => c.automationId === "1")?.value,
          expected,
        );
        assert.ok(data.every((d) => !JSON.stringify(d).includes("hwnd")));
        completionReviews++;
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
      assert.ok(registered.includes("computer_observe"));
      assert.ok(registered.includes("computer_demo_step"));
      assert.equal(registered.includes("computer_act"), [3, 4, 8, 13].includes(round));
      assert.ok(registered.includes("computer_request_guide"));
      assert.ok(registered.includes("computer_finish"));
      assert.ok(registered.includes("computer_locate"));
      request++;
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
      if (round >= 7 && request === 1) {
        call("computer_request_guide", {
          applicationHint: "pidesk-computer-fixture.exe",
          titleHint: "PiDesk Computer Fixture",
          purpose: "Teach me to press the fixture button in two steps",
        });
      } else if (round === 12 || round === 13) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        const value = JSON.parse(tool.content);
        if (request === 2) {
          assert.equal(value.status, "shared");
          assert.equal(value.permission, "read");
          assert.equal(value.technique, "foreground");
          automaticShares++;
          call("computer_observe", {});
        } else if (request === 4 || request === 6) {
          assert.equal(value.kind, "demo");
          assert.equal(value.injected, false);
          assert.equal(value.guide.reason, "cleared");
          assert.equal(value.observation, undefined);
          assert.ok(
            Date.now() - voiceAcceptedAt < 5000,
            "voice feedback must not wait for the 60s Guide timeout",
          );
          const feedback = `Continuous voice feedback ${round}/${request === 4 ? 1 : 2}`;
          assert.ok(
            body.messages.some(
              (m) => m.role === "user" && JSON.stringify(m.content).includes(feedback),
            ),
            "SDK steering must reach the same conversation",
          );
          voiceFeedbacks++;
          call("computer_observe", {});
        } else {
          assert.equal(value.permission, "read");
          assert.equal(value.technique, "foreground");
          assert.ok(value.observationId);
          assert.notEqual(value.observationId, observationId);
          observationId = value.observationId;
          if (request === 7) {
            emit({ content: "Voice feedback continued the same read-only Guide twice." });
            emit({}, "stop");
          } else {
            call("computer_demo_step", {
              observationId,
              description: "Tell me when you need help",
              annotations: [{ kind: "box", x: 10, y: 10, width: 100, height: 60, label: "Guide" }],
            });
          }
        }
      } else if (round >= 9) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        if (round === 9) {
          const value = JSON.parse(tool.content);
          assert.equal(value.kind, "guideRequest");
          assert.equal(value.status, request === 2 ? "cancelled" : "unavailable");
          if (request === 2)
            call("computer_request_guide", {
              applicationHint: "pidesk-computer-fixture.exe",
              purpose: "A repeated request after cancellation must not show another card",
            });
          else {
            assert.equal(value.reason, "already_requested");
            emit({ content: "Continue with text help after cancellation." });
            emit({}, "stop");
          }
        } else {
          assert.equal(tool.content, "COMPUTER_AUTHORITY");
          emit({ content: "Only an original local input can request sharing." });
          emit({}, "stop");
        }
      } else if ((round === 7 || round === 8) && request === 2) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        const value = JSON.parse(tool.content);
        assert.equal(value.kind, "guideRequest");
        assert.equal(value.status, "shared");
        assert.equal(value.permission, "read");
        assert.equal(value.technique, "foreground");
        assert.equal(value.title, "PiDesk Computer Fixture");
        assert.equal(value.reused, false);
        assert.ok(!/choiceId|requestId|hwnd|created/.test(tool.content));
        automaticShares++;
        call("computer_observe", {});
      } else if (request === 1) {
        call("computer_observe", {});
      } else if (round === 6 || round === 7 || round === 8) {
        const step = request - (round === 6 ? 0 : 1);
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        const value = JSON.parse(tool.content);
        const observation = value.observation ?? value;
        assert.equal(value.permission, "read");
        assert.equal(value.technique, "foreground");
        assert.ok(text.includes("data:image/jpeg;base64,"));
        observationId = observation.observationId;
        if (step >= 3) {
          assert.equal(value.kind, "demo");
          assert.equal(value.injected, false);
          assert.equal(value.guide.state, "changed");
          assert.ok(["input", "content"].includes(value.guide.reason));
          assert.ok(observation.observationId);
        }
        if (step <= 3) {
          const button = observation.elements.find(
            (e: { automationId: string }) => e.automationId === "3",
          );
          assert.ok(button);
          call("computer_demo_step", {
            observationId: observation.observationId,
            description: "请自己点击 Press me，标注不会挡住点击",
            annotations: [{ kind: "box", elementId: button.id, label: "点击 Press me" }],
            // A live provider also supplied these legacy hints alongside annotations.
            elementId: button.id,
            x: 1,
            y: 1,
          });
        } else {
          guideFollowed = true;
          if (round !== 6) automaticGuides++;
          emit({
            content: "Guide showed two steps and independently observed after the user acted.",
          });
          emit({}, "stop");
        }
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
        } else if (request === 3) {
          assert.equal(value.status, "matched");
          call("computer_demo_step", {
            observationId: value.observationId,
            elementId: value.element.id,
            description: "Suggest a field change without input",
          });
        } else {
          assert.equal(value.injected, false);
          backgroundRead = true;
          emit({ content: "Read-only background suggestion" });
          emit({}, "stop");
        }
      } else if (round === 4) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(
          tool && typeof tool.content === "string" && tool.content.trimStart().startsWith("{"),
          `Background tool JSON at step ${request}`,
        );
        const value = JSON.parse(tool.content);
        const o = value.observation ?? value;
        if (request === 2) {
          assert.equal(o.source, "uia");
          assert.equal(value.technique, "background");
          assert.equal(value.permission, "write");
          call("computer_locate", {
            observationId: o.observationId,
            selector: { automationId: "1", role: 50004 },
          });
        } else if (request === 3 || request === 5) {
          assert.equal(value.kind, "location");
          assert.equal(value.status, "matched");
          call("computer_act", {
            observationId: value.observationId,
            description:
              request === 3 ? "Replace the background field" : "Invoke the background button once",
            action:
              request === 3
                ? {
                    kind: "type",
                    elementId: value.element.id,
                    mode: "replace",
                    text: "SDK 后台 English",
                  }
                : { kind: "click", elementId: value.element.id },
          });
        } else if (request === 4 || request === 6) {
          assert.equal(value.receipt.status, "executed");
          assert.equal(value.receipt.method, "uia");
          assert.equal(o.source, "uia");
          assert.equal(
            win.isFocused(),
            true,
            "background SDK actions must preserve the other foreground window",
          );
          if (request === 4)
            call("computer_locate", {
              observationId: o.observationId,
              selector: { automationId: "3" },
            });
          else {
            const input = o.elements.find((e: { automationId: string }) => e.automationId === "1");
            assert.equal(input?.value, "SDK 后台 English");
            call("computer_finish", {
              observationId: o.observationId,
              summary: "Background text survived independent readback",
              criteria: [
                {
                  kind: "semantic",
                  condition: "The Name field contains the requested bilingual text",
                },
              ],
            });
          }
        } else {
          assert.equal(value.status, "verified");
          assert.equal(value.verification.method, "model");
          backgroundVerified = true;
          emit({ content: "Verified background controls" });
          emit({}, "stop");
        }
      } else if (round === 3) {
        const tool = body.messages.filter((m) => m.role === "tool").at(-1);
        assert.ok(tool && typeof tool.content === "string");
        assert.ok(
          tool.content.trimStart().startsWith("{"),
          "SDK desktop tool failed before JSON result at step " +
            request +
            ": " +
            (/^(COMPUTER_[A-Z_]+|Application service timeout)$/.test(tool.content)
              ? tool.content
              : "non-JSON tool error"),
        );
        const value = JSON.parse(tool.content as string);
        const o = value.observation ?? value;
        if (request === 2) {
          const input = o.elements.find((e: { automationId: string }) => e.automationId === "1");
          assert.ok(input);
          call("computer_act", {
            observationId: o.observationId,
            description: "Replace fixture name with bilingual text",
            action: {
              kind: "type",
              elementId: input.id,
              mode: "replace",
              text: "SDK 前台 English",
            },
          });
        } else if (request === 3) {
          assert.equal(value.receipt.status, "executed");
          assert.ok(o.captureStartedAtMs > value.receipt.finishedAtMs);
          const button = o.elements.find((e: { automationId: string }) => e.automationId === "3");
          assert.ok(button);
          call("computer_act", {
            observationId: o.observationId,
            description: "Press fixture button once",
            action: { kind: "click", elementId: button.id },
          });
        } else if (request === 4) {
          assert.equal(value.receipt.status, "executed");
          const input = o.elements.find((e: { automationId: string }) => e.automationId === "1");
          assert.equal(input?.value, "SDK 前台 English");
          call("computer_finish", {
            observationId: o.observationId,
            summary: "Bilingual input is visible in the fixture",
            checks: [{ elementId: input.id, property: "value", equals: "SDK 前台 English" }],
            criteria: [
              {
                kind: "visual",
                condition: "The Name field visibly displays the requested bilingual text",
              },
            ],
          });
        } else {
          assert.equal(value.status, "verified");
          assert.equal(value.verification.method, "model");
          executionVerified = true;
          emit({ content: "Verified bilingual fixture result" });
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
        call("computer_demo_step", {
          observationId,
          elementId: fixtureElement,
          description: "Propose pressing the fixture button",
        });
      } else {
        if (round === 0) {
          const tool = body.messages.filter((message) => message.role === "tool").at(-1);
          demonstration =
            typeof tool?.content === "string" && JSON.parse(tool.content).injected === false;
          assert.ok(demonstration, "demo tool must return injected:false");
        } else {
          // A fresh task cannot be activated by remote or origin-less prompts.
          const tool = body.messages.filter((message) => message.role === "tool").at(-1);
          assert.ok(JSON.stringify(tool).includes("COMPUTER_AUTHORITY"));
        }
        emit({
          content: round === 0 ? "Demonstrated, no input performed" : "Desktop access denied",
        });
        emit({}, "stop");
      }
      res.end("data: [DONE]\n\n");
    } catch (error) {
      modelError = error;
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
    const broker = host.getComputerHost().broker;
    const observeOnly = process.env.PIDESK_COMPUTER_OBSERVE_ONLY === "1";
    const guideRequestsOnly = process.env.PIDESK_COMPUTER_GUIDE_REQUEST_ONLY === "1";
    const views: typeof import("../../src/main/view/viewHost") = require(main("view/viewHost"));
    const catalog: typeof import("../../src/main/extension/contributionCatalog") = require(
      main("extension/contributionCatalog"),
    );
    const modeKeys = catalog
      .getCatalogSnapshot(cwd)
      .entries.filter((entry) => entry.placement === "access-mode")
      .map((entry) => entry.key);
    for (round of guideRequestsOnly
      ? [7, 8, 9, 10, 11, 12, 13]
      : observeOnly
        ? [0, 1, 2, 5]
        : [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13]) {
      const writable = [3, 4, 8, 13].includes(round);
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
          round >= 7
            ? "Teach me to use the already open PiDesk Computer Fixture in two steps"
            : round === 3
              ? "Enter bilingual fixture text and verify the result"
              : round === 4
                ? "Enter background bilingual fixture text and verify the result"
                : "Observe and demonstrate only",
          options,
        ),
        "started",
      );
      const until = Date.now() + 20000;
      const followedGuides = new Set<string>();
      let decidedRequest: string | undefined;
      while (!stream.some((event) => event.type === "agent_settled")) {
        if (modelError) throw modelError;
        assert.ok(Date.now() < until, "SDK desktop round must settle");
        const confirmation = broker.snapshot(sessionId)?.confirmation;
        const guide: ComputerTaskSnapshot["guide"] = broker.snapshot(sessionId)?.guide;
        const sharing = broker.guideRequests.snapshot(sessionId);
        if (
          round >= 7 &&
          (round <= 9 || round === 12 || round === 13) &&
          sharing?.state === "choosing" &&
          decidedRequest !== sharing.requestId
        ) {
          decidedRequest = sharing.requestId;
          assert.equal(broker.snapshot(sessionId), null, "no task exists before local consent");
          assert.equal(sharing.modelLabel, "Local Vision Fixture");
          assert.equal(sharing.choices.length, 1);
          assert.equal(sharing.choices[0].title, "PiDesk Computer Fixture");
          await assert.rejects(broker.choices(sessionId), /COMPUTER_BUSY/);
          await broker.guideRequests.decide(
            round === 9
              ? { sessionId, requestId: sharing.requestId, action: "cancel" }
              : {
                  sessionId,
                  requestId: sharing.requestId,
                  action: "approve",
                  choiceId: sharing.choices[0].choiceId,
                },
          );
          if (round !== 9)
            assert.equal(
              broker.snapshot(sessionId)?.permission,
              "read",
              "full access is only the upper bound",
            );
        }
        if (
          (round === 12 || round === 13) &&
          guide?.state === "waiting" &&
          !followedGuides.has(guide.id)
        ) {
          followedGuides.add(guide.id);
          const token = api.getSessionProcessToken(sessionId);
          assert.ok(token);
          const liveGuide = broker.guideVoiceState(sessionId, token);
          assert.ok(liveGuide);
          assert.equal(liveGuide.guideId, guide.id);
          await assert.rejects(
            api.guideFeedbackSession(sessionId, {}, liveGuide.inputId, liveGuide.callId, "forged"),
            /VOICE_GUIDE_CHANGED/,
          );
          broker.releaseGuideVoice(sessionId, token, "stale-guide");
          assert.equal(broker.guideVoiceState(sessionId, token)?.guideId, guide.id);
          voiceAcceptedAt = Date.now();
          await api.guideFeedbackSession(
            sessionId,
            token,
            liveGuide.inputId,
            liveGuide.callId,
            `Continuous voice feedback ${round}/${followedGuides.size}`,
          );
          broker.releaseGuideVoice(sessionId, token, guide.id);
        }
        if (
          [6, 7, 8].includes(round) &&
          guide?.state === "waiting" &&
          !followedGuides.has(guide.id)
        ) {
          followedGuides.add(guide.id);
          // The disposable shell owns foreground activation authority. Keep its message
          // loop free while the child probe switches to the exact fixture window.
          win.focus();
          await delay(50);
          assert.equal(
            win.isFocused(),
            true,
            "the disposable verification shell must own foreground before its user probe",
          );
          const identity = /ready pid=([0-9]+) hwnd=(-?[0-9]+)/.exec(fixtureOutput);
          assert.ok(identity);
          const probe: ChildProcessByStdio<null, Readable, Readable> = spawn(
            fixtureExe,
            ["--guide-click-probe", identity[2], identity[1]],
            {
              windowsHide: true,
              stdio: ["ignore", "pipe", "pipe"],
              timeout: 5000,
            },
          );
          let probeOutput = "";
          probe.stdout.setEncoding("utf8");
          probe.stderr.setEncoding("utf8");
          probe.stdout.on("data", (chunk: string) => {
            probeOutput += chunk;
          });
          probe.stderr.on("data", (chunk: string) => {
            probeOutput += chunk;
          });
          const probeCode = await new Promise<number | null>((resolve, reject) => {
            probe.once("error", reject);
            probe.once("close", resolve);
          });
          assert.equal(
            probeCode,
            0,
            `Only the dedicated SDK fixture receives simulated user clicks: ${probeOutput}`,
          );
        }
        if (round >= 3 && confirmation) {
          assert.equal(broker.snapshot(sessionId)?.title, "PiDesk Computer Fixture");
          assert.ok(["click", "type"].includes(confirmation.step.action.kind));
          await broker.confirm(sessionId, confirmation.id, true);
        }
        await delay(15);
      }
      if (modelError) throw modelError;
      assert.equal(broker.holds(sessionId), false);
      const tools = stream.filter((event) => event.type === "tool_execution_end");
      assert.equal(
        tools.length,
        round === 12 || round === 13
          ? 6
          : round === 7 || round === 8
            ? 4
            : round === 0 || round === 9
              ? 2
              : round === 5 || round === 6
                ? 3
                : round === 4
                  ? 6
                  : round === 3
                    ? 4
                    : 1,
      );
      if (round === 4 || round === 5)
        assert.ok(
          tools.every((e) => !JSON.stringify(e).includes('"type":"image"')),
          "background tools must return text-only evidence",
        );
      assert.ok(
        tools.every(
          (event) =>
            event.type === "tool_execution_end" && event.isError === [1, 2, 10, 11].includes(round),
        ),
      );
    }
    if (!guideRequestsOnly) assert.ok(imageSent && demonstration);
    assert.equal(completionReviews, observeOnly || guideRequestsOnly ? 0 : 2);
    assert.equal(guideFollowed, !observeOnly);
    assert.equal(automaticShares, observeOnly ? 0 : 4);
    assert.equal(voiceFeedbacks, observeOnly ? 0 : 4);
    assert.equal(automaticGuides, observeOnly ? 0 : 2);
    if (!guideRequestsOnly)
      assert.ok(
        backgroundRead,
        "Plan mode must complete real background observe, locate and suggestions",
      );
    assert.ok(
      fixtureOutput.split("pressed name=SDK 前台 English").length - 1 ===
        (observeOnly || guideRequestsOnly ? 0 : 1),
      "only the explicitly authorized foreground turn invokes the native button once",
    );
    assert.equal(executionVerified, !observeOnly && !guideRequestsOnly);
    assert.equal(backgroundVerified, !observeOnly && !guideRequestsOnly);
    if (guideRequestsOnly) assert.equal(fixtureOutput.split("pressed name=").length - 1, 4);
    else
      assert.equal(
        fixtureOutput.split("pressed name=SDK 后台 English").length - 1,
        observeOnly ? 0 : 7,
      );
    const messages = await api.fetchSessionMessages(sessionId);
    const jsonl = await readFile(state.sessionFile, "utf8");
    assert.ok(!jsonl.includes("finishReview") && !jsonl.includes("reviewId"));
    assert.ok(jsonl.includes('"type":"image"') && jsonl.includes(observationId));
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
    if (!observeOnly) {
      assert.ok(
        jsonl.includes("Continuous voice feedback 12/1") &&
          jsonl.includes("Continuous voice feedback 13/2"),
      );
      assert.ok(!jsonl.includes("canInterrupt") && !jsonl.includes("continuousVoice:snapshot"));
    }
    // A host visibility change revokes a prepared task before another input can use it.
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
    assert.equal(broker.holds(sessionId), false);
    console.log(
      guideRequestsOnly
        ? "Computer Guide request: production host/native metadata, real SDK original-input continuation, local one-click read grant under plan and full access, two user-operated steps, denial/no-reprompt/remote and unknown-source rejection: OK"
        : observeOnly
          ? "Computer P1: production host, real SDK read-only observation/demo/JSONL, zero input, remote/unknown denial, hidden-window revocation: OK"
          : "Computer P1/P2/background: production host, real SDK observe/locate/act/finish, foreground and background bilingual input, one button each, focus preserved, fresh evidence/JSONL, remote/unknown denial and hidden-window revocation: OK",
    );
    if (!observeOnly)
      console.log(
        "Continuous Guide feedback: four real SDK steers across plan/full access, immediate wait settlement, fresh observations, original conversation/JSONL, no read-to-write upgrade or stale Runtime acceptance: OK",
      );
    if (!observeOnly && !guideRequestsOnly)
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
    if (fixture.exitCode === null && fixture.pid)
      spawnSync(
        path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
        ["/PID", String(fixture.pid), "/T", "/F"],
        { windowsHide: true, stdio: "ignore" },
      );
    server.closeAllConnections();
    server.close();
  }
}
