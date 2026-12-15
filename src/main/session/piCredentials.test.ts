import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const bag = vi.hoisted(() => ({ userData: "" }));

vi.mock("electron", () => ({ app: { getPath: () => bag.userData } }));

import {
  activateCredential,
  resolveCredentialAuthForModelProbe,
  upsertCredential,
} from "./piCredentials";

let root = "";
let originalAgentDir: string | undefined;

beforeEach(() => {
  root = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-credentials-test-"));
  const agentDir = path.join(root, "agent");
  const userData = path.join(root, "userData");
  fs.mkdirSync(agentDir, { recursive: true });
  fs.mkdirSync(userData, { recursive: true });
  bag.userData = userData;
  originalAgentDir = process.env.PI_CODING_AGENT_DIR;
  process.env.PI_CODING_AGENT_DIR = agentDir;
});

afterEach(() => {
  if (originalAgentDir === undefined) delete process.env.PI_CODING_AGENT_DIR;
  else process.env.PI_CODING_AGENT_DIR = originalAgentDir;
  fs.rmSync(root, { recursive: true, force: true });
});

describe("resolveCredentialAuthForModelProbe", () => {
  it("编辑非激活凭据时使用该凭据自己的密钥和网关地址", () => {
    const first = upsertCredential({
      name: "公司",
      provider: "newapi",
      apiKey: "sk-active-1111",
      baseUrl: "https://active.example/v1",
      api: "openai-completions",
    });
    const second = upsertCredential({
      name: "个人",
      preferredModel: "old-preference",
      provider: "newapi",
      apiKey: "sk-target-2222",
      baseUrl: "https://target.example/v1",
      api: "openai-responses",
    });
    const active = first.providers.find((item) => item.name === "公司");
    const target = second.providers.find((item) => item.name === "个人");
    expect(active).toBeTruthy();
    expect(target).toBeTruthy();

    activateCredential(active?.id ?? "");
    const authPath = path.join(root, "agent", "auth.json");
    const registryPath = path.join(bag.userData, "credentials.json");
    const originalAuth = fs.readFileSync(authPath, "utf8");
    const originalRegistry = fs.readFileSync(registryPath, "utf8");
    const probe = resolveCredentialAuthForModelProbe({
      id: target?.id,
      provider: "newapi",
      apiKey: null,
      baseUrl: null,
      api: null,
    });

    expect(fs.readFileSync(authPath, "utf8")).toBe(originalAuth);
    expect(fs.readFileSync(registryPath, "utf8")).toBe(originalRegistry);
    expect(probe).toEqual({
      provider: "newapi",
      auth: {
        type: "oauth",
        access: "sk-target-2222",
        refresh: "",
        expires: Number.MAX_SAFE_INTEGER,
        baseUrl: "https://target.example",
        api: "openai-responses",
      },
    });
  });

  it("新建时不会迁移已有 pi 登录，缺少密钥也不会回退到激活项", () => {
    fs.writeFileSync(
      path.join(root, "agent", "auth.json"),
      JSON.stringify({ openai: { type: "api_key", key: "active-test-key" } }),
    );
    expect(() => resolveCredentialAuthForModelProbe({ provider: "openai" })).toThrow();
    expect(
      resolveCredentialAuthForModelProbe({ provider: "openai", apiKey: "draft-test-key" }).auth.key,
    ).toBe("draft-test-key");
    expect(fs.existsSync(path.join(bag.userData, "credentials.json"))).toBe(false);
  });

  it("网关换址时只允许使用明确填写的新密钥，禁止跨厂商复用旧密钥", () => {
    const {
      providers: [credential],
    } = upsertCredential({
      name: "原网关",
      provider: "newapi",
      apiKey: "old-test-key",
      baseUrl: "https://old.example",
    });
    const draft = {
      id: credential.id,
      provider: "newapi",
      baseUrl: "https://new.example/v1/",
      api: "openai-responses",
    };
    expect(() => resolveCredentialAuthForModelProbe(draft)).toThrow();
    expect(() =>
      resolveCredentialAuthForModelProbe({ id: credential.id, provider: "openai" }),
    ).toThrow();
    expect(
      resolveCredentialAuthForModelProbe({ ...draft, apiKey: "new-test-key" }).auth,
    ).toMatchObject({
      access: "new-test-key",
      baseUrl: "https://new.example",
      api: "openai-responses",
    });
  });

  it("新增凭据的探测使用当前表单里的新密钥和网关参数", () => {
    const probe = resolveCredentialAuthForModelProbe({
      provider: "newapi",
      apiKey: "sk-draft-3333",
      baseUrl: "https://draft.example/v1/",
      api: "openai-completions",
    });
    expect(probe.auth).toMatchObject({
      type: "oauth",
      access: "sk-draft-3333",
      baseUrl: "https://draft.example",
      api: "openai-completions",
    });
  });

  it("编辑官方凭据时未输入新密钥就沿用已保存密钥，输入新密钥则优先使用新值", () => {
    const snapshot = upsertCredential({
      name: "OpenAI 工作",
      provider: "openai",
      apiKey: "sk-openai-1234",
    });
    const credential = snapshot.providers[0];
    expect(credential).toBeTruthy();

    expect(
      resolveCredentialAuthForModelProbe({
        id: credential?.id,
        provider: "openai",
        apiKey: null,
      }).auth,
    ).toEqual({ type: "api_key", key: "sk-openai-1234" });

    expect(
      resolveCredentialAuthForModelProbe({
        id: credential?.id,
        provider: "openai",
        apiKey: "sk-openai-9999",
      }).auth,
    ).toEqual({ type: "api_key", key: "sk-openai-9999" });
  });
});
