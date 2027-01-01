import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdir, mkdtemp, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type { ComputerAction } from "../../src/shared/computer/actions";

const require = createRequire(import.meta.url);
const root = process.cwd();
const { startComputerHelper }: typeof import("../../src/main/computer/helperClient") = require(
  path.join(root, "dist/main/computer/helperClient.js"),
);
const { ComputerTaskBroker }: typeof import("../../src/main/computer/taskBroker") = require(
  path.join(root, "dist/main/computer/taskBroker.js"),
);
const { locateComputerElement }: typeof import("../../src/shared/computer/controls") = require(
  path.join(root, "dist/shared/computer/controls.js"),
);
const args = process.argv.slice(2);
if (args.length && !(args.length === 2 && args[0] === "--packaged"))
  throw new Error("Expected [--packaged directory]");
const packaged = args.length ? path.resolve(args[1]) : undefined;
const executable = packaged
  ? path.join(packaged, "resources/computer/pidesk-computer.exe")
  : path.join(root, "native/computer-windows/target/release/pidesk-computer.exe");
const fixture = spawn(
  path.join(root, "native/computer-windows/target/release/pidesk-computer-fixture.exe"),
  ["--background"],
  { windowsHide: true, stdio: ["pipe", "pipe", "pipe"] },
);
fixture.stderr.resume();
interface Receipt {
  op: string;
  pid: number;
  foreground: string;
  cursor: number[];
  pressed: number;
  coverInput: number;
  value: string;
}
const states: Receipt[] = [];
let pendingText = "";
let startupError: Error | undefined;
fixture.on("error", (error) => {
  startupError = error;
});
fixture.stdout.setEncoding("utf8");
fixture.stdout.on("data", (chunk: string) => {
  pendingText += chunk;
  let newline = pendingText.indexOf("\n");
  while (newline >= 0) {
    const line = pendingText.slice(0, newline).trim();
    pendingText = pendingText.slice(newline + 1);
    if (line.startsWith("background=")) states.push(JSON.parse(line.slice(11)) as Receipt);
    newline = pendingText.indexOf("\n");
  }
});
async function waitFor<T>(read: () => T | undefined, label: string): Promise<T> {
  const until = Date.now() + 7000;
  for (;;) {
    if (startupError) throw startupError;
    const value = read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < until, `Timed out: ${label}`);
    await delay(10);
  }
}
async function nativeCommand(op: string): Promise<Receipt> {
  const start = states.length;
  fixture.stdin.write(`${op}\n`);
  return waitFor(() => states.slice(start).find((s) => s.op === op), op);
}
const command = nativeCommand;
const results: string[] = [];
let helper = startComputerHelper(executable);
let broker: InstanceType<typeof ComputerTaskBroker> | undefined;
try {
  const nativeReady = await waitFor(() => states.find((s) => s.op === "ready"), "fixture ready");
  assert.equal(nativeReady.foreground, "cover");
  assert.equal((await helper.ready).fixtureInput, false);
  const ready = nativeReady;
  assert.equal(ready.foreground, "cover", "the UIA target must actually be covered and unfocused");
  const windows = await helper.request("windows", undefined);
  const target = windows.find(
    (w) => w.target.pid === ready.pid && w.title === "PiDesk Background UIA Target",
  )?.target;
  assert.ok(target);
  let o = await helper.request("observeControls", target);
  const get = (id: string, observation = o) => {
    const element = observation.elements.find((e) => e.automationId === id);
    assert.ok(element, `Control ${id}`);
    return element;
  };
  assert.equal(o.source, "uia");
  assert.equal(o.image, undefined);
  assert.ok(!JSON.stringify(o).includes("fixture-secret"));
  assert.ok(!JSON.stringify(o).includes("outside-window-sentinel"));
  assert.ok(!o.elements.some((e) => e.automationId === "2"));
  assert.equal(get("1").patterns?.setValue, true);
  assert.equal(get("3").patterns?.invoke, true);
  assert.equal(get("4").patterns?.setValue, false);
  assert.equal(get("5").enabled, false);
  assert.equal(locateComputerElement(o.elements, { name: "Duplicate" }).status, "ambiguous");
  assert.equal(
    locateComputerElement(o.elements, { automationId: "3", name: "Apply" }).status,
    "matched",
  );
  results.push(
    "covered-window UIA-only observation, capabilities, password/scope exclusion, exact/ambiguous location",
  );
  let sequence = 0;
  async function act(
    action: ComputerAction,
    expected = "executed",
    observation = o,
    mode: "foreground" | "background" = "background",
  ) {
    await helper.request("watch", { enabled: false });
    assert.ok(target);
    const params = {
      taskId: "background-native",
      generation: "background-generation",
      sequence: ++sequence,
      target,
      mode,
      observationId: observation.observationId,
      action,
    };
    const receipt = await helper.request("act", params);
    if (receipt.status !== expected)
      console.error("Background fixture mismatch", { receipt, state: await command("snapshot") });
    assert.equal(receipt.status, expected, `${action.kind}: ${receipt.reason ?? receipt.status}`);
    if (expected === "executed" || expected === "uncertain") assert.equal(receipt.method, "uia");
    else assert.equal(receipt.method, "none");
    const replay = await helper.request("act", params);
    assert.deepEqual(replay, receipt);
    return receipt;
  }
  await act({ kind: "type", elementId: get("1").id, mode: "replace", text: "后台中文 English" });
  o = await helper.request("observeControls", target);
  assert.equal(get("1").value, "后台中文 English");
  assert.equal((await command("snapshot")).foreground, "cover");
  await act({ kind: "click", elementId: get("3").id });
  let state = await command("snapshot");
  assert.equal(state.pressed, 1);
  assert.equal(state.foreground, "cover");
  assert.equal(state.coverInput, 0);
  assert.deepEqual(state.cursor, ready.cursor);
  results.push(
    "background bilingual Value replacement and exactly one Invoke, unchanged foreground/cursor, zero cover input",
  );
  for (const action of [
    { kind: "click", x: 10, y: 10 },
    { kind: "doubleClick", elementId: "3" },
    { kind: "scroll", elementId: "3", direction: "down", amount: 1 },
    { kind: "shortcut", elementId: "1", shortcut: "Enter" },
    { kind: "type", elementId: "1", text: "forbidden", mode: "insert" },
  ] satisfies ComputerAction[]) {
    o = await helper.request("observeControls", target);
    const a = {
      ...action,
      ...(typeof action.elementId === "string" ? { elementId: get(action.elementId).id } : {}),
    };
    const receipt = await act(a, "rejected");
    assert.equal(receipt.reason, "unsupported_background_action");
  }
  for (const [id, kind] of [
    ["4", "type"],
    ["5", "click"],
    ["7", "click"],
  ] as const) {
    o = await helper.request("observeControls", target);
    await act(
      kind === "click"
        ? { kind, elementId: get(id).id }
        : { kind, elementId: get(id).id, mode: "replace", text: "forbidden" },
      "rejected",
    );
  }
  for (const op of ["disable", "readonly", "change", "move", "minimize"] as const) {
    o = await helper.request("observeControls", target);
    const id = get("1").id;
    await command(op);
    await act({ kind: "type", elementId: id, mode: "replace", text: "forbidden" }, "rejected");
    if (op === "minimize") await assert.rejects(helper.request("observeControls", target));
    await command("restore");
  }
  o = await helper.request("observeControls", target);
  await act({ kind: "click", elementId: get("3").id }, "rejected", o, "foreground");
  o = await helper.request("observeControls", target);
  const expired = o;
  await helper.stop();
  await act({ kind: "click", elementId: get("3", expired).id }, "rejected", expired);
  state = await command("snapshot");
  assert.equal(state.pressed, 1);
  assert.equal(state.foreground, "cover");
  assert.equal(state.coverInput, 0);
  assert.deepEqual(state.cursor, ready.cursor);
  results.push(
    "native refusal of coordinates/keys/insertion/unsupported/disabled/read-only/stale controls, moved/minimized targets, mode mismatch and stopped epoch",
  );
  o = await helper.request("observeControls", target);
  await command("activate-on-invoke");
  const uncertain = await act({ kind: "click", elementId: get("3").id }, "uncertain");
  assert.equal(uncertain.reason, "focus_changed");
  state = await command("snapshot");
  assert.equal(state.foreground, "target");
  assert.equal(state.pressed, 2, "a provider's delayed activation must never replay Invoke");
  assert.equal(state.coverInput, 0);
  assert.deepEqual(state.cursor, ready.cursor);
  await command("restore");
  results.push(
    "asynchronous provider activation yields uncertain and exactly one effect, never automatic replay or focus restoration",
  );
  helper.dispose();
  helper = startComputerHelper(executable);
  await helper.ready;
  const readToken = {};
  const beforeRead = await command("snapshot");
  const readBroker = new ComputerTaskBroker({
    backend: {
      windows: (signal) => helper.request("windows", undefined, signal),
      observe: async () => {
        throw new Error("Read-only background must not capture");
      },
      observeControls: (target, signal) => helper.request("observeControls", target, signal),
      act: async () => {
        throw new Error("Read-only background must not dispatch actions");
      },
      stop: () => helper.dispose(),
    },
    owner: async () => ({
      token: readToken,
      idle: true,
      vision: false,
      modelLabel: "Text-only read fixture",
      permission: "read",
    }),
    currentToken: () => readToken,
    visible: () => true,
    enabled: () => true,
    access: async () => "read",
    changed: () => {},
  });
  try {
    const selection = await readBroker.choices("read-session");
    assert.equal(selection.foregroundAvailable, false);
    const choice = selection.choices.find((c) => c.title === "PiDesk Background UIA Target");
    assert.ok(choice);
    await readBroker.begin("read-session", choice.id, "background", "read");
    readBroker.activity({
      sessionId: "read-session",
      token: readToken,
      kind: "input",
      origin: { source: "local", id: "read-input" },
    });
    readBroker.activity({
      sessionId: "read-session",
      token: readToken,
      kind: "accepted",
      inputId: "read-input",
      disposition: "started",
    });
    const observed = await readBroker.run("read-session", readToken, {
      action: "observe",
      inputId: "read-input",
    });
    assert.equal(observed.kind, "observation");
    assert.equal(observed.permission, "read");
    assert.equal(observed.observation.source, "uia");
    assert.equal(observed.observation.image, undefined);
    const location = await readBroker.run("read-session", readToken, {
      action: "locate",
      inputId: "read-input",
      locator: {
        observationId: observed.observation.observationId,
        selector: { automationId: "1" },
      },
    });
    assert.equal(location.kind, "location");
    assert.equal(location.status, "matched");
    const step = {
      observationId: observed.observation.observationId,
      description: "Suggest a background change",
      elementId: location.element.id,
    };
    const demo = await readBroker.run("read-session", readToken, {
      action: "demo",
      inputId: "read-input",
      step,
    });
    assert.equal(demo.kind, "demo");
    assert.equal(demo.injected, false);
    for (const action of [
      { kind: "type", elementId: location.element.id, mode: "replace", text: "forbidden" },
      { kind: "click", elementId: get("3", observed.observation).id },
    ] satisfies ComputerAction[])
      await assert.rejects(
        readBroker.run("read-session", readToken, {
          action: "act",
          inputId: "read-input",
          callId: action.kind,
          step: { observationId: step.observationId, description: step.description, action },
        }),
        /COMPUTER_PERMISSION/,
      );
    assert.equal(readBroker.snapshot("read-session")?.confirmation, undefined);
    const afterRead = await command("snapshot");
    for (const key of ["foreground", "cursor", "pressed", "coverInput", "value"] as const)
      assert.deepEqual(afterRead[key], beforeRead[key], `Read-only background preserves ${key}`);
    results.push(
      "read-only background on a text-only model: real UIA observe/locate/suggestions, Invoke and replacement denied before native dispatch, unchanged foreground/cursor/cover input/value",
    );
  } finally {
    readBroker.close();
  }
  helper = startComputerHelper(executable);
  await helper.ready;
  const token = {};
  const snapshots: import("../../src/shared/computer/tasks").ComputerTaskSnapshot[] = [];
  broker = new ComputerTaskBroker({
    backend: {
      windows: (signal) => helper.request("windows", undefined, signal),
      observe: async () => {
        throw new Error("Background must not capture");
      },
      observeControls: (target, signal) => helper.request("observeControls", target, signal),
      act: (request, signal) => helper.request("act", request, signal),
      watch: async (enabled) => {
        await helper.request("watch", { enabled });
      },
      stop: () => helper.dispose(),
    },
    owner: async () => ({
      permission: "write",
      token,
      idle: true,
      vision: true,
      modelLabel: "Bound fixture owner",
    }),
    currentToken: () => token,
    visible: () => true,
    enabled: () => true,
    access: async () => "write",
    changed: (snapshot) => {
      snapshots.push(snapshot);
    },
  });
  const choice = (await broker.choices("bound-session")).choices.find(
    (c) => c.title === "PiDesk Background UIA Target",
  );
  assert.ok(choice);
  await broker.begin("bound-session", choice.id, "background", "write");
  broker.activity({
    kind: "input",
    sessionId: "bound-session",
    token,
    origin: { source: "local", id: "bound-input" },
  });
  broker.activity({
    kind: "accepted",
    sessionId: "bound-session",
    token,
    inputId: "bound-input",
    disposition: "started",
  });
  const observed = await broker.run("bound-session", token, {
    action: "observe",
    inputId: "bound-input",
  });
  assert.equal(observed.kind, "observation");
  const located = await broker.run("bound-session", token, {
    action: "locate",
    inputId: "bound-input",
    locator: { observationId: observed.observation.observationId, selector: { automationId: "1" } },
  });
  assert.equal(located.kind, "location");
  assert.equal(located.status, "matched");
  const task = broker.run("bound-session", token, {
    action: "act",
    inputId: "bound-input",
    callId: "host-act",
    step: {
      observationId: located.observationId,
      description: "Replace the bound background field",
      action: {
        kind: "type",
        elementId: located.element.id,
        mode: "replace",
        text: "宿主后台 verified",
      },
    },
  });
  const pending = await waitFor(() => snapshots.at(-1)?.confirmation, "host confirmation");
  await broker.confirm("bound-session", pending.id, true);
  const applied = await task;
  assert.equal(applied.kind, "action");
  assert.equal(applied.receipt.status, "executed");
  assert.ok(applied.observation);
  const finish = await broker.run("bound-session", token, {
    action: "finish",
    inputId: "bound-input",
    evidence: {
      observationId: applied.observation.observationId,
      summary: "Verify background readback",
      checks: [
        {
          elementId: get("1", applied.observation).id,
          property: "value",
          equals: "宿主后台 verified",
        },
      ],
    },
  });
  assert.equal(finish.kind, "finish");
  assert.equal(finish.status, "verified");
  assert.equal(broker.holds("bound-session"), false);
  state = await command("snapshot");
  assert.equal(state.foreground, "cover");
  assert.equal(state.pressed, 2);
  assert.equal(state.coverInput, 0);
  assert.deepEqual(state.cursor, ready.cursor);
  results.push(
    "production task broker observe/locate/local approval/act/fresh evidence/independent finish and release using the native helper",
  );
  const parent = path.join(root, "artifacts/computer-background");
  await mkdir(parent, { recursive: true });
  const report = await mkdtemp(path.join(parent, packaged ? "win-unpacked-" : "development-"));
  await writeFile(
    path.join(report, "result.json"),
    JSON.stringify({ passed: results, nativeActions: sequence, state }, null, 2),
  );
  console.log(`Background UIA: ${results.length} groups passed. Report: ${report}`);
} finally {
  broker?.close();
  helper.dispose();
  if (fixture.exitCode === null) {
    fixture.stdin.write("exit\n");
    await delay(100);
    if (fixture.exitCode === null) fixture.kill();
  }
}
