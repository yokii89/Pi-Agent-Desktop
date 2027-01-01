import assert from "node:assert/strict";
import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";

const require = createRequire(import.meta.url);

/** 手动付费联调专用：只读一个明确选定的网关，不激活、不继承其他凭据或全局扩展。 */
export async function prepareLiveProfile(
  agent: string,
  name: string,
  entry?: string,
  requestedModel?: string,
) {
  assert(process.env.APPDATA && name && (!entry || (await stat(entry)).isFile()));
  const registry = path.join(process.env.APPDATA, "PiDesk/credentials.json");
  const source = path.join(os.homedir(), ".pi/agent/models.json");
  const {
    buildProviderAuthRecord,
  }: typeof import("../../src/main/session/piAuth") = require("../../dist/main/session/piAuth.js");
  type Saved = Parameters<typeof buildProviderAuthRecord>[1] & {
    name: string;
    origin: string;
    provider: string;
  };
  const read = async (file: string) => {
    try {
      return JSON.parse(await readFile(file, "utf8"));
    } catch {
      throw new Error("Could not read the local configuration");
    }
  };
  const credentials: Saved[] = (await read(registry)).credentials;
  const matches = credentials.filter(
    (item) => item.provider === "newapi" && item.origin === "pidesk" && item.name === name,
  );
  assert.equal(matches.length, 1, "Select exactly one saved New API credential");
  const [saved] = matches;
  const model = requestedModel ?? saved.preferredModel;
  assert(model && saved.secret && saved.baseUrl);
  assert(URL.canParse(saved.baseUrl));
  const url = new URL(saved.baseUrl);
  assert(url.protocol === "https:" && !url.username && !url.password && !url.search && !url.hash);
  const override = (await read(source)).providers?.newapi?.modelOverrides?.[model];
  // 不复制可能重定向请求的地址、请求头或可执行配置。
  const limits = override && {
    input: override.input,
    reasoning: override.reasoning,
    contextWindow: override.contextWindow,
    maxTokens: override.maxTokens,
    thinkingLevelMap: override.thinkingLevelMap,
  };
  await mkdir(agent, { recursive: true, mode: 0o700 });
  const save = (file: string, value: object) =>
    writeFile(path.join(agent, file), JSON.stringify(value), { flag: "wx", mode: 0o600 });
  await save("settings.json", {
    defaultProvider: "newapi",
    defaultModel: model,
    defaultProjectTrust: "never",
    extensions: entry ? [entry] : [],
    retry: { enabled: false },
    compaction: { keepRecentTokens: 12 },
  });
  await save("models.json", { providers: { newapi: { modelOverrides: { [model]: limits } } } });
  await save("auth.json", { newapi: buildProviderAuthRecord("newapi", saved) });
}
