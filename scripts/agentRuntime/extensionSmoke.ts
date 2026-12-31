import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { app } from "electron";
import type { PiAgentEvent } from "../../src/shared/ipc";
import type { ExtensionViewPush } from "../../src/shared/view";

const main = (file: string) =>
  path.join(process.env.PIDESK_SMOKE_ROOT as string, "dist/main", file);
const cwd = path.resolve("项目");
const agent = process.env.PI_CODING_AGENT_DIR as string;
const packages = process.env.PIDESK_TEST_PACKAGES as string;
const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
const events: typeof import("../../src/main/session/sessionEvents") = require(
  main("session/sessionEvents"),
);
const host: typeof import("../../src/main/view/viewHost") = require(main("view/viewHost"));
const deadline = setTimeout(() => app.exit(1), 100_000);

// 只有本机脚本化模型可以驱动作业和子 Agent；不读取真实模型或凭据。
interface Call {
  name: string;
  args: object;
}
let endpoint = "";
let pending: Call | undefined;
let childCalls = 0;
let parentReceivedResult = false;
let requests = 0;
let releaseBackground: (() => void) | undefined;
const server = http.createServer(async (req, res) => {
  let body = "";
  for await (const chunk of req) body += chunk;
  if (req.url === "/v1/models") {
    res.writeHead(200, { "content-type": "application/json" });
    res.end(JSON.stringify({ data: [{ id: "local-mock" }] }));
    return;
  }
  if (req.url === "/v1/images/generations") {
    assert.equal(req.headers.authorization, "Bearer local-image-key");
    res.writeHead(200, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        data: [
          {
            b64_json:
              "iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNk+A8AAQUBAScY42YAAAAASUVORK5CYII=",
          },
        ],
      }),
    );
    return;
  }
  const id = `test-${++requests}`;
  let call = pending;
  pending = undefined;
  const { messages } = JSON.parse(body);
  if (!Array.isArray(messages)) {
    res.writeHead(404);
    res.end();
    return;
  }
  const child =
    messages.at(-1).role === "user" && JSON.stringify(messages.at(-1)).includes("child-task");
  if (child) childCalls++;
  if (messages.at(-1).role === "tool" && JSON.stringify(messages.at(-1)).includes("child-reply"))
    parentReceivedResult = true;
  const childTask = messages.findLast(
    (message) => message.role === "user" && JSON.stringify(message).includes("child-task"),
  );
  if (childTask && JSON.stringify(childTask).includes("child-task-background")) {
    await new Promise<void>((resolve) => {
      releaseBackground = resolve;
    });
  }
  if (childTask && JSON.stringify(childTask).includes("child-task-failure")) {
    res.writeHead(400, { "content-type": "application/json" });
    res.end(
      JSON.stringify({
        error: { message: "fixture child failure", type: "invalid_request_error" },
      }),
    );
    return;
  }
  const budgetTask = childTask && JSON.stringify(childTask).includes("child-task-budget");
  if (budgetTask) call = { name: "ls", args: { path: "." } };
  res.writeHead(200, { "Content-Type": "text/event-stream" });
  const emit = (delta: object, finish_reason: string | null = null) => {
    const chunk = {
      id,
      object: "chat.completion.chunk",
      model: "mock",
      choices: [{ index: 0, delta, finish_reason }],
    };
    res.write(`data: ${JSON.stringify(chunk)}\n\n`);
  };
  emit({ role: "assistant" });
  if (call) {
    if (budgetTask) emit({ content: "child-partial-findings" });
    emit({
      tool_calls: [
        {
          index: 0,
          id,
          type: "function",
          function: { name: call.name, arguments: JSON.stringify(call.args) },
        },
      ],
    });
  } else {
    emit({ content: child ? "child-reply" : "parent-done" });
  }
  emit({}, call ? "tool_calls" : "stop");
  res.end("data: [DONE]\n\n");
});

interface RestartFixture {
  sessionFile: string;
  sessionId: string;
  jobId: string;
  pid: number;
  startedAt: number;
}

async function prepareProfile() {
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert(address && typeof address !== "string");
  endpoint = `http://127.0.0.1:${address.port}`;
  if (!packages) {
    process.env.YOKI_IMAGE_BASE_URL = `${endpoint}/v1`;
    process.env.YOKI_IMAGE_API_KEY = "local-image-key";
    const settings: typeof import("../../src/main/settings/settings") = require(
      main("settings/settings"),
    );
    settings.updateSettings({
      nativeFeatures: { ...settings.getSettings().nativeFeatures, telegram: true, workflows: true },
    });
  }
  fs.mkdirSync(cwd);
  fs.mkdirSync(agent, { recursive: true });
  const entries = !packages
    ? []
    : [
        "yoki-plan/index.ts",
        "pi-bash-jobs/index.ts",
        "pi-subagents/src/index.ts",
        "yoki-ask-user-question/index.ts",
      ].map((name) => path.join(packages, name));
  for (const entry of entries) assert(fs.existsSync(entry), entry);
  assert(fs.existsSync(process.env.PIDESK_TEST_BASH as string));
  fs.writeFileSync(
    path.join(agent, "settings.json"),
    JSON.stringify({
      defaultProvider: "fixture",
      defaultModel: "mock",
      defaultProjectTrust: "never",
      retry: { enabled: false },
      extensions: entries,
      skills: packages ? [path.join(packages, "yoki-skills/skills")] : [],
      shellPath: process.env.PIDESK_TEST_BASH,
    }),
  );
  fs.writeFileSync(
    path.join(agent, "models.json"),
    JSON.stringify({
      providers: {
        fixture: {
          api: "openai-completions",
          baseUrl: `http://127.0.0.1:${address.port}/v1`,
          apiKey: "fixture-only",
          models: [
            {
              id: "mock",
              name: "Mock",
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
}

async function run() {
  const restart: RestartFixture | undefined =
    process.env.PIDESK_TEST_RESTORE === "1"
      ? JSON.parse(fs.readFileSync("restart.json", "utf8"))
      : undefined;
  const { procService }: typeof import("../../src/main/proc/procService") = require(
    main("proc/procService"),
  );
  const { bashJobAccess }: typeof import("../../src/main/view/viewBashServices") = require(
    main("view/viewBashServices"),
  );
  // 与桌面启动顺序一致，打开历史不会等待后台进程枚举。
  if (restart) void procService.adoptSurvivors();
  else await prepareProfile();
  const stream: PiAgentEvent[] = [];
  const errors: string[] = [];
  const notices: string[] = [];
  events.subscribeSessionEvents((msg) => {
    if (msg.type === "event") stream.push(msg.payload);
    if (msg.type === "eventBatch") stream.push(...msg.payload);
    if (msg.type === "error") errors.push(msg.payload);
  });
  const views: ExtensionViewPush[] = [];
  const liveViews = new Map<string, Extract<ExtensionViewPush, { type: "open" }>>();
  // 只截取渲染进程最终收到的投影，实际管道、身份校验与操作回传仍走 View Host。
  const windows: { getMainWindow: () => unknown } = require(main("window/createMainWindow"));
  windows.getMainWindow = () => ({
    webContents: {
      send(channel: string, value: ExtensionViewPush) {
        if (channel !== "pidesk:view:output") return;
        views.push(value);
        if (value.type === "open") liveViews.set(value.id, value);
        else if (value.type === "closed") liveViews.delete(value.id);
        else if (value.root) {
          const view = liveViews.get(value.id);
          if (view) liveViews.set(value.id, { ...view, root: value.root });
        }
      },
    },
  });
  let id: string;
  if (!packages && !restart) {
    const {
      getCatalogSnapshot,
    }: typeof import("../../src/main/extension/contributionCatalog") = require(
      main("extension/contributionCatalog"),
    );
    const {
      activateContribution,
    }: typeof import("../../src/main/view/contributionActivation") = require(
      main("view/contributionActivation"),
    );
    const { entries } = getCatalogSnapshot(cwd);
    const plan = entries.find(
      (entry) => entry.placement === "access-mode" && entry.id === "yoki-plan",
    );
    assert(plan && plan.icon === "clipboard");
    assert.deepEqual(api.listLiveSessions(), []);
    const active = await activateContribution({
      cwd,
      contributionKey: plan.key,
      actionId: "mode:activate",
    });
    const mode = liveViews.get(active.liveViewId)?.placementHint?.mode;
    assert.equal(mode?.title, plan.title);
    assert.equal(mode?.icon, plan.icon);
    assert.equal(host.getViewModeState(active.liveViewId)?.active, true);
    const full = await activateContribution({
      cwd,
      sessionId: active.sessionId,
      contributionKey: plan.key,
      actionId: "mode:deactivate",
    });
    assert.equal(full.liveViewId, active.liveViewId);
    assert.equal(host.getViewModeState(full.liveViewId)?.active, false);
    api.disposeSession(active.sessionId);
    await api.waitForSessionDisposal(active.sessionId);
    console.log("Native plan mode: cold activation and return to full access: OK");
    const panels = entries.filter((entry) => entry.placement === "panel");
    assert.deepEqual(
      panels.map((entry) => entry.id),
      ["bash-jobs", "subagents", "telegram-bridge"],
    );
    assert.deepEqual(api.listLiveSessions(), []);
    let sessionId: string | undefined;
    for (const panel of panels) {
      const result = await activateContribution({
        cwd,
        sessionId,
        contributionKey: panel.key,
        actionId: "view:open",
      });
      sessionId ??= result.sessionId;
      assert.equal(result.sessionId, sessionId);
      assert.equal(liveViews.get(result.liveViewId)?.placementHint?.panelId, panel.id);
    }
    assert(sessionId);
    id = sessionId;
    console.log("Native sidebar: cold catalog and live panel activation: OK");
  } else {
    id = await api.startSession({ cwd, sessionFile: restart?.sessionFile });
  }
  const { sessionFile } = (await api.fetchSessionState(id, 30000)) as { sessionFile: string };
  const { commands } = (await api.fetchSlashCommands(id)) as { commands: { name: string }[] };
  for (const name of [
    "plan",
    "agents",
    "bash-jobs",
    ...(packages
      ? ["skill:skill-creator"]
      : ["skills", "newapi", "login", "image-gen", "busy-retry", "telegram-status"]),
  ]) {
    assert(
      commands.some((c) => c.name === name),
      `Missing ${name}; registered: ${commands.map((c) => c.name)}`,
    );
  }
  async function wait(label: string, test: () => boolean) {
    const end = Date.now() + 30000;
    while (!test()) {
      if (Date.now() > end || errors.length)
        throw new Error(
          `${label}: ${errors.join(" ")}, requests=${requests}, views=${views.map((v) => (v.type === "closed" ? v.type : v.root?.type)).slice(-15)}`,
        );
      await delay(30);
    }
  }
  async function turn(name: string, args: object, blocked = false) {
    stream.length = 0;
    pending = { name, args };
    assert.equal(await api.promptSession(id, `test ${name}`), "started");
    await wait(name, () => stream.some((e) => e.type === "agent_settled"));
    const result = stream.find((e) => e.type === "tool_execution_end" && e.toolName === name);
    assert(
      result?.type === "tool_execution_end" && !!result.isError === blocked,
      JSON.stringify(result ?? stream.map((e) => e.type)).slice(0, 800),
    );
    return result;
  }
  const opened = (slot: string) =>
    [...liveViews.values()].find(
      (v) => v.sessionId === id && (v.placement === slot || v.root.type === slot),
    );
  const jobs = () => {
    const root = opened("bash-workspace")?.root;
    return root?.type === "bash-workspace" ? root.jobs : [];
  };
  if (restart) {
    assert.notEqual(id, restart.sessionId);
    assert.equal(sessionFile, restart.sessionFile);
    assert.deepEqual(procService.listAlive(restart.sessionId), []);
    const recovered = () => jobs().find((job) => job.id === restart.jobId);
    await wait("restored job", () => !!recovered());
    await wait("adopted process", () =>
      procService
        .listAlive(id)
        .some((p) => p.pid === restart.pid && p.startedAt === restart.startedAt),
    );
    const view = opened("bash-workspace");
    const job = recovered();
    assert(view && job?.pid && job.status === "orphaned");
    assert.equal(job.exitCode, undefined);
    // Windows 上原 Git Bash 包装进程可能已退出，实际工作进程却还活着。
    // 分别核对两者，不能将被认领子进程的 PID 当成扩展记录的根 PID。
    const { enumerateProcesses }: typeof import("../../src/main/proc/processKill") = require(
      main("proc/processKill"),
    );
    const snapshot = await enumerateProcesses();
    assert(snapshot);
    assert.equal(snapshot.get(restart.pid)?.startedAt, restart.startedAt);
    const detail = await bashJobAccess.inspect(view.id, job.id);
    assert.equal(detail.alive, snapshot.has(job.pid));
    assert.equal(detail.root?.pid, snapshot.get(job.pid)?.pid);
    assert(await procService.hasBackgroundWork(id));
    // 等宿主确认认领后再让测试进程自行退出，避免机器速度影响重启窗口。
    fs.rmSync(path.join(cwd, "keep-job"));
    const end = Date.now() + 15000;
    while (await procService.hasBackgroundWork(id)) {
      assert(Date.now() < end, "A finished background process still blocks idle reclaim");
      await delay(1500);
    }
    const afterExit = await enumerateProcesses();
    assert(afterExit);
    assert.notEqual(afterExit.get(restart.pid)?.startedAt, restart.startedAt);
    assert.equal(recovered()?.status, "orphaned");
    assert.equal(recovered()?.exitCode, undefined);
    api.disposeSession(id);
    await api.waitForSessionDisposal(id);
    assert.deepEqual(errors, []);
    console.log("Restart: same JSONL, live process adoption, orphan status and idle release: OK");
    fs.writeFileSync("success", app.isPackaged ? "packaged" : "development");
    return;
  }
  if (!packages) {
    notices.length = 0;
    events.subscribeSessionUiEvents((msg) => {
      if (msg.type === "notice") {
        notices.push(msg.payload.message);
        return;
      }
      if (msg.type !== "request") return;
      const { method, options, title } = msg.payload;
      if (method === "confirm" && title === "Pi Skills")
        api.respondSessionUi(id, msg.id, { confirmed: true });
      else if (method === "select") api.respondSessionUi(id, msg.id, { value: options?.[0] });
      else if (method === "input")
        api.respondSessionUi(id, msg.id, {
          value: title.includes("base URL") ? endpoint : "fixture-key",
        });
      else api.respondSessionUi(id, msg.id, { cancelled: true });
    });
    assert.equal(await api.promptSession(id, "/login newapi"), "handled");
    await wait(
      "New API login",
      () =>
        fs.existsSync(path.join(agent, "auth.json")) || notices.some((s) => s.includes("failed")),
    );
    assert(fs.existsSync(path.join(agent, "auth.json")), notices.join(" "));
    assert(!notices.join(" ").includes("fixture-key"));
    await wait("New API ready", () => notices.some((s) => s.includes("Logged in")));
    const image = await turn("generate_image", { prompt: "A blue square" });
    assert(JSON.stringify(image.result).includes(".png"));
    assert.equal(fs.readdirSync(path.join(cwd, ".pi/yoki/artifacts/images")).length, 1);
    const question = turn("ask_user_question", {
      questions: [
        {
          question: "Pick a color",
          header: "Color",
          options: [
            { label: "Blue", description: "Ocean" },
            { label: "Red", description: "Sun" },
          ],
        },
      ],
    });
    await wait("question widget", () => !!opened("widget"));
    const widget = opened("widget");
    assert(widget);
    host.sendViewEvent(widget.id, {
      type: "action",
      actionId: "submit",
      values: { q0: "opt:0:0" },
    });
    assert(JSON.stringify((await question).result).includes("Blue"));
    console.log("Native NewAPI login, image output and questionnaire: OK");
  }
  await wait("plan view", () => !!opened("access-mode"));
  const mode = opened("access-mode");
  assert(mode);
  host.sendViewEvent(mode.id, { type: "action", actionId: "mode:activate" });
  await wait("plan active", () => !!host.getViewModeState(mode.id)?.active);
  const denied = await turn(
    "bash",
    { command: "echo blocked > forbidden.txt", mode: "finish" },
    true,
  );
  assert.match(JSON.stringify(denied.result), /plan mode/i);
  assert(!fs.existsSync(path.join(cwd, "forbidden.txt")));
  host.sendViewEvent(mode.id, { type: "action", actionId: "mode:deactivate" });
  await wait("plan off", () => host.getViewModeState(mode.id)?.active === false);
  console.log("Extension commands, skills and View access mode gate: OK");
  const childResult = await turn("Agent", {
    prompt: "child-task",
    description: "check local fixture",
    subagent_type: "general-purpose",
    run_in_background: false,
    max_turns: 4,
  });
  assert.equal(childCalls, 1);
  assert(parentReceivedResult, JSON.stringify(childResult.result).slice(0, 900));
  await wait("agent workspace", () =>
    views.some(
      (v) => v.type !== "closed" && v.root?.type === "agent-workspace" && v.root.agents.length > 0,
    ),
  );
  console.log("Subagent execution, parent result and workspace: OK");
  if (!packages) {
    const parallel = await turn("SubagentWorkflow", {
      tasks: [
        { prompt: "child-task-a", description: "a" },
        { prompt: "child-task-b", description: "b" },
      ],
    });
    assert.equal(childCalls, 3, JSON.stringify(parallel.result));
    const defaultAgent = await turn("Agent", {
      prompt: "child-task-default",
      description: "default turn limit",
    });
    assert.equal((defaultAgent.result as { details: { maxTurns: number } }).details.maxTurns, 100);
    const failedAgent = await turn(
      "Agent",
      {
        prompt: "child-task-failure",
        description: "provider failure",
      },
      true,
    );
    assert(JSON.stringify(failedAgent.result).includes("fixture child failure"));
    const mixed = await turn(
      "SubagentWorkflow",
      {
        tasks: [
          { prompt: "child-task-success", description: "success" },
          { prompt: "child-task-failure", description: "failure" },
        ],
      },
      true,
    );
    const mixedDetails = (
      mixed.result as { details: { results: { status: string; id: string }[] } }
    ).details;
    assert.deepEqual(
      mixedDetails.results.map((result) => result.status),
      ["completed", "error"],
    );
    assert(mixedDetails.results.every((result) => typeof result.id === "string"));
    const budgetAgent = await turn(
      "Agent",
      {
        prompt: "child-task-budget",
        description: "bounded continuation",
        max_turns: 2,
      },
      true,
    );
    const budgetDetails = (budgetAgent.result as { details: { turns: number; status: string } })
      .details;
    assert.equal(budgetDetails.turns, 2);
    assert.equal(budgetDetails.status, "error");
    assert(JSON.stringify(budgetAgent.result).includes("child-partial-findings"));
    const backgroundAgent = await turn("Agent", {
      prompt: "child-task-background",
      description: "background occupancy",
      run_in_background: true,
    });
    await wait("background request", () => !!releaseBackground);
    const settledBefore = stream.filter((event) => event.type === "agent_settled").length;
    try {
      const state = (await api.fetchSessionState(id)) as {
        activeTaskCount: number;
        isStreaming: boolean;
      };
      assert.equal(state.isStreaming, false);
      assert.equal(state.activeTaskCount, 1);
      const {
        disposeIdleSession,
      }: typeof import("../../src/main/session/disposeIdleSession") = require(
        main("session/disposeIdleSession"),
      );
      assert.equal(await disposeIdleSession(id), "busy");
    } finally {
      releaseBackground?.();
      releaseBackground = undefined;
    }
    await wait(
      "background completion follow-up",
      () => stream.filter((event) => event.type === "agent_settled").length > settledBefore,
    );
    assert.equal(
      ((await api.fetchSessionState(id)) as { activeTaskCount: number }).activeTaskCount,
      0,
    );
    const backgroundId = (backgroundAgent.result as { details: { id: string } }).details.id;
    const backgroundResult = await turn("get_subagent_result", { agent_id: backgroundId });
    assert.equal(
      (backgroundResult.result as { details: { status: string } }).details.status,
      "completed",
    );
    console.log(
      "Native agents: default 100 turns, provider errors, partial workflow, turn limit and background idle protection: OK",
    );
    await wait("initial Bash workspace", () => !!opened("bash-workspace"));
    const previousBash = opened("bash-workspace");
    assert(previousBash);
    assert.equal(await api.promptSession(id, "/skills install skill-creator"), "handled");
    const until = Date.now() + 15000;
    while (
      !((await api.fetchSlashCommands(id)) as { commands: { name: string }[] }).commands.some(
        (c) => c.name === "skill:skill-creator",
      )
    ) {
      assert(
        Date.now() < until,
        "Skill was not loaded: " +
          JSON.stringify({
            notices,
            installed: fs.existsSync(
              path.join(agent, "skills/codex-managed/skill-creator/SKILL.md"),
            ),
            commands: await api.fetchSlashCommands(id),
          }).slice(0, 900),
      );
      await delay(200);
    }
    // 旧面板关闭与新面板注册来自不同连接，不能假定事件顺序。
    await wait("reloaded Bash workspace", () => {
      const current = opened("bash-workspace");
      return !!current && current.id !== previousBash.id && !liveViews.has(previousBash.id);
    });
    await wait("reloaded plan view", () => !liveViews.has(mode.id) && !!opened("access-mode"));
    console.log("Native parallel workflow and skill installation/reload: OK");
  }
  async function startJob(command: string, name: string) {
    const bash = await turn("bash", { command, label: "sample", mode: "detach" });
    const job = () => jobs().find((item) => item.sourceToolCallId === bash.toolCallId);
    const owner = () =>
      procService
        .listAlive(id)
        .find((p) => p.sourceToolCallId === bash.toolCallId && p.name.toLowerCase() === name);
    await wait("job pid and process owner", () => !!job()?.pid && !!owner());
    const live = job();
    const owned = owner();
    assert(live?.pid && live.status === "running" && owned?.startedAt);
    return { live, owned };
  }
  // Git Bash 可内建 sleep，需要独立且有界的子进程验证 Windows 归属。
  const { live, owned } = await startJob("echo ready; ping.exe -n 55 127.0.0.1", "ping.exe");
  if (!packages) {
    const previous = opened("bash-workspace");
    assert(previous);
    await api.reloadSessionConfig(id);
    await wait("task service survives reload", () => {
      const current = opened("bash-workspace");
      const job = jobs().find((item) => item.id === live.id);
      return (
        !!current &&
        current.id !== previous.id &&
        !liveViews.has(previous.id) &&
        job?.status === "running" &&
        job.pid === live.pid
      );
    });
    const priorAgent = (childResult.result as { details?: { id?: string } }).details?.id;
    assert(priorAgent);
    const retained = await turn("get_subagent_result", { agent_id: priorAgent });
    assert(JSON.stringify(retained.result).includes("completed"));
    console.log(
      "Native task services: live Bash and subagent results survive extension reload: OK",
    );
  }
  const view = opened("bash-workspace");
  assert(view);
  assert.equal(host.getBashJobContext(view.id, live.id).sessionId, id);
  const detail = await bashJobAccess.inspect(view.id, live.id);
  assert(detail.alive && detail.root?.pid === live.pid && live.pid !== api.getSessionPid(id));
  const { loadProcRegistry }: typeof import("../../src/main/settings/procRegistryStore") = require(
    main("settings/procRegistryStore"),
  );
  await wait("persisted owner", () =>
    loadProcRegistry().entries.some(
      (entry) =>
        entry.sessionFile === sessionFile &&
        entry.pid === owned.pid &&
        entry.startedAt === owned.startedAt,
    ),
  );
  assert(await procService.hasBackgroundWork(id));
  await turn("bash_job_stop", { job: live.id });
  await wait("stop", () => jobs().some((job) => job.id === live.id && job.status === "killed"));
  console.log("Bash workspace, Windows process ownership, idle protection and stop: OK");
  // 用同一 Electron 的 Node 模式，不查找外部 node。若第二个宿主没能启动，作业仍会自行退出。
  fs.writeFileSync(path.join(cwd, "keep-job"), "ready");
  const stopOnFile = `const fs=require("node:fs");
    setInterval(() => { if (!fs.existsSync("keep-job")) process.exit(0) }, 200);
    setTimeout(() => process.exit(1), 75000);`;
  const exe = process.execPath.replaceAll("\\", "/").replaceAll("'", "'\\''");
  const kept = await startJob(
    `ELECTRON_RUN_AS_NODE=1 '${exe}' -e '${stopOnFile}' > /dev/null 2>&1`,
    path.basename(process.execPath).toLowerCase(),
  );
  api.disposeSession(id);
  procService.prepareQuit("keep");
  await api.waitForSessionDisposal(id);
  assert.throws(() => host.getBashJobContext(view.id, live.id));
  assert.equal(host.getViewModeState(mode.id), null);
  assert.deepEqual(errors, []);
  const fixture: RestartFixture = {
    sessionFile,
    sessionId: id,
    jobId: kept.live.id,
    pid: kept.owned.pid,
    startedAt: kept.owned.startedAt,
  };
  fs.writeFileSync("restart.json", JSON.stringify(fixture), { flag: "wx" });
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
      console.error(error);
      fs.rmSync(path.join(cwd, "keep-job"), { force: true });
      const ids = api.listLiveSessions();
      for (const id of ids) api.disposeSession(id);
      await Promise.all(ids.map(api.waitForSessionDisposal));
      app.exit(1);
    },
  );
