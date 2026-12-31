import assert from "node:assert/strict";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { dialog } from "electron";

const agentDir = process.env.PI_CODING_AGENT_DIR as string;
const main = (name: string) =>
  path.join(process.env.PIDESK_SMOKE_ROOT as string, "dist/main", name);

/** 只替换系统文件对话框，仍经真实路径校验和冷热会话分流。 */
export async function checkColdExport(file: string): Promise<void> {
  const { exportSessionHtml }: typeof import("../../src/main/session/exportSession") = require(
    main("session/exportSession"),
  );
  const target = path.resolve("冷会话.html");
  const original = fs.readFileSync(file);
  const save = dialog.showSaveDialog;
  try {
    dialog.showSaveDialog = async () => ({ canceled: false, filePath: target });
    assert.deepEqual(await exportSessionHtml({ file }), { path: target });
    assert.match(fs.readFileSync(target, "utf8"), /<!doctype html/i);
    assert.deepEqual(fs.readFileSync(file), original);
    // 老版本文件打开时会触发 SDK 原地迁移；只导出不得改写权威历史。
    const legacy = path.join(path.dirname(file), "legacy.jsonl");
    const [header, ...body] = original.toString("utf8").split("\n");
    const jsonl = [JSON.stringify({ ...JSON.parse(header), version: 2 }), ...body].join("\n");
    fs.writeFileSync(legacy, jsonl);
    fs.rmSync(target);
    await exportSessionHtml({ file: legacy });
    assert.match(fs.readFileSync(target, "utf8"), /<!doctype html/i);
    assert.equal(fs.readFileSync(legacy, "utf8"), jsonl);
    fs.rmSync(legacy);
  } finally {
    dialog.showSaveDialog = save;
  }
}

async function checkProbe(cwd: string): Promise<void> {
  const { probeMcpServers }: typeof import("../../src/main/mcp/mcpProbe") = require(
    main("mcp/mcpProbe"),
  );
  let connections = 0;
  const server = http.createServer(async (req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    let body = "";
    for await (const chunk of req) body += chunk;
    const { method, id, params } = JSON.parse(body);
    if (id === undefined) {
      res.writeHead(202).end();
      return;
    }
    if (method === "initialize") connections++;
    const result =
      method === "initialize"
        ? {
            protocolVersion: params.protocolVersion,
            capabilities: { tools: {} },
            serverInfo: { name: "fixture", version: "1" },
          }
        : { tools: [{ name: "ping", inputSchema: { type: "object", properties: {} } }] };
    res.writeHead(200, { "Content-Type": "application/json" });
    res.end(JSON.stringify({ jsonrpc: "2.0", id, result }));
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const global = path.join(agentDir, "mcp.json");
  const project = path.join(cwd, ".pi/mcp.json");
  try {
    const address = server.address();
    assert(address && typeof address !== "string");
    const url = `http://127.0.0.1:${address.port}/mcp?token=fixture-secret`;
    fs.writeFileSync(
      global,
      JSON.stringify({
        mcpServers: {
          fixture: { url, toolExposure: { ping: "direct" } },
          paused: { url, enabled: false },
          invalid: {},
        },
      }),
    );
    fs.writeFileSync(project, JSON.stringify({ mcpServers: { untrusted: { url } } }));
    const pending = probeMcpServers(cwd);
    assert.equal(probeMcpServers(cwd), pending);
    const result = await pending;
    assert.equal(result.servers.length, 2);
    assert.equal(result.servers[0]?.state, "connected", JSON.stringify(result));
    assert.deepEqual(result.servers[0]?.tools, ["ping"]);
    assert.equal(result.servers[0]?.toolExposure?.ping, "direct");
    assert.equal(result.servers[1]?.state, "disabled");
    assert.equal(result.errors.length, 1);
    assert(result.note);
    assert.doesNotMatch(JSON.stringify(result), /fixture-secret/);
    assert.equal(connections, 1);
  } finally {
    server.close();
    server.closeAllConnections();
    fs.rmSync(global, { force: true });
    fs.rmSync(project, { force: true });
  }
}

async function checkPackages(cwd: string): Promise<void> {
  const packages: typeof import("../../src/main/extension/packageOperations") = require(
    main("extension/packageOperations"),
  );
  const store: typeof import("../../src/main/extension/packageStore") = require(
    main("extension/packageStore"),
  );
  const worker: typeof import("../../src/main/extension/extensionWorkerManager") = require(
    main("extension/extensionWorkerManager"),
  );
  const source = path.resolve("本地包");
  const started = path.join(source, "started");
  const stopped = path.join(source, "stopped");
  fs.mkdirSync(source);
  fs.writeFileSync(
    path.join(source, "package.json"),
    JSON.stringify({
      name: "fixture-worker",
      pi: { extensions: ["index.ts"] },
      pidesk: { worker: { safe: true } },
    }),
  );
  fs.writeFileSync(
    path.join(source, "index.ts"),
    `
    import fs from "node:fs";
    export default function(pi) {
      pi.on("session_start", () => fs.writeFileSync(${JSON.stringify(started)}, JSON.stringify({
        role: process.env.PIDESK_VIEW_ROLE, tools: pi.getActiveTools(), pid: process.pid,
      })));
      pi.on("session_shutdown", () => fs.writeFileSync(${JSON.stringify(stopped)}, "closed"));
    }
  `,
  );
  await assert.rejects(packages.installPackage({ source, cwd, local: true }), /not trusted/i);
  assert(!fs.existsSync(path.join(cwd, ".pi/settings.json")));
  const installing = packages.installPackage({ source });
  await assert.rejects(packages.installPackage({ source }));
  await installing;
  const [entry] = store.listPackageEntries(null).user;
  assert.equal(entry.installPath, source);
  assert.equal(entry.installed, true);
  assert(!fs.existsSync(started));
  try {
    const { status } = await worker.acquireWorkerLease();
    assert(status.ready, JSON.stringify(status));
    assert.equal(status.workerSafeExtensionCount, 1);
    const readiness = JSON.parse(fs.readFileSync(started, "utf8"));
    assert.equal(readiness.role, "worker");
    assert.notEqual(readiness.pid, process.pid);
    assert.deepEqual(readiness.tools, []);
  } finally {
    worker.disposeExtensionWorker();
  }
  for (let i = 0; i < 100 && !fs.existsSync(stopped); i++) await delay(50);
  assert(fs.existsSync(stopped), "Worker did not run session_shutdown");
  await packages.removePackage({ source: entry.source });
  assert.deepEqual(store.listPackageEntries(null).user, []);
  assert(fs.existsSync(path.join(source, "index.ts")));
  const trusted = path.resolve("项目 B");
  fs.mkdirSync(trusted);
  fs.writeFileSync(path.join(agentDir, "trust.json"), JSON.stringify({ [trusted]: true }));
  await packages.installPackage({ source, cwd: trusted, local: true });
  const snapshot = store.listPackageEntries(trusted);
  assert.deepEqual(snapshot.user, []);
  assert.equal(snapshot.project[0]?.installPath, source);
  await packages.removePackage({ source: snapshot.project[0].source, cwd: trusted, local: true });
  assert.deepEqual(store.listPackageEntries(trusted).project, []);
}

/** 非会话操作不应偷偷运行全局扩展，Worker 也只能加载显式批准的入口。 */
export async function checkStandaloneTasks(cwd: string): Promise<void> {
  const marker = path.join(agentDir, "unexpected");
  const sentinel = path.join(agentDir, "extensions/sentinel.ts");
  fs.writeFileSync(
    sentinel,
    `import fs from 'node:fs'; fs.writeFileSync(${JSON.stringify(marker)}, 'executed'); export default function() {}`,
  );
  await checkProbe(cwd);
  await checkPackages(cwd);
  assert(!fs.existsSync(marker));
  fs.rmSync(sentinel);
}
