import { expect, it } from "vitest";
import { isComputerFinish } from "./actions";
import { isComputerCompletionDecision, isComputerCompletionVerdict } from "./completion";

const condition = { kind: "semantic", condition: "The total matches the sum of the item amounts" };
const finish = { observationId: "observation", summary: "Check the saved result" };
const criterion = { before: "not_met", after: "met", evidence: "Total changed from 0 to 35" };

it("accepts legacy exact checks and bounded visual/semantic conditions, including combinations", () => {
  const checks = [{ elementId: "total", property: "value", equals: "35" }];
  expect(isComputerFinish({ ...finish, checks })).toBe(true);
  expect(isComputerFinish({ ...finish, criteria: [condition] })).toBe(true);
  expect(isComputerFinish({ ...finish, criteria: [{ ...condition, kind: "visual" }] })).toBe(true);
  expect(isComputerFinish({ ...finish, checks, criteria: [condition] })).toBe(true);
});

it.each([
  {},
  { checks: [] },
  { criteria: [] },
  { summary: " " },
  { criteria: [{ ...condition, condition: " " }] },
  { criteria: Array.from({ length: 5 }, () => condition) },
  { criteria: [{ ...condition, condition: "a".repeat(501) }] },
  { criteria: [{ ...condition, kind: "script" }] },
  { criteria: [{ ...condition, passed: true }] },
  { checks: [{ elementId: "a", property: "value", equals: "35", optional: true }] },
  { criteria: [condition], verified: true },
])("rejects missing, excessive or self-asserted completion input: %o", (fields) => {
  expect(isComputerFinish({ ...finish, ...fields })).toBe(false);
});

it("validates the whole goal and per-condition observable evidence without extra claims", () => {
  const verdict = { goal: "met", criteria: [criterion] };
  expect(isComputerCompletionVerdict(verdict)).toBe(true);
  expect(isComputerCompletionDecision({ status: "reviewed", verdict })).toBe(true);
  for (const goal of [undefined, true, "verified"])
    expect(isComputerCompletionVerdict({ ...verdict, goal })).toBe(false);
  for (const fields of [
    { evidence: " " },
    { evidence: "a".repeat(501) },
    { after: true },
    { approved: true },
  ])
    expect(
      isComputerCompletionVerdict({ ...verdict, criteria: [{ ...criterion, ...fields }] }),
    ).toBe(false);
  expect(isComputerCompletionDecision({ status: "reviewed", verdict, approved: true })).toBe(false);
  expect(isComputerCompletionDecision({ status: "unavailable" })).toBe(true);
  expect(isComputerCompletionDecision({ status: "unavailable", verdict })).toBe(false);
});
