import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("electron", () => ({ app: { getPath: () => "" } }));

import { fetchModelsForCredential } from "./piCredentialModels";

let root = "";
let sourceAgent = "";

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-credential-models-test-"));
  sourceAgent = path.join(root, "agent");
  fs.mkdirSync(path.join(sourceAgent, "npm"), { recursive: true });
  fs.mkdirSync(path.join(sourceAgent, "sessions"), { recursive: true });
  fs.writeFileSync(path.join(sourceAgent, "settings.json"), '{"packages":["npm:demo"]}', "utf8");
  fs.writeFileSync(path.join(sourceAgent, "models.json"), '{"providers":{}}', "utf8");
  fs.writeFileSync(
    path.join(sourceAgent, "auth.json"),
    JSON.stringify({ active: { type: "api_key", key: "active-secret" } }, null, 2),
    "utf8",
  );
  fs.writeFileSync(path.join(sourceAgent, "private.txt"), "private", "utf8");
  fs.writeFileSync(path.join(sourceAgent, "newapi-models.json"), '{"stale":true}', "utf8");
  fs.writeFileSync(path.join(sourceAgent, "npm", "keep.txt"), "keep", "utf8");
  fs.writeFileSync(path.join(sourceAgent, "sessions", "private.txt"), "private", "utf8");
});

afterEach(() => {
  fs.rmSync(root, { recursive: true, force: true });
});

describe("fetchModelsForCredential", () => {
  it("只把当前凭据投影进临时 agent 目录，并过滤回该厂商的模型", async () => {
    const originalAuth = fs.readFileSync(path.join(sourceAgent, "auth.json"), "utf8");
    const targetAuth = {
      type: "oauth",
      access: "target-key",
      refresh: "",
      expires: Number.MAX_SAFE_INTEGER,
      baseUrl: "https://target.example",
      api: "openai-responses",
    };
    let tempAgentDir = "";

    const models = await fetchModelsForCredential(
      { provider: "newapi", auth: targetAuth },
      {
        sourceAgentDir: sourceAgent,
        fetchAvailableModels: async (_timeoutMs, requiredProvider, options) => {
          expect(requiredProvider).toBe("newapi");
          tempAgentDir = options?.env?.PI_CODING_AGENT_DIR ?? "";
          expect(options?.cwd).toBe(path.dirname(tempAgentDir));
          expect(fs.existsSync(path.join(tempAgentDir, "private.txt"))).toBe(false);
          expect(path.basename(path.dirname(tempAgentDir))).toMatch(/^pidesk-credential-models-/);
          expect(JSON.parse(fs.readFileSync(path.join(tempAgentDir, "auth.json"), "utf8"))).toEqual(
            { newapi: targetAuth },
          );
          expect(fs.readFileSync(path.join(tempAgentDir, "settings.json"), "utf8")).toContain(
            "npm:demo",
          );
          expect(fs.readFileSync(path.join(tempAgentDir, "npm", "keep.txt"), "utf8")).toBe("keep");
          expect(fs.existsSync(path.join(tempAgentDir, "sessions"))).toBe(false);
          expect(fs.existsSync(path.join(tempAgentDir, "newapi-models.json"))).toBe(false);
          return {
            models: [
              { provider: "newapi", id: "target-model", name: "Target Model" },
              { provider: "newapi", id: "run-login-newapi", name: "Run /login newapi" },
              { provider: "other", id: "other-model", name: "Other Model" },
            ],
          };
        },
      },
    );

    expect(tempAgentDir).not.toBe("");
    expect(models).toEqual([
      { provider: "newapi", modelId: "target-model", label: "Target Model" },
    ]);
    expect(fs.existsSync(tempAgentDir)).toBe(false);
    expect(fs.readFileSync(path.join(sourceAgent, "auth.json"), "utf8")).toBe(originalAuth);
    expect(fs.readFileSync(path.join(sourceAgent, "npm", "keep.txt"), "utf8")).toBe("keep");
  });

  it("探测失败时仍清理临时目录", async () => {
    let tempAgentDir = "";
    await expect(
      fetchModelsForCredential(
        { provider: "openai", auth: { type: "api_key", key: "draft-key" } },
        {
          sourceAgentDir: sourceAgent,
          fetchAvailableModels: async (_timeoutMs, _provider, options) => {
            tempAgentDir = options?.env?.PI_CODING_AGENT_DIR ?? "";
            throw new Error("probe failed");
          },
        },
      ),
    ).rejects.toThrow("probe failed");
    expect(tempAgentDir).not.toBe("");
    expect(fs.existsSync(tempAgentDir)).toBe(false);
  });
});
