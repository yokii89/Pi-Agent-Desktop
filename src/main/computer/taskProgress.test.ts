import { expect, it } from "vitest";
import { COMPUTER_TASK_LIMITS } from "../../shared/computer/tasks";
import { ComputerTaskProgressTracker } from "./taskProgress";

const stage = (windowId: string) => ({
  windowId,
  title: windowId,
  summary: "Checked outcome",
  conditions: [],
  evidence: [],
});
it("tracks actual writes and independent checks without treating actions as completion", () => {
  const tracker = new ComputerTaskProgressTracker();
  tracker.doing("acting", "Fill the field");
  tracker.action("a", "App A", "Fill the field");
  expect(tracker.snapshot()).toMatchObject({
    activity: "acting",
    verifiedStages: 0,
    totalStages: 1,
  });
  tracker.checked([stage("a")]);
  tracker.action("b", "App B", "Fill another field");
  expect(tracker.snapshot().stages.map((item) => item.status)).toEqual(["verified", "pending"]);
  tracker.action("a", "App A", "Change the checked value");
  expect(tracker.snapshot().verifiedStages).toBe(0);
});
it("invalidates displayed checks on pause and restores only explicitly rechecked stages", () => {
  const tracker = new ComputerTaskProgressTracker();
  tracker.checked([stage("a"), stage("b")]);
  tracker.invalidate();
  tracker.checked([stage("b")]);
  expect(tracker.snapshot().stages).toMatchObject([
    { windowId: "a", status: "pending" },
    { windowId: "b", status: "verified" },
  ]);
  tracker.result({ method: "model", reason: "evidence_changed" });
  expect(tracker.snapshot().verifiedStages).toBe(0);
  expect(tracker.snapshot().stages.every((item) => item.status === "unverified")).toBe(true);
});
it("bounds serialized outcomes, retains totals and isolates returned display facts", () => {
  const tracker = new ComputerTaskProgressTracker();
  const total = COMPUTER_TASK_LIMITS.recentStages + 10;
  for (let i = 0; i < total; i++) tracker.checked([stage(String(i))]);
  tracker.action("0", "App zero", "x".repeat(1000));
  const snapshot = tracker.snapshot();
  expect(snapshot).toMatchObject({ totalStages: total, verifiedStages: total - 1 });
  expect(snapshot.stages).toHaveLength(COMPUTER_TASK_LIMITS.recentStages);
  expect(snapshot.stages.at(-1)?.windowId).toBe("0");
  expect(snapshot.stages.at(-1)?.summary).toHaveLength(COMPUTER_TASK_LIMITS.description);
  snapshot.stages[0].status = "pending";
  expect(tracker.snapshot().verifiedStages).toBe(total - 1);
});
