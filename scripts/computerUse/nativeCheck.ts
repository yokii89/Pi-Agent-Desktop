import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { copyFile, mkdtemp, rm } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { performance } from "node:perf_hooks";
import type { ComputerHelperClient } from "../../src/main/computer/helperClient";
import type { ComputerAction } from "../../src/shared/computer/actions";

const require = createRequire(import.meta.url);
const root = path.resolve(process.cwd());
if (
  process.argv.length !== 2 &&
  !(process.argv.length === 4 && process.argv[2] === "--packaged" && process.argv[3])
)
  throw new Error("Expected [--packaged directory]");
const { startComputerHelper }: typeof import("../../src/main/computer/helperClient") = require(
  path.join(root, "dist/main/computer/helperClient.js"),
);
const { computerHelperPath }: typeof import("../../src/main/computer/helperPath") = require(
  path.join(root, "dist/main/computer/helperPath.js"),
);
const packaged = process.argv[2] === "--packaged" ? path.resolve(process.argv[3]) : undefined;
const executable = computerHelperPath({
  packaged: !!packaged,
  appPath: root,
  resourcesPath: packaged ? path.join(packaged, "resources") : "",
});
let fixturePath = path.join(
  root,
  "native/computer-windows/target/release/pidesk-computer-fixture.exe",
);
let inputExecutable = executable;
let staged: string | undefined;
if (packaged) {
  // Input probes require the sibling fixture. Never add development assets to the user's unpacked app.
  staged = await mkdtemp(path.join(os.tmpdir(), "PiDesk fixture "));
  inputExecutable = path.join(staged, "pidesk-computer.exe");
  const stagedFixture = path.join(staged, "pidesk-computer-fixture.exe");
  try {
    await copyFile(executable, inputExecutable);
    await copyFile(fixturePath, stagedFixture);
  } catch (error) {
    await rm(staged, { recursive: true, force: true });
    throw error;
  }
  fixturePath = stagedFixture;
}
let helper: ComputerHelperClient | undefined;
let phase = "startup";
const nativeEvents: string[] = [];
const fixture = spawn(fixturePath, [], { windowsHide: true, stdio: ["ignore", "pipe", "pipe"] });
fixture.stderr.resume();
let fixtureOutput = "";
const ready = new Promise<void>((resolve, reject) => {
  const timer = setTimeout(() => reject(new Error("Native fixture startup timed out")), 5000);
  fixture.once("error", (error) => {
    clearTimeout(timer);
    reject(error);
  });
  fixture.stdout.setEncoding("utf8");
  fixture.stdout.on("data", (b: string) => {
    fixtureOutput += b;
    if (fixtureOutput.includes("ready pid=")) {
      clearTimeout(timer);
      resolve();
    }
  });
});
try {
  await ready;
  const fixturePid = Number(/ready pid=([0-9]+)/.exec(fixtureOutput)?.[1]);
  assert.ok(fixturePid);
  const readonlyHelper = startComputerHelper(executable);
  try {
    const hello = await readonlyHelper.ready;
    assert.equal(hello.fixtureInput, false);
    assert.ok(hello.capabilities.includes("guideWindowSearch"));
    const search = await readonlyHelper.request("guideWindows", undefined);
    assert.equal(typeof search.complete, "boolean");
    assert.ok(search.windows.length <= 128);
    const candidate = search.windows.find((w) => w.target.pid === fixturePid);
    assert.ok(candidate, "the metadata-only search must include the exact disposable target");
    assert.equal(candidate.application?.executable, "pidesk-computer-fixture.exe");
    assert.ok(
      search.windows.every((w) => !["image", "elements", "base64"].some((key) => key in w)),
    );
    const windows = await readonlyHelper.request("windows", undefined);
    const target = windows.find((w) => w.target.pid === fixturePid)?.target;
    assert.ok(target, "fixture window must be available");
    await assert.rejects(
      readonlyHelper.request("fixtureInput", { target, text: "must not type" }),
      /fixture_disabled/,
    );
  } finally {
    readonlyHelper.dispose();
  }
  helper = startComputerHelper(inputExecutable, { fixtureInput: true });
  helper.subscribe((event) => nativeEvents.push(event.event));
  const hello = await helper.ready;
  assert.equal(hello.fixtureInput, true);
  const windows = await helper.request("windows", undefined);
  const target = windows.find((w) => w.target.pid === fixturePid)?.target;
  assert.ok(target);
  const before = await helper.request("observe", target);
  assert.ok(before.elements.some((e) => e.automationId === "1"));
  assert.ok(!JSON.stringify(before.elements).includes("fixture-secret"));
  assert.ok(!before.elements.some((e) => e.automationId === "2"));
  await assert.rejects(helper.request("observe", { ...target, created: "1" }), /stale_target/);
  phase = "paired fixture input";
  const input = await helper.request("fixtureInput", { target, text: "PiDesk 中文 English" });
  const after = await helper.request("observe", target);
  assert.ok(after.captureStartedAtMs >= input.finishedAtMs);
  assert.notEqual(before.observationId, after.observationId);
  assert.ok(
    fixtureOutput.includes("pressed name=PiDesk 中文 English"),
    "fixture must independently receive the text and button invoke",
  );
  const unchanged = await helper.request("observe", target);
  assert.notEqual(after.observationId, unchanged.observationId);
  let current = unchanged;
  let sequence = 0;
  const act = async (action: ComputerAction) => {
    phase = `action ${action.kind}`;
    assert.ok(helper);
    await helper.request("watch", { enabled: false });
    const params = {
      taskId: "native-p2-fixture",
      generation: "native-p2-generation",
      sequence: ++sequence,
      target,
      observationId: current.observationId,
      action,
    };
    const receipt = await helper.request("act", params);
    assert.equal(
      receipt.status,
      "executed",
      `P2 ${action.kind}: ${receipt.reason ?? receipt.status}`,
    );
    const replay = await helper.request("act", params);
    assert.deepEqual(replay, receipt, "duplicate native actions return the existing receipt");
    current = await helper.request("observe", target);
    assert.ok(current.captureStartedAtMs > receipt.finishedAtMs);
    return receipt;
  };
  const element = (id: string) => {
    const found = current.elements.find((e) => e.automationId === id);
    assert.ok(found);
    return found.id;
  };
  const replaced = await act({
    kind: "type",
    elementId: element("1"),
    mode: "replace",
    text: "前台中文 English",
  });
  assert.equal(replaced.method, "uia");
  assert.equal(replaced.verification, "passed");
  assert.equal(current.elements.find((e) => e.automationId === "1")?.value, "前台中文 English");
  // The classic Win32 EDIT does not implement Ctrl+A. Exercise its native selection chords.
  await act({ kind: "shortcut", elementId: element("1"), shortcut: "Home" });
  await act({ kind: "shortcut", elementId: element("1"), shortcut: "Shift+End" });
  await act({ kind: "type", elementId: element("1"), mode: "insert", text: "真实 Unicode 输入" });
  assert.equal(current.elements.find((e) => e.automationId === "1")?.value, "真实 Unicode 输入");
  await act({ kind: "click", elementId: element("3") });
  assert.equal(
    fixtureOutput.split("pressed name=真实 Unicode 输入").length - 1,
    1,
    "a duplicate button call must not click again",
  );
  await act({ kind: "doubleClick", x: 30, y: 170 });
  await act({ kind: "scroll", x: 30, y: 170, direction: "down", amount: 2 });
  // Inject external events from the separate, fixture-scoped executable. These
  // exercise the same native arbitration as hardware, without claiming a hardware test.
  for (const [probe, event] of [
    ["--pointer-probe", "takeover"],
    ["--escape-probe", "stopped"],
  ] as const) {
    phase = `${event} during blocked UIA worker`;
    if (event === "stopped") await helper.request("watch", { enabled: false });
    const eventCount = nativeEvents.length;
    const delayed = helper.request("fixtureDelay", { milliseconds: 1200 });
    // The global hotkey recognizer deliberately ignores injected Esc events.
    const interrupted = event === "takeover" ? assert.rejects(delayed, /cancelled/) : delayed;
    await new Promise((resolve) => setTimeout(resolve, 50));
    const result = spawnSync(fixturePath, [probe], {
      windowsHide: true,
      stdio: "ignore",
      timeout: 2000,
    });
    assert.equal(result.status, 0, "external input probe must be fixture-scoped");
    await interrupted;
    assert.equal(nativeEvents.slice(eventCount).includes(event), event === "takeover");
    await helper.request("windows", undefined);
  }
  phase = "independent stop";
  await helper.request("watch", { enabled: false });
  const waiting = helper.request("fixtureDelay", { milliseconds: 1200 });
  const cancelled = assert.rejects(waiting, /cancelled/);
  await new Promise((resolve) => setTimeout(resolve, 100));
  const start = performance.now();
  await helper.stop();
  const stopMs = Math.ceil(performance.now() - start);
  await cancelled;
  assert.ok(stopMs < 500, "stop must not queue behind the blocked worker");
  await helper.request("windows", undefined);
  // The fixture independently reads real OS key state. TerminateProcess must leave
  // its separate release-only guardian alive long enough to release the owned Shift.
  phase = "forced-exit hold";
  const keyStart = fixtureOutput.length;
  const holding = helper.request("fixtureHold", target);
  const endedHold = assert.rejects(holding, /closed/);
  const holdDeadline = Date.now() + 2500;
  while (!fixtureOutput.slice(keyStart).includes("shift=down")) {
    assert.ok(Date.now() < holdDeadline, "fixture must observe the injected Shift down");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  helper.dispose();
  await endedHold;
  while (!fixtureOutput.slice(keyStart).includes("shift=up")) {
    assert.ok(Date.now() < holdDeadline, "guardian must release Shift after forced helper exit");
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  helper = startComputerHelper(inputExecutable, { fixtureInput: true });
  await helper.ready;
  if (fixture.exitCode === null && fixture.pid)
    spawnSync(
      path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
      ["/PID", String(fixture.pid), "/T", "/F"],
      { windowsHide: true, stdio: "ignore" },
    );
  await new Promise<void>((resolve) =>
    fixture.exitCode !== null ? resolve() : fixture.once("exit", () => resolve()),
  );
  await assert.rejects(helper.request("observe", target), /stale_target/);
  console.log(
    "Computer P0/P2 (" +
      (packaged ? "win-unpacked" : "development") +
      "): capture, UIA secrecy, fixture Unicode input, fresh unchanged capture, stale target, stop " +
      stopMs +
      "ms, UIA replace/readback, Unicode insert, shortcut, click/double-click/scroll, action deduplication, external takeover, injected-Esc rejection, forced-exit guardian release, fixture DPI " +
      before.geometry.dpi +
      ": OK",
  );
} catch (error) {
  throw new Error(`Native fixture failed during ${phase}; events: ${nativeEvents.join(",")}`, {
    cause: error,
  });
} finally {
  helper?.dispose();
  if (fixture.exitCode === null && fixture.pid)
    spawnSync(
      path.join(process.env.SystemRoot ?? "C:/Windows", "System32/taskkill.exe"),
      ["/PID", String(fixture.pid), "/T", "/F"],
      { windowsHide: true, stdio: "ignore" },
    );
  if (staged) await rm(staged, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
}
