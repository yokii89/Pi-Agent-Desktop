import assert from "node:assert/strict";
import fs from "node:fs/promises";
import http from "node:http";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { setTimeout as delay } from "node:timers/promises";
import type { ServerObservation, TrialConfig, Turn } from "./types";

/** Fixed local transport removes provider/network variance while retaining the real SDK. */
export async function prepareFixture(config: TrialConfig) {
  const observation: ServerObservation = {
    requests: 0,
    historyVerified: false,
    modes: [],
    turns: [],
    timings: {} as Record<string, number>,
  };
  const server = http.createServer(async (req, res) => {
    try {
      assert.equal(req.method, "POST");
      assert.equal(req.url, "/v1/chat/completions");
      let body = "";
      for await (const chunk of req) body += chunk;
      const payload = JSON.parse(body) as {
        messages: { role: string; content: unknown }[];
        tools?: { function: { name: string } }[];
      };
      // The plan extension appends hidden instructions after the actual user input.
      const users = payload.messages.filter(
        (message) =>
          message.role === "user" && JSON.stringify(message.content).includes("SESSION_STARTUP:"),
      );
      const turn: Turn = observation.requests === 0 ? "cold" : "reuse";
      assert.ok(
        JSON.stringify(users.at(-1)?.content).includes(`SESSION_STARTUP:${config.id}:${turn}`),
      );
      const plan = body.includes("[PLAN MODE ACTIVE]");
      assert.equal(plan, config.mode === "plan", "Wrong model context mode");
      const writeTools =
        payload.tools?.some((tool) => ["write", "edit"].includes(tool.function.name)) ?? false;
      assert.equal(writeTools, !plan, "Plan tool permissions did not match the selected mode");
      if (turn === "reuse")
        assert.ok(body.includes(`ANSWER_${config.id}_cold`), "Reuse lost the current conversation");
      observation.modes.push(plan);
      observation.turns.push(turn);
      observation.historyVerified = body.includes("HISTORICAL_ANSWER_7");
      assert.equal(observation.historyVerified, config.scenario === "history");
      observation.requests++;
      assert.ok(observation.requests <= 2, "Unexpected retry, tool loop, or duplicate submission");
      observation.timings[`${turn}:request`] = performance.now();
      res.writeHead(200, { "Content-Type": "text/event-stream", "Cache-Control": "no-cache" });
      const emit = (delta: object, finish_reason: string | null = null) => {
        res.write(
          "data: " +
            JSON.stringify({
              id: config.id,
              object: "chat.completion.chunk",
              model: "startup-fixture",
              choices: [{ index: 0, delta, finish_reason }],
            }) +
            "\n\n",
        );
      };
      emit({ role: "assistant" });
      await delay(80);
      observation.timings[`${turn}:thinking`] = performance.now();
      emit({ reasoning_content: `THINK_${config.id}_${turn}` });
      await delay(80);
      emit({ reasoning_content: " Checking the fixed fixture." });
      await delay(80);
      observation.timings[`${turn}:answer`] = performance.now();
      emit({ content: `ANSWER_${config.id}_${turn}` });
      await delay(80);
      emit({ content: " — fixed regression reply." });
      await delay(80);
      observation.timings[`${turn}:complete`] = performance.now();
      emit({}, "stop");
      res.end("data: [DONE]\n\n");
    } catch (error) {
      observation.error = error instanceof Error ? error.message : String(error);
      observation.timings.failed = performance.now();
      res.writeHead(500).end(error instanceof Error ? error.message : "Fixture failed");
    }
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const agent = process.env.PI_CODING_AGENT_DIR;
  assert.ok(agent);
  await fs.mkdir(agent, { recursive: true });
  const write = (name: string, value: object) =>
    fs.writeFile(path.join(agent, name), JSON.stringify(value));
  await write("settings.json", {
    defaultProvider: "startup-fixture",
    defaultModel: "startup-fixture",
    defaultProjectTrust: "never",
    defaultThinkingLevel: "medium",
    retry: { enabled: false },
  });
  await write("models.json", {
    providers: {
      "startup-fixture": {
        api: "openai-completions",
        baseUrl: `http://127.0.0.1:${address.port}/v1`,
        apiKey: "fixture-only",
        models: [
          {
            id: "startup-fixture",
            name: "Session startup fixture",
            reasoning: true,
            input: ["text"],
            contextWindow: 128000,
            maxTokens: 4096,
          },
        ],
      },
    },
  });
  await fs.mkdir(path.dirname(config.historyFile), { recursive: true });
  const lines: object[] = [
    {
      type: "session",
      version: 3,
      id: "startup-history",
      timestamp: "2026-12-01T00:00:00.000Z",
      cwd: config.workspace,
    },
  ];
  let parentId: string | null = null;
  for (let turn = 0; turn < 8; turn++) {
    for (const role of ["user", "assistant"] as const) {
      const id = role + turn;
      const timestamp = new Date(
        Date.UTC(2026, 11, 1, 0, turn, role === "assistant" ? 1 : 0),
      ).toISOString();
      lines.push({
        type: "message",
        id,
        parentId,
        timestamp,
        message: {
          role,
          content: [
            {
              type: "text",
              text: role === "user" ? `Historical question ${turn}` : `HISTORICAL_ANSWER_${turn}`,
            },
          ],
          timestamp: Date.parse(timestamp),
          ...(role === "assistant"
            ? {
                api: "openai-completions",
                provider: "startup-fixture",
                model: "startup-fixture",
                stopReason: "stop",
                usage: {
                  input: 10,
                  output: 10,
                  cacheRead: 0,
                  cacheWrite: 0,
                  totalTokens: 20,
                  cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0, total: 0 },
                },
              }
            : {}),
        },
      });
      parentId = id;
    }
  }
  lines.push({
    type: "custom",
    id: "saved-mode",
    parentId,
    timestamp: "2026-12-01T00:09:00.000Z",
    customType: "yoki-plan",
    data: { mode: config.mode === "full" ? "plan" : "edit" },
  });
  await fs.writeFile(
    config.historyFile,
    `${lines.map((line) => JSON.stringify(line)).join("\n")}\n`,
  );
  return { server, observation };
}
