import { expect, it } from "vitest";
import { type ComputerWindow, isComputerResult } from "../../shared/computer/protocol";
import { computerApplicationLabel, normalizeComputerHint, sameComputerTarget } from "./windowMatch";

const window = (exe: string): ComputerWindow => ({
  target: { pid: 10, created: "100", hwnd: "1" },
  title: "Book.xlsx - Excel",
  application: { executable: exe },
  bounds: [-100, 20, 800, 600],
  dpi: 144,
});
it("normalizes window filters and labels known applications without exposing image paths", () => {
  expect(normalizeComputerHint("  Ｍicrosoft　Ｅxcel  ")).toBe("microsoft excel");
  expect(computerApplicationLabel(window("EXCEL.EXE"))).toBe("Microsoft Excel");
  expect(computerApplicationLabel(window("custom.exe"))).toBe("custom.exe");
  expect(
    sameComputerTarget(window("excel.exe").target, { pid: 10, created: "101", hwnd: "1" }),
  ).toBe(false);
});
it("accepts optional application metadata and rejects full executable paths", () => {
  const native = window("excel.exe");
  expect(isComputerResult("windows", [native])).toBe(true);
  expect(isComputerResult("windows", [{ ...native, application: undefined }])).toBe(true);
  expect(isComputerResult("desktopWindows", { windows: [native], nextOffset: 128 })).toBe(true);
  expect(
    isComputerResult("windows", [
      { ...native, application: { executable: "C:/private/excel.exe" } },
    ]),
  ).toBe(false);
});
