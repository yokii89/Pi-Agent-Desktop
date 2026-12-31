import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "electron";
import type { PiAgentEvent } from "../../src/shared/ipc";

const main = (file: string) =>
  path.join(process.env.PIDESK_SMOKE_ROOT as string, "dist/main", file);
const agent = process.env.PI_CODING_AGENT_DIR as string;
const cwd = path.resolve("live");
const step = (name: string) => fs.appendFileSync("steps", `${name}\n`);
const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
const events: typeof import("../../src/main/session/sessionEvents") = require(
  main("session/sessionEvents"),
);
const deadline = setTimeout(() => app.exit(1), 240_000);

async function run() {
  const model = JSON.parse(fs.readFileSync(path.join(agent, "settings.json"), "utf8")).defaultModel;
  const marker = randomUUID().split("-")[0];
  fs.mkdirSync(cwd);
  fs.writeFileSync(path.join(cwd, "test.txt"), marker);
  fs.mkdirSync(path.join(agent, "extensions"));
  fs.writeFileSync(
    path.join(agent, "extensions/limit.ts"),
    `
    import path from 'node:path';
    export default function(pi) {
      pi.on('session_start', () => pi.setActiveTools(['read']));
      pi.on('tool_call', (event) => {
        if (event.toolName !== 'read' || path.resolve(event.input.path) !== path.resolve('test.txt')) {
          return { block: true, reason: 'Only test.txt is available' };
        }
      });
    }`,
  );
  const stream: PiAgentEvent[] = [];
  let failed = false;
  events.subscribeSessionEvents((msg) => {
    if (msg.type === "event") stream.push(msg.payload);
    if (msg.type === "eventBatch") stream.push(...msg.payload);
    if (msg.type === "error") failed = true;
  });
  step("model discovery");
  const probe: typeof import("../../src/main/session/piModelList") = require(
    main("session/piModelList"),
  );
  const catalog = (await probe.fetchAvailableModelsOnce(30000, "newapi", { cwd })) as {
    models: { provider: string; id: string }[];
  };
  assert(catalog.models.some((m) => m.provider === "newapi" && m.id === model));
  assert(!/"(?:apiKey|baseUrl|headers|access)":/.test(JSON.stringify(catalog)));
  step("session");
  let id = await api.startSession({ cwd });
  const state = async () =>
    (await api.fetchSessionState(id, 30000)) as {
      sessionFile: string;
      model: { provider: string; id: string };
      thinkingLevel: string;
    };
  const initial = await state();
  assert(initial.model.provider === "newapi" && initial.model.id === model);
  await api.setSessionModel(id, "newapi", model);
  const { levels } = (await api.fetchAvailableThinkingLevels(id)) as { levels: string[] };
  async function think(level: string) {
    assert(levels.includes(level));
    await api.setThinkingLevel(id, level);
    assert.equal((await state()).thinkingLevel, level);
  }
  async function turn(prompt: string) {
    stream.length = 0;
    assert.equal(await api.promptSession(id, prompt), "started");
    while (!stream.some((e) => e.type === "agent_settled")) {
      assert(!failed && api.hasSession(id));
      await delay(40);
    }
    const reply = stream
      .filter((e) => e.type === "message_end" && e.message.role === "assistant")
      .at(-1);
    assert(reply?.type === "message_end" && reply.message.stopReason === "stop");
    assert(JSON.stringify(reply.message.content).includes(marker));
    assert(
      stream.some(
        (e) => e.type === "message_update" && e.assistantMessageEvent.type === "text_delta",
      ),
    );
  }
  step("low and read");
  await think("low");
  await turn(
    "Call read once on test.txt. Remember its eight character code for later. Reply only with that code.",
  );
  assert(
    stream.some((e) => e.type === "tool_execution_end" && e.toolName === "read" && !e.isError),
  );
  step("medium and recall");
  await think("medium");
  await turn("Without tools, repeat the code exactly. Keep it for the next turn.");
  assert(!stream.some((e) => e.type === "tool_execution_start"));
  step("manual compaction");
  stream.length = 0;
  await api.compactSession(id);
  assert(stream.some((e) => e.type === "compaction_start"));
  assert(
    stream.some(
      (e) =>
        e.type === "compaction_end" &&
        e.result?.summary &&
        !e.aborted &&
        e.result.details?.kind !== "pidesk.noop-compaction",
    ),
  );
  assert(
    fs
      .readFileSync(initial.sessionFile, "utf8")
      .split("\n")
      .some((line) => line && JSON.parse(line).type === "compaction"),
  );
  step("reopen and recall");
  api.disposeSession(id);
  await api.waitForSessionDisposal(id);
  id = await api.startSession({ cwd, sessionFile: initial.sessionFile });
  const restored = await state();
  assert(restored.model.id === model && restored.thinkingLevel === "medium");
  await turn("Without using tools, return just the code from our earlier discussion.");
  assert(!stream.some((e) => e.type === "tool_execution_start"));
  assert(!failed);
  api.disposeSession(id);
  await api.waitForSessionDisposal(id);
  step("passed");
  fs.writeFileSync("success", app.isPackaged ? "packaged" : "development");
}

app
  .whenReady()
  .then(run)
  .then(
    () => {
      clearTimeout(deadline);
      app.exit(0);
    },
    async (error: unknown) => {
      const line = error instanceof Error && error.stack?.match(/liveSmoke\.js:(\d+)/)?.[1];
      step(`failure at ${line || "unknown"}`);
      const ids = api.listLiveSessions();
      for (const id of ids) api.disposeSession(id);
      await Promise.all(ids.map(api.waitForSessionDisposal));
      app.exit(1);
    },
  );
