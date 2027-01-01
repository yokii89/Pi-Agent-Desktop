import assert from "node:assert/strict";
import { createRequire } from "node:module";
import path from "node:path";
import type { ComputerActionStep } from "../../src/shared/computer/actions";
import type { ComputerObservation } from "../../src/shared/computer/protocol";

// Explicit ordinary-application acceptance. Select a disposable standard Calculator
// window by its PID and HWND; never discover and manipulate an unrelated app.
const [flag, pidText, hwnd] = process.argv.slice(2);
assert.ok(
  flag === "--calculator-window" &&
    /^[1-9][0-9]*$/.test(pidText ?? "") &&
    /^-?[1-9][0-9]*$/.test(hwnd ?? ""),
  "Expected --calculator-window <window PID> <HWND> for a disposable standard Calculator",
);
const require = createRequire(import.meta.url);
const root = process.cwd();
const { startComputerHelper }: typeof import("../../src/main/computer/helperClient") = require(
  path.join(root, "dist/main/computer/helperClient.js"),
);
const { ComputerTaskBroker }: typeof import("../../src/main/computer/taskBroker") = require(
  path.join(root, "dist/main/computer/taskBroker.js"),
);
const helper = startComputerHelper(
  path.join(root, "native/computer-windows/target/release/pidesk-computer.exe"),
);
const token = {};
const allowed = ["clearButton", "num2Button", "plusButton", "num3Button", "equalButton"];
let actionIndex = 0;
let observation: ComputerObservation | undefined;
const broker = new ComputerTaskBroker({
  backend: {
    windows: async (signal) =>
      (await helper.request("windows", undefined, signal)).filter(
        (w) => w.target.pid === Number(pidText) && w.target.hwnd === hwnd,
      ),
    observe: async (target, signal) => {
      observation = await helper.request("observe", target, signal);
      assert.ok(observation.elements.some((e) => e.automationId === "CalculatorResults"));
      return observation;
    },
    act: (request, signal) => helper.request("act", request, signal),
    watch: async (enabled) => {
      await helper.request("watch", { enabled });
    },
    stop: () => {
      void helper.stop().catch(() => {});
    },
  },
  owner: async () => ({
    permission: "write",
    token,
    idle: true,
    vision: true,
    modelLabel: "Deterministic Calculator acceptance",
  }),
  currentToken: () => token,
  enabled: () => true,
  visible: () => true,
  access: async () => "write",
  changed: (snapshot) => {
    const confirmation = snapshot.confirmation;
    if (!confirmation) return;
    const action = confirmation.step.action;
    assert.equal(action.kind, "click");
    assert.ok("elementId" in action);
    const element = observation?.elements.find((e) => e.id === action.elementId);
    assert.equal(element?.automationId, allowed[actionIndex]);
    queueMicrotask(() => broker.confirm("calculator-acceptance", confirmation.id, true));
  },
});
helper.subscribe((event) => {
  if (event.event === "takeover" || event.event === "stopped") broker.invalidate("user_takeover");
});
try {
  await helper.ready;
  const {
    choices: [choice],
  } = await broker.choices("calculator-acceptance");
  assert.ok(choice, "the explicitly selected Calculator must be visible and not elevated");
  await broker.begin("calculator-acceptance", choice.id, "foreground", "write");
  broker.activity({
    sessionId: "calculator-acceptance",
    token,
    kind: "input",
    origin: { source: "local", id: "arithmetic" },
  });
  broker.activity({
    sessionId: "calculator-acceptance",
    token,
    kind: "accepted",
    inputId: "arithmetic",
    disposition: "started",
  });
  const run = (request: Parameters<typeof broker.run>[2]) =>
    broker.run("calculator-acceptance", token, request);
  const initial = await run({ action: "observe", inputId: "arithmetic" });
  assert.equal(initial.kind, "observation");
  for (const automationId of allowed) {
    assert.ok(observation);
    const element = observation.elements.find((e) => e.automationId === automationId);
    assert.ok(element, "standard Calculator controls must be available");
    const step: ComputerActionStep = {
      observationId: observation.observationId,
      description: `Calculator acceptance: ${automationId}`,
      action: { kind: "click", elementId: element.id },
    };
    const result = await run({
      action: "act",
      inputId: "arithmetic",
      callId: `calculator-${actionIndex}`,
      step,
    });
    assert.equal(result.kind, "action");
    if (result.kind !== "action") throw new Error("Missing Calculator receipt");
    assert.equal(result.receipt.status, "executed");
    assert.equal(result.receipt.method, "uia");
    assert.ok(result.observation && !result.requiresObservation);
    actionIndex++;
  }
  assert.ok(observation);
  const result = observation.elements.find((e) => e.automationId === "CalculatorResults");
  assert.ok(result && /(?:^|\s)5$/.test(result.name), "2 + 3 must visibly equal 5");
  const finished = await run({
    action: "finish",
    inputId: "arithmetic",
    evidence: {
      observationId: observation.observationId,
      summary: "Calculator shows 2 + 3 = 5",
      checks: [{ elementId: result.id, property: "name", equals: result.name }],
    },
  });
  assert.equal(finished.kind, "finish");
  assert.ok(finished.kind === "finish" && finished.status === "verified");
  console.log(
    `Computer P2 Calculator: exact-window grant, five UIA actions, fresh readback, 2 + 3 = 5, independent finish verification, DPI ${observation.geometry.dpi}: OK`,
  );
} finally {
  broker.close();
  helper.dispose();
}
