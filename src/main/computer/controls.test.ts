import { expect, it } from "vitest";
import { isComputerLocator, locateComputerElement } from "../../shared/computer/controls";
import { isComputerResult, observationPoint } from "../../shared/computer/protocol";

const element = {
  id: "o-1",
  automationId: "name",
  name: "Name",
  role: 50004,
  bounds: [1, 2, 100, 20],
  enabled: true,
  offscreen: false,
  patterns: { invoke: false, setValue: true },
  value: "中文",
};
const observation = {
  source: "uia",
  observationId: "o",
  target: { pid: 1, hwnd: "2", created: "3" },
  captureStartedAtMs: 1,
  capturedAtMs: 2,
  geometry: { bounds: [0, 0, 800, 600], dpi: 96, width: 800, height: 600 },
  elements: [element],
};

it("requires a separate UIA-only response and rejects images, missing capabilities and mode confusion", () => {
  expect(isComputerResult("observeControls", observation)).toBe(true);
  expect(isComputerResult("observe", observation)).toBe(false);
  expect(
    isComputerResult("observeControls", {
      ...observation,
      image: { mimeType: "image/jpeg", base64: "/9j/" },
    }),
  ).toBe(false);
  for (const field of ["enabled", "offscreen", "patterns"]) {
    expect(
      isComputerResult("observeControls", {
        ...observation,
        elements: [{ ...element, [field]: undefined }],
      }),
    ).toBe(false);
  }
  expect(() =>
    observationPoint(
      {
        ...observation,
        source: "uia",
        geometry: { ...observation.geometry, bounds: [0, 0, 800, 600] },
        elements: [],
      },
      1,
      1,
    ),
  ).toThrow(/no image/);
});
it("accepts only bounded exact selectors and distinguishes missing and ambiguous controls", () => {
  for (const selector of [
    {},
    { name: undefined },
    { name: "" },
    { role: 0 },
    { role: 1.5 },
    { hwnd: "1" },
    { name: "x", index: 0 },
    { automationId: "x".repeat(257) },
  ]) {
    expect(isComputerLocator({ observationId: "o", selector })).toBe(false);
  }
  expect(
    isComputerLocator({ observationId: "o", selector: { automationId: "name", role: 50004 } }),
  ).toBe(true);
  expect(isComputerLocator({ observationId: "o", selector: { name: "Name" }, pid: 1 })).toBe(false);
  const controls = [{ ...element, bounds: [1, 2, 100, 20] as [number, number, number, number] }];
  expect(locateComputerElement(controls, { name: "name" })).toEqual({
    status: "missing",
    matches: 0,
  });
  expect(locateComputerElement(controls, { automationId: "name", name: "Other" })).toEqual({
    status: "missing",
    matches: 0,
  });
  expect(locateComputerElement(controls, { name: "Name" })).toMatchObject({
    status: "matched",
    element: { id: "o-1" },
  });
  expect(
    locateComputerElement([...controls, { ...controls[0], id: "o-2" }], { name: "Name" }),
  ).toEqual({ status: "ambiguous", matches: 2 });
});
