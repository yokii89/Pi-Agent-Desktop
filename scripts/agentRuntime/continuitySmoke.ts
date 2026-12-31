import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { PiAgentEvent } from "../../src/shared/ipc";

const main = (name: string) =>
  path.join(process.env.PIDESK_SMOKE_ROOT as string, "dist/main", name);

// 只模拟供应商端。过期判断、凭据写盘和恢复仍走 SDK，不能让二次刷新掩盖丢失的写入。
function installProvider(agentDir: string, port: number) {
  fs.mkdirSync(path.join(agentDir, "extensions"));
  fs.writeFileSync(
    path.join(agentDir, "settings.json"),
    JSON.stringify({
      defaultProvider: "fixture",
      defaultModel: "mock",
      defaultProjectTrust: "never",
      compaction: { keepRecentTokens: 12 },
      retry: { enabled: false },
    }),
  );
  const auth = path.join(agentDir, "auth.json");
  fs.writeFileSync(
    auth,
    JSON.stringify({
      rotating: { type: "oauth", access: "fixture-expired", refresh: "fixture-first", expires: 1 },
    }),
    { flag: "wx" },
  );
  fs.writeFileSync(
    path.join(agentDir, "extensions/rotating.ts"),
    `export default function(pi) {
      pi.registerProvider("rotating", {
        baseUrl: "http://127.0.0.1:${port}/v1", api: "openai-completions",
        oauth: {
          name: "Offline OAuth",
          async login() { throw new Error("Unexpected interactive login"); },
          async refreshToken(previous) {
            if (previous.refresh !== "fixture-first") throw new Error("Unexpected refresh");
            return { access: "fixture-renewed", refresh: "fixture-next", expires: Date.now() + 3600000 };
          },
          getApiKey(credential) { return credential.access; },
        },
        models: [{
          id: "reasoner", name: "Offline Reasoner", input: ["text"], reasoning: true,
          contextWindow: 64000, maxTokens: 4096,
          cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
        }],
      });
    }`,
    { flag: "wx" },
  );
  return auth;
}

/** 验证切换模型、连续对话、压缩与进程重建后实际发给供应商的上下文。 */
export async function checkModelContinuity(cwd: string) {
  const api: typeof import("../../src/main/session/piSession") = require(main("session/piSession"));
  const events: typeof import("../../src/main/session/sessionEvents") = require(
    main("session/sessionEvents"),
  );
  const replies = ["initial-answer", "noted", "compacted-memory", "reopened"];
  const bodies: string[] = [];
  const server = http.createServer(async (req, res) => {
    let body = "";
    for await (const chunk of req) body += chunk;
    const content = replies[bodies.length];
    bodies.push(body);
    if (!content || req.headers.authorization !== "Bearer fixture-renewed") {
      res.writeHead(400).end();
      return;
    }
    const chunk = {
      id: `turn-${bodies.length}`,
      object: "chat.completion.chunk",
      model: "reasoner",
      choices: [{ index: 0, delta: { role: "assistant", content }, finish_reason: "stop" }],
    };
    res.writeHead(200, { "Content-Type": "text/event-stream" });
    res.end(`data: ${JSON.stringify(chunk)}\n\ndata: [DONE]\n\n`);
  });
  const previous = process.env.PI_CODING_AGENT_DIR;
  assert(previous);
  let id = "";
  const stream: PiAgentEvent[] = [];
  const unsubscribe = events.subscribeSessionEvents((msg) => {
    if (msg.sessionId !== id) return;
    if (msg.type === "event") stream.push(msg.payload);
    if (msg.type === "eventBatch") stream.push(...msg.payload);
  });
  async function turn(text: string, expected: string) {
    stream.length = 0;
    assert.equal(await api.promptSession(id, text), "started");
    const end = Date.now() + 10000;
    while (!stream.some((event) => event.type === "agent_settled")) {
      assert(api.hasSession(id) && Date.now() < end, `Turn did not settle: ${text}`);
      await delay(20);
    }
    assert(
      stream.some(
        (event) =>
          event.type === "message_end" &&
          event.message.role === "assistant" &&
          event.message.stopReason === "stop" &&
          JSON.stringify(event.message.content).includes(expected),
      ),
      `Missing reply: ${expected}`,
    );
  }
  try {
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject).listen(0, "127.0.0.1", resolve);
    });
    const address = server.address();
    assert(address && typeof address !== "string");
    // 其他场景会创建空 auth.json；为本场景独立建档，禁止覆盖已有凭据。
    const profile = fs.mkdtempSync(path.resolve("continuity-"));
    fs.copyFileSync(path.join(previous, "models.json"), path.join(profile, "models.json"));
    const auth = installProvider(profile, address.port);
    process.env.PI_CODING_AGENT_DIR = profile;
    id = await api.startSession({ cwd });
    const state = async () =>
      (await api.fetchSessionState(id, 15000)) as {
        model: { id: string; provider: string };
        thinkingLevel: string;
      };
    assert.equal((await state()).model.provider, "fixture");
    const model = await api.setSessionModel(id, "rotating", "reasoner");
    assert.doesNotMatch(JSON.stringify(model), /fixture-|127\.0\.0\.1/);
    await api.setThinkingLevel(id, "low");
    assert.equal((await state()).thinkingLevel, "low");
    await turn("remember this", "initial-answer");
    await api.setThinkingLevel(id, "medium");
    // 保留最近一轮应答，并让第一轮进入可压缩的历史范围。
    await turn("Please keep the previous answer in memory for the next round.", "noted");
    assert.match(bodies[1], /initial-answer/);
    await api.compactSession(id);
    assert(stream.some((e) => e.type === "compaction_start"));
    const compaction = stream.find((event) => event.type === "compaction_end");
    assert(compaction && !compaction.aborted);
    // SDK 可能附加分段标题，断言摘要内容而非上游排版。
    assert(compaction.result?.summary?.includes("compacted-memory"));
    assert.match(bodies[2], /initial-answer/);
    const file = api.getLiveSessionFile(id);
    assert(file);
    api.disposeSession(id);
    await api.waitForSessionDisposal(id);
    const saved = JSON.parse(fs.readFileSync(auth, "utf8")).rotating;
    assert.equal(saved.access, "fixture-renewed");
    assert.equal(saved.refresh, "fixture-next");
    assert(saved.expires > Date.now());
    const history = fs.readFileSync(file, "utf8");
    const entries = history
      .trim()
      .split("\n")
      .map((line) => JSON.parse(line));
    assert(
      entries.some((e) => e.type === "compaction" && e.summary === compaction.result?.summary),
    );
    assert.doesNotMatch(history, /fixture-renewed|fixture-next/);
    id = await api.startSession({ cwd, sessionFile: file });
    const restored = await state();
    assert.equal(restored.model.provider, "rotating");
    assert.equal(restored.model.id, "reasoner");
    assert.equal(restored.thinkingLevel, "medium");
    await turn("recall", "reopened");
    assert.equal(bodies.length, replies.length);
    assert.match(bodies[3], /compacted-memory/);
    assert.match(bodies[3], /"noted"/);
    assert.doesNotMatch(bodies[3], /initial-answer/);
  } finally {
    process.env.PI_CODING_AGENT_DIR = previous;
    unsubscribe();
    server.close();
    server.closeAllConnections();
    if (id) {
      api.disposeSession(id);
      await api.waitForSessionDisposal(id);
    }
  }
}
