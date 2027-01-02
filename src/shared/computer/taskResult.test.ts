import { expect, it } from "vitest";
import { parseComputerFinishPresentation } from "./taskResult";

const progress = {
  activity: "thinking",
  totalStages: 1,
  verifiedStages: 1,
  stages: [{ windowId: "a", title: "App A", summary: "Value checked", status: "verified" }],
};
it("reads old completion results and leaves unknown or malformed tools to the generic renderer", () => {
  expect(parseComputerFinishPresentation('{"kind":"finish","status":"verified"}')).toMatchObject({
    status: "verified",
  });
  for (const raw of [
    null,
    "not JSON",
    "[]",
    '{"kind":"action","status":"verified"}',
    '{"kind":"finish","status":"done"}',
  ])
    expect(parseComputerFinishPresentation(raw)).toBeNull();
});
it("extracts only bounded outcome facts without retaining screenshots or arbitrary payloads", () => {
  const parsed = parseComputerFinishPresentation(
    JSON.stringify({
      kind: "finish",
      status: "checkpoint",
      observation: { image: "private-image" },
      task: {
        goal: "Original request",
        title: "App",
        progress: { ...progress, image: "another-image" },
      },
      verification: { method: "model", reason: "conditions_met" },
    }),
  );
  expect(parsed).toMatchObject({
    status: "checkpoint",
    goal: "Original request",
    progress: { verifiedStages: 1, verification: { reason: "conditions_met" } },
  });
  expect(JSON.stringify(parsed)).not.toContain("image");
});
it("does not accept oversized, duplicated or inconsistent outcome summaries", () => {
  for (const invalid of [
    { ...progress, stages: Array(51).fill(progress.stages[0]), totalStages: 51 },
    { ...progress, verifiedStages: 2 },
    { ...progress, totalStages: -1 },
    { ...progress, stages: [{ ...progress.stages[0], status: "done" }] },
    { ...progress, stages: [progress.stages[0], progress.stages[0]], totalStages: 2 },
  ])
    expect(
      parseComputerFinishPresentation(
        JSON.stringify({ kind: "finish", status: "unverified", task: { progress: invalid } }),
      )?.progress,
    ).toBeUndefined();
});
