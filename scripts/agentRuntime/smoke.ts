import assert from "node:assert/strict";
import { randomUUID } from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "electron";
import type { PiAgentEvent, SessionUiPush } from "../../src/shared/ipc";
import { checkModelContinuity } from "./continuitySmoke";
import { checkMobileBridge } from "./mobileSmoke";
import { checkColdExport, checkStandaloneTasks } from "./standaloneSmoke";

// 仅临时验证壳加载本文件；不在正式 EXE 增加测试命令或 IPC。
const root = process.env.PIDESK_SMOKE_ROOT as string;
const cwd = path.resolve("项目 A");
const agentDir = process.env.PI_CODING_AGENT_DIR as string;
const main = (name: string) => path.join(root, "dist/main", name);
const deadline = setTimeout(() => {
  console.error("Runtime regression timed out");
  app.exit(1);
}, 120_000);

// 使用真实 SDK 的 OpenAI 适配器、鉴权与 read 工具，不需要 API 密钥或互联网。
let requests = 0;
let readSucceeded = false;
let modelRequests = 0;
const server = http.createServer(async (req, res) => {
  if (req.method === "GET" && req.url === "/v1/models") {
    modelRequests++;
    if (req.headers.authorization !== "Bearer draft-only") {
      res.writeHead(401).end();
      return;
    }
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "gateway-model", name: "Gateway Model" }] }));
    return;
  }
  let body = "";
  for await (const chunk of req) body += chunk;
  requests++;
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta: object, finish_reason: string | null = null) => {
    const chunk = {
      id: `test-${requests}`,
      object: "chat.completion.chunk",
      model: "mock",
      choices: [{ index: 0, delta, finish_reason }],
    };
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
  emit({ role: "assistant" });
  if (requests === 1) {
    emit({
      tool_calls: [
        {
          index: 0,
          id: "read1",
          type: "function",
          function: { name: "read", arguments: JSON.stringify({ path: "test.txt" }) },
        },
      ],
    });
    emit({}, "tool_calls");
  } else if (requests === 2) {
    readSucceeded = body.includes("read-from-utility-cwd");
    emit({ content: "offline-response" });
    emit({}, "stop");
  } else if (body.includes("remote-round") && !body.includes("remote-stop")) {
    emit({ content: "remote-done" });
    emit({}, "stop");
  } else if (body.includes("timer-round")) {
    emit({ content: "timer-done" });
    emit({}, "stop");
  } else {
    emit({ content: "please-abort" });
    return; // 让中断与队列应答必须在尚未结束的流中到达。
  }
  res.end("data: [DONE]\n\n");
});

async function run(): Promise<void> {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  fs.mkdirSync(path.join(cwd, ".pi/extensions"), { recursive: true });
  fs.mkdirSync(path.join(agentDir, "extensions"), { recursive: true });
  fs.writeFileSync(path.join(cwd, "test.txt"), "read-from-utility-cwd");
  fs.writeFileSync(
    path.join(cwd, ".pi/extensions/untrusted.ts"),
    `import fs from 'node:fs'; fs.writeFileSync('untrusted', 'executed'); export default function() {}`,
  );
  fs.writeFileSync(
    path.join(agentDir, "settings.json"),
    JSON.stringify({
      defaultProvider: "fixture",
      defaultModel: "mock",
      defaultProjectTrust: "never",
      retry: { enabled: false },
    }),
  );
  fs.writeFileSync(
    path.join(agentDir, "models.json"),
    JSON.stringify({
      providers: {
        fixture: {
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "fixture-only",
          models: [
            {
              id: "mock",
              name: "Offline",
              reasoning: false,
              input: ["text"],
              contextWindow: 64000,
              maxTokens: 4096,
            },
          ],
        },
      },
    }),
  );
  fs.writeFileSync(
    path.join(agentDir, "extensions/check.ts"),
    `
    import { getAgentDir } from '@earendil-works/pi-coding-agent';
    export default function(pi) {
      if (getAgentDir() !== process.env.PI_CODING_AGENT_DIR) throw new Error('Wrong SDK profile');
      pi.on('input', async (event, ctx) => {
        if (event.text === 'timeout') {
          const answer = await ctx.ui.input('timeout', 'wait', { timeout: 100 });
          ctx.ui.notify('timeout:' + String(answer));
          return { action: 'handled' };
        }
        if (event.text !== 'ask') return;
        const answer = await ctx.ui.confirm('offline', 'ok?');
        ctx.ui.notify('answer:' + answer + ':' + ctx.mode);
        return { action: 'handled' };
      });
    }
  `,
  );
  const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
  const events: typeof import("../../src/main/session/sessionEvents") = require(
    main("session/sessionEvents"),
  );
  const probe: typeof import("../../src/main/session/piModelList") = require(
    main("session/piModelList"),
  );
  const info: typeof import("../../src/main/session/piInfo") = require(main("session/piInfo"));
  const embedded = info.getPiInfo();
  assert.equal(embedded.runtime, "sdk");
  assert.equal(embedded.version, "1.10.0");
  assert(!("executablePath" in embedded));
  await checkStandaloneTasks(cwd);
  assert.deepEqual(api.listLiveSessions(), []);
  console.log("SDK MCP probe, packages and worker: OK");
  const stream: PiAgentEvent[] = [];
  const ui: SessionUiPush[] = [];
  const errors: string[] = [];
  const exits: string[] = [];
  events.subscribeSessionEvents((msg) => {
    if (msg.type === "event") stream.push(msg.payload);
    if (msg.type === "eventBatch") stream.push(...msg.payload);
    if (msg.type === "exit") exits.push(msg.sessionId);
    if (msg.type === "error") errors.push(msg.payload);
  });
  events.subscribeSessionUiEvents((msg) => {
    ui.push(msg);
    if (msg.type === "request" && msg.payload.title !== "timeout") {
      api.respondSessionUi(msg.sessionId, msg.id, { confirmed: true });
    }
  });
  async function waitFor(test: () => boolean) {
    const until = Date.now() + 10000;
    while (!test()) {
      if (Date.now() > until || errors.length)
        throw new Error(JSON.stringify({ errors, ui, stream: stream.slice(-3) }));
      await delay(15);
    }
  }
  const models = await probe.fetchAvailableModelsOnce(15000, "fixture", { cwd });
  assert.match(JSON.stringify(models), /Offline/);
  assert.doesNotMatch(JSON.stringify(models), /fixture-only|127\.0\.0\.1/);
  const credentials: typeof import("../../src/main/session/piCredentials") = require(
    main("session/piCredentials"),
  );
  const catalog: typeof import("../../src/main/session/piCredentialModels") = require(
    main("session/piCredentialModels"),
  );
  const draft = credentials.resolveCredentialAuthForModelProbe({
    provider: "newapi",
    apiKey: "draft-only",
    baseUrl: `http://127.0.0.1:${address.port}/v1/`,
    api: "openai-responses",
  });
  const discovered = await catalog.fetchModelsForCredential(draft);
  assert.equal(modelRequests, 1);
  assert.deepEqual(
    discovered.map(({ provider, modelId, label }) => [provider, modelId, label]),
    [["newapi", "gateway-model", "Gateway Model"]],
  );
  assert.doesNotMatch(JSON.stringify(discovered), /draft-only|127\.0\.0\.1/);
  const settings: typeof import("../../src/main/settings/settings") = require(
    main("settings/settings"),
  );
  const { nativeFeatures } = settings.getSettings();
  settings.updateSettings({ nativeFeatures: { ...nativeFeatures, newapi: false } });
  try {
    assert.deepEqual(await catalog.fetchModelsForCredential(draft), []);
    assert.equal(modelRequests, 1);
  } finally {
    settings.updateSettings({ nativeFeatures });
  }
  assert(!fs.existsSync(path.join(agentDir, "newapi-models.json")));
  assert.deepEqual(api.listLiveSessions(), []);
  console.log("SDK isolated New API credential catalog: OK");
  const id = await api.startSession({ cwd });
  const state = (await api.fetchSessionState(id, 15000)) as {
    sessionId: string;
    sessionFile: string;
  };
  const pid = api.getSessionPid(id);
  assert(pid && pid !== process.pid);
  console.log("Runtime PID", pid, "Electron", process.versions.electron);
  assert(!fs.existsSync(path.join(cwd, "untrusted")));
  assert.equal(await api.promptSession(id, "ask"), "handled");
  assert(ui.some((msg) => msg.type === "notice" && msg.payload.message === "answer:true:rpc"));
  // 没有可投递窗口时宿主会立即取消请求。只替换窗口末端，让 SDK 自己按时撤窗。
  const windows: { getMainWindow: () => unknown } = require(main("window/createMainWindow"));
  const getWindow = windows.getMainWindow;
  try {
    windows.getMainWindow = () => ({ webContents: { send() {} } });
    assert.equal(await api.promptSession(id, "timeout"), "handled");
  } finally {
    windows.getMainWindow = getWindow;
  }
  assert(ui.some((msg) => msg.type === "notice" && msg.payload.message === "timeout:undefined"));
  assert.equal(
    ui.filter((msg) => msg.type === "settled" && msg.payload.reason === "timeout").length,
    1,
  );
  await api.setSessionModel(id, "fixture", "mock");
  await api.setThinkingLevel(id, "off");
  await assert.rejects(api.setSessionModel(id, "fixture", "missing"));
  assert.equal(await api.promptSession(id, "read test.txt"), "started");
  await waitFor(() => stream.some((e) => e.type === "agent_settled"));
  assert(readSucceeded);
  assert(stream.some((e) => e.type === "tool_execution_start" && e.toolName === "read"));
  assert(stream.some((e) => e.type === "tool_execution_end" && !e.isError));
  assert(
    stream.some(
      (e) => e.type === "message_update" && e.assistantMessageEvent.type === "text_delta",
    ),
  );
  assert(fs.readFileSync(state.sessionFile, "utf8").includes("offline-response"));
  const promptDir = path.join(agentDir, "prompts");
  fs.mkdirSync(promptDir);
  fs.writeFileSync(path.join(promptDir, "fixture-prompt.md"), "example");
  await api.reloadSessionConfig(id);
  assert.equal(api.getSessionPid(id), pid);
  assert.equal(api.getLiveSessionFile(id), state.sessionFile);
  const commands = (await api.fetchSlashCommands(id)) as { commands: { name: string }[] };
  assert(commands.commands.some((item) => item.name === "fixture-prompt"));
  assert(commands.commands.some((item) => item.name === "mcp"));
  assert.match(JSON.stringify(await api.fetchSessionMessages(id)), /offline-response/);
  const html = path.resolve("session.html");
  await api.exportHtml(id, html);
  assert(fs.statSync(html).size > 100);
  api.disposeSession(id);
  await api.waitForSessionDisposal(id);
  assert.deepEqual(exits, [id]);
  await checkColdExport(state.sessionFile);
  assert.deepEqual(api.listLiveSessions(), []);
  const original = fs.readFileSync(state.sessionFile);
  const newId = randomUUID();
  const fork = await api.startRecoveredSession(
    { sourceFile: state.sessionFile, cwd, newId, beforeSpawn: async () => {} },
    async (file) => {
      assert.notEqual(file, state.sessionFile);
      const [header] = fs.readFileSync(file, "utf8").split("\n");
      assert.equal(JSON.parse(header).parentSession, state.sessionFile);
      assert.equal(JSON.parse(header).id, newId);
    },
  );
  assert.match(JSON.stringify(await api.fetchSessionMessages(fork.runtimeId)), /offline-response/);
  api.disposeSession(fork.runtimeId);
  await api.waitForSessionDisposal(fork.runtimeId);
  assert.deepEqual(fs.readFileSync(state.sessionFile), original);
  const restored = await api.startSession({ cwd, sessionFile: state.sessionFile });
  assert.equal(await api.startSession({ cwd, sessionFile: state.sessionFile }), restored);
  const restoredState = (await api.fetchSessionState(restored, 15000)) as { sessionId: string };
  assert.equal(restoredState.sessionId, state.sessionId);
  assert.match(JSON.stringify(await api.fetchSessionMessages(restored)), /offline-response/);
  stream.length = 0;
  assert.equal(await api.promptSession(restored, "hold", { timeoutMs: 5000 }), "started");
  await waitFor(() => stream.some((e) => e.type === "message_update"));
  assert.equal(
    await api.promptSession(restored, "later", { streamingBehavior: "followUp" }),
    "queued",
  );
  assert.deepEqual((await api.clearSessionQueue(restored)).followUp, ["later"]);
  await api.abortSession(restored);
  await waitFor(() => stream.some((e) => e.type === "agent_settled" && e.aborted === true));
  api.disposeSession(restored);
  await api.waitForSessionDisposal(restored);
  assert.deepEqual(exits, [id, fork.runtimeId, restored]);
  assert.deepEqual(errors, []);
  assert.equal(requests, 3);
  assert.deepEqual(api.listLiveSessions(), []);

  // 真实定时器经协调器冷启动，完成时刻必须来自 agent_settled，而非 prompt 受理。
  const scheduler: typeof import("../../src/main/scheduler/taskScheduler") = require(
    main("scheduler/taskScheduler"),
  );
  scheduler.initTaskScheduler();
  try {
    const task = scheduler.createScheduledTask({
      name: "once",
      cwd,
      prompt: "timer-round",
      rule: { kind: "once", at: Date.now() + 250 },
    });
    const runs = () =>
      scheduler.getSchedulerSnapshot().runs.filter((run) => run.taskId === task.id);
    await waitFor(() => !!runs()[0]?.finishedAt || runs()[0]?.status === "failed");
    const [run] = runs();
    assert.equal(run.status, "dispatched", run.error);
    assert.equal(run.trigger, "schedule");
    assert(run.sessionFile && run.sessionId && run.finishedAt);
    assert(fs.readFileSync(run.sessionFile, "utf8").includes("timer-done"));
    assert.equal(runs().length, 1);
    api.disposeSession(run.sessionId);
    await api.waitForSessionDisposal(run.sessionId);
  } finally {
    scheduler.disposeTaskScheduler();
  }
  console.log("Scheduled SDK run and completion: OK");

  await checkMobileBridge(cwd);
  assert.deepEqual(errors, []);
  assert.equal(requests, 6);
  assert.deepEqual(api.listLiveSessions(), []);
  console.log("Mobile v2 bridge: create, send, duplicate, history, stop and revoke: OK");

  await checkModelContinuity(cwd);
  assert.deepEqual(errors, []);
  assert.deepEqual(api.listLiveSessions(), []);
  console.log("SDK OAuth refresh, model switch, compaction and reopen: OK");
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
    (error: unknown) => {
      console.error(error);
      app.exit(1);
    },
  );
