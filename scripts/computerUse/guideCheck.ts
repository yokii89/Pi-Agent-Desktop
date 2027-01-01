import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, writeFile } from "node:fs/promises";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import type {
  ComputerGuideInvalidation,
  ComputerNativeGuide,
} from "../../src/shared/computer/guide";
import type { ComputerObservation, ComputerTarget } from "../../src/shared/computer/protocol";
import type { ComputerTaskSnapshot } from "../../src/shared/computer/tasks";
import {
  fixtureExecutable,
  helperExecutable,
  NativeFixture,
  startComputerHelper,
  waitFor,
} from "./backgroundHarness.ts";

const require = createRequire(import.meta.url);
const { ComputerTaskBroker }: typeof import("../../src/main/computer/taskBroker") = require(
  path.resolve("dist/main/computer/taskBroker.js"),
);
const { resolveComputerGuide }: typeof import("../../src/shared/computer/guide") = require(
  path.resolve("dist/shared/computer/guide.js"),
);
const args = process.argv.slice(2);
if (args.length && (args.length !== 2 || args[0] !== "--packaged"))
  throw new Error("Expected [--packaged directory]");
const packaged = args[1];
const executable = helperExecutable(packaged);
const parent = path.resolve("artifacts/computer-guide");
await mkdir(parent, { recursive: true });
const directory = await mkdtemp(path.join(parent, packaged ? "win-unpacked-" : "development-"));
const cases: { name: string; status: "passed" | "failed"; details: unknown }[] = [];
const metadata = {
  startedAt: new Date().toISOString(),
  windows: os.release(),
  arch: process.arch,
  executable,
  helperSha256: createHash("sha256")
    .update(await readFile(executable))
    .digest("hex"),
};
console.log(`Guide report: ${directory}`);

interface State {
  op: string;
  pid: number;
  foreground: string;
  focus: number;
  pressed: number;
  value: string;
  cursor: number[];
  guide: {
    visible: number;
    windows: number;
    style?: number;
    printed?: boolean;
    accentPixels?: number;
    textPixels?: number;
    clickThrough?: boolean;
    aboveForeground?: boolean;
    bounds?: number[];
  };
}
type Helper = ReturnType<typeof startComputerHelper>;
async function scenario(
  name: string,
  run: (
    f: NativeFixture<State>,
    helper: Helper,
    target: ComputerTarget,
    events: ComputerGuideInvalidation[],
  ) => Promise<unknown>,
) {
  const f = new NativeFixture<State>(["--background"], "background=", {
    ...process.env,
    PIDESK_GUIDE_ARTIFACT: path.join(directory, `layer-${cases.length}.bmp`),
  });
  const helper = startComputerHelper(executable, { fixtureInput: true });
  const events: ComputerGuideInvalidation[] = [];
  helper.subscribe((event) => {
    if (event.event === "guideInvalidated") events.push(event);
  });
  try {
    const ready = await f.state("ready");
    const hello = await helper.ready;
    assert.ok(hello.capabilities.includes("guideOverlay"));
    const target = (await helper.request("windows", undefined)).find(
      (w) => w.target.pid === ready.pid && w.title === "PiDesk Background UIA Target",
    )?.target;
    assert.ok(target, "Exact disposable target not available");
    await f.command("uncover");
    const details = await run(f, helper, target, events);
    cases.push({ name, status: "passed", details });
    console.log(`PASS ${name}`);
  } catch (error) {
    await writeFile(
      path.join(directory, `states-${cases.length}.json`),
      JSON.stringify(f.states, null, 2),
    );
    cases.push({
      name,
      status: "failed",
      details: error instanceof Error ? error.message : "Guide verification failed",
    });
    process.exitCode = 1;
    console.error(
      "FAIL " +
        name +
        ": " +
        (error instanceof Error ? error.message : "Guide verification failed"),
    );
  } finally {
    helper.dispose();
    await f.close();
    await writeFile(
      path.join(directory, "result.json"),
      JSON.stringify({ ...metadata, cases }, null, 2),
    );
  }
}
function probe(target: ComputerTarget, kind: "snapshot" | "click-probe" | "key-probe") {
  // Inspection/input probes run at the invoking shell's integrity, like the helper. The
  // disposable application itself stays medium integrity for production target validation.
  const result = spawnSync(
    fixtureExecutable,
    [`--guide-${kind}`, target.hwnd, String(target.pid)],
    {
      windowsHide: true,
      encoding: "utf8",
      timeout: 5000,
      env: { ...process.env, PIDESK_GUIDE_ARTIFACT: path.join(directory, "overlay.bmp") },
    },
  );
  assert.equal(result.status, 0, `The exact disposable target probe failed: ${result.stderr}`);
  const line = result.stdout.split("\n").find((l) => l.startsWith("guide-probe="));
  assert.ok(line, "Missing native Guide probe receipt");
  return JSON.parse(line.slice("guide-probe=".length)) as State["guide"] & { sent?: number };
}
function requestFor(
  o: ComputerObservation,
  expiresAtMs = Date.now() + 60_000,
): ComputerNativeGuide {
  const button = o.elements.find((e) => e.automationId === "3" && e.name === "Apply");
  assert.ok(button);
  return {
    guideId: randomUUID(),
    taskId: randomUUID(),
    generation: randomUUID(),
    observationId: o.observationId,
    target: o.target,
    expiresAtMs,
    marks: resolveComputerGuide(o, [
      { kind: "box", elementId: button.id, label: "点击 Apply，自己操作" },
      {
        kind: "arrow",
        x: Math.floor(o.geometry.width * 0.8),
        y: Math.floor(o.geometry.height * 0.7),
        toX: Math.floor(o.geometry.width * 0.4),
        toY: Math.floor(o.geometry.height * 0.3),
        label: "Next step 下一步",
      },
    ]),
  };
}
async function show(helper: Helper, target: ComputerTarget, expiresAtMs?: number) {
  const o = await helper.request("observe", target);
  const request = requestFor(o, expiresAtMs);
  assert.deepEqual(await helper.request("guide", request), {
    guideId: request.guideId,
    observationId: o.observationId,
  });
  return request;
}
async function hidden(f: NativeFixture<State>) {
  const until = Date.now() + 3000;
  for (;;) {
    const s = await f.command("snapshot");
    if (s.guide.visible === 0) return s;
    assert.ok(Date.now() < until, "Old layer remained visible");
  }
}

await scenario(
  "real GDI drawing, focus, numbering and click-through",
  async (f, helper, target, events) => {
    const before = await f.command("snapshot");
    const original = await helper.request("observe", target);
    const request = requestFor(original);
    await helper.request("guide", request);
    const drawn = await f.command("snapshot");
    drawn.guide = probe(target, "snapshot");
    await writeFile(path.join(directory, "drawn.json"), JSON.stringify({ before, drawn }, null, 2));
    assert.equal(drawn.guide.visible, 1);
    const styles = 0x80000 | 0x20 | 0x8000000 | 0x80;
    assert.equal((drawn.guide.style ?? 0) & styles, styles);
    assert.equal(drawn.guide.printed, true, "Layer paint probe did not return");
    assert.ok((drawn.guide.accentPixels ?? 0) > 50, "No rectangle/arrow pixels");
    assert.ok((drawn.guide.textPixels ?? 0) > 10, "No number/label pixels");
    const second = startComputerHelper(executable);
    try {
      const independent = await second.request("observe", target);
      // Reading through another transport cannot clear the first helper's layer.
      assert.equal(independent.source, undefined);
      assert.equal(
        independent.image?.base64,
        original.image?.base64,
        "Window history must not capture the annotation layer",
      );
      assert.equal((await f.command("snapshot")).guide.visible, 1);
    } finally {
      second.dispose();
    }
    assert.equal(drawn.guide.clickThrough, true, "WindowFromPoint did not hit the fixture button");
    assert.deepEqual(
      [drawn.foreground, drawn.focus, drawn.cursor, drawn.value, drawn.pressed],
      [before.foreground, before.focus, before.cursor, before.value, before.pressed],
    );
    const since = f.states.length;
    assert.equal(probe(target, "click-probe").sent, 2);
    const clicked = await f.state("pressed", since);
    assert.equal(clicked.pressed, before.pressed + 1);
    const event = await waitFor(
      () => events.find((e) => e.guideId === request.guideId),
      "input invalidation",
    );
    assert.equal(event.reason, "input");
    const after = await hidden(f);
    return {
      drawn: drawn.guide,
      unchangedFocus: drawn.focus,
      pressed: clicked.pressed,
      reason: event.reason,
      remaining: after.guide.visible,
    };
  },
);
await scenario(
  "asynchronous content change clears old annotations",
  async (f, helper, target, events) => {
    const request = await show(helper, target);
    await f.command("change");
    const event = await waitFor(
      () => events.find((e) => e.guideId === request.guideId),
      "content invalidation",
    );
    assert.equal(event.reason, "content");
    await hidden(f);
    return event;
  },
);
await scenario(
  "annotations remain below an unrelated foreground window",
  async (f, helper, target) => {
    const before = await f.command("restore");
    assert.equal(before.foreground, "cover");
    await show(helper, target);
    const layer = probe(target, "snapshot");
    assert.equal(layer.visible, 1);
    assert.equal(layer.aboveForeground, false, "Guide painted above a different foreground window");
    const after = await f.command("snapshot");
    assert.deepEqual(
      [after.foreground, after.focus, after.cursor, after.pressed],
      [before.foreground, before.focus, before.cursor, before.pressed],
    );
    return { aboveForeground: layer.aboveForeground, foreground: after.foreground };
  },
);
await scenario(
  "changed pixels before display reject the stale observation",
  async (f, helper, target) => {
    const old = await helper.request("observe", target);
    await f.command("change");
    await assert.rejects(helper.request("guide", requestFor(old)), /stale_guide/);
    assert.equal((await f.command("snapshot")).guide.visible, 0);
    return { staleRejected: true };
  },
);
await scenario(
  "minimizing the selected target removes its layer",
  async (f, helper, target, events) => {
    const request = await show(helper, target);
    await f.command("minimize");
    const event = await waitFor(
      () => events.find((e) => e.guideId === request.guideId),
      "target invalidation",
    );
    assert.equal(event.reason, "target");
    await hidden(f);
    return event;
  },
);
await scenario(
  "window move invalidates geometry and the old observation",
  async (f, helper, target, events) => {
    const request = await show(helper, target);
    await f.command("move");
    const event = await waitFor(
      () => events.find((e) => e.guideId === request.guideId),
      "geometry invalidation",
    );
    assert.equal(event.reason, "geometry");
    await hidden(f);
    await assert.rejects(
      helper.request("guide", { ...request, guideId: randomUUID() }),
      /stale_guide/,
    );
    return event;
  },
);
await scenario(
  "native expiry and a late clear cannot erase a newer layer",
  async (f, helper, target, events) => {
    const old = await show(helper, target, Date.now() + 1500);
    const expired = await waitFor(
      () => events.find((e) => e.guideId === old.guideId),
      "native expiry",
    );
    assert.equal(expired.reason, "expired");
    await hidden(f);
    const current = await show(helper, target);
    await helper.request("clearGuide", { guideId: old.guideId });
    assert.equal((await f.command("snapshot")).guide.visible, 1);
    await helper.request("clearGuide", { guideId: current.guideId });
    await hidden(f);
    return { expired, lateClearPreservedNew: true };
  },
);
await scenario(
  "stop clears a guide while the native worker is blocked",
  async (f, helper, target) => {
    await show(helper, target);
    const blocked = helper.request("fixtureDelay", { milliseconds: 2000 });
    const cancelled = assert.rejects(blocked, /cancelled/);
    await delay(80);
    const start = Date.now();
    await helper.stop();
    const milliseconds = Date.now() - start;
    assert.ok(milliseconds < 1000, "Stop waited for native work");
    await cancelled;
    const after = await hidden(f);
    return { stopMs: milliseconds, remaining: after.guide.visible };
  },
);
await scenario("helper exit removes the actual layer", async (f, helper, target) => {
  await show(helper, target);
  assert.equal((await f.command("snapshot")).guide.visible, 1);
  helper.dispose();
  await waitFor(() => (f.states.length > 0 ? true : undefined), "fixture alive");
  const after = await hidden(f);
  assert.equal(after.guide.windows, 0);
  return { remaining: after.guide.windows };
});
await scenario(
  "read-only broker follows two user steps with independent evidence and no actions",
  async (f, helper, target) => {
    const token = {};
    const snapshots: ComputerTaskSnapshot[] = [];
    let observations = 0;
    let actions = 0;
    const broker = new ComputerTaskBroker({
      backend: {
        windows: async (signal) =>
          (await helper.request("windows", undefined, signal)).filter(
            (w) => w.target.hwnd === target.hwnd,
          ),
        observe: async (selected, signal) => {
          observations++;
          return helper.request("observe", selected, signal);
        },
        guide: async (request, signal) => helper.request("guide", request, signal),
        clearGuide: async (guideId) => {
          await helper.request("clearGuide", { guideId });
        },
        act: async () => {
          actions++;
          throw new Error("Guide cannot execute");
        },
        stop: () => helper.dispose(),
      },
      owner: async () => ({
        token,
        idle: true,
        vision: true,
        modelLabel: "Guide test",
        permission: "read",
      }),
      currentToken: () => token,
      visible: () => true,
      enabled: () => true,
      changed: (s) => snapshots.push(s),
      access: async () => "read",
    });
    const unsubscribe = helper.subscribe((event) => {
      if (event.event === "guideInvalidated") broker.guideInvalidated(event);
    });
    try {
      const { choices } = await broker.choices("guide");
      await broker.begin("guide", choices[0].id, "foreground", "read");
      broker.activity({
        sessionId: "guide",
        token,
        kind: "input",
        origin: { id: "local", source: "local" },
      });
      broker.activity({
        sessionId: "guide",
        token,
        kind: "accepted",
        inputId: "local",
        disposition: "started",
      });
      const first = await broker.run("guide", token, { action: "observe", inputId: "local" });
      assert.equal(first.kind, "observation");
      let observation = first.observation;
      for (const command of ["guide-click", "guide-key"]) {
        const button = observation.elements.find(
          (e) => e.automationId === "3" && e.name === "Apply",
        );
        assert.ok(button);
        const prior = snapshots.length;
        const next = broker.run("guide", token, {
          action: "demo",
          inputId: "local",
          step: {
            observationId: observation.observationId,
            description: "请自己点击 Apply",
            annotations: [{ kind: "box", elementId: button.id, label: "点击 Apply" }],
          },
        });
        void next.catch(() => {});
        await waitFor(
          () => snapshots.slice(prior).find((s) => s.guide?.state === "waiting"),
          "broker Guide waiting",
        );
        const since = f.states.length;
        assert.equal(
          probe(target, command === "guide-click" ? "click-probe" : "key-probe").sent,
          2,
        );
        await f.state("pressed", since);
        const result = await next;
        assert.equal(result.kind, "demo");
        assert.equal(result.injected, false);
        assert.equal(result.guide?.reason, "input");
        assert.ok(result.observation);
        assert.notEqual(result.observation.observationId, observation.observationId);
        observation = result.observation;
      }
      const after = await f.command("snapshot");
      assert.equal(after.pressed, 2);
      assert.equal(actions, 0);
      assert.equal(observations, 3);
      return {
        pressed: after.pressed,
        observations,
        actions,
        steps: broker.snapshot("guide")?.steps.length,
      };
    } finally {
      unsubscribe();
      broker.close();
    }
  },
);
await writeFile(
  path.join(directory, "report.md"),
  "# Guide Windows acceptance\n\n" +
    cases.map((c) => `- ${c.status}: ${c.name}`).join("\n") +
    "\n\nOnly disposable Windows fixtures were exercised. Physical devices and the full desktop/display matrix remain separate acceptance gates.\n",
);
if (process.exitCode) throw new Error("Guide Windows verification failed; see result.json");
