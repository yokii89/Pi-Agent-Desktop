import type { ComputerWindow } from "../../shared/computer/protocol";

const applications = [
  { exe: "excel", name: "Microsoft Excel" },
  { exe: "winword", name: "Microsoft Word" },
  {
    exe: "powerpnt",
    name: "Microsoft PowerPoint",
  },
  { exe: "notepad", name: "Notepad" },
  { exe: "calc", name: "Calculator" },
  { exe: "calculatorapp", name: "Calculator" },
  { exe: "chrome", name: "Google Chrome" },
  { exe: "msedge", name: "Microsoft Edge" },
  { exe: "firefox", name: "Firefox" },
  { exe: "et", name: "WPS Spreadsheets" },
  { exe: "wps", name: "WPS Writer" },
  { exe: "wpp", name: "WPS Presentation" },
] as const;

/** Matching normalizes text only; identity always uses PID, creation time and HWND. */
export function normalizeComputerHint(text: string): string {
  return text.normalize("NFKC").toLocaleLowerCase("en-US").trim().replace(/\s+/g, " ");
}
function executable(window: ComputerWindow): string {
  return normalizeComputerHint(window.application?.executable ?? "").replace(/\.exe$/, "");
}
export function computerApplicationLabel(window: ComputerWindow): string {
  return (
    applications.find((app) => app.exe === executable(window))?.name ??
    window.application?.name ??
    window.application?.executable ??
    ""
  );
}
export function sameComputerTarget(
  a: ComputerWindow["target"],
  b: ComputerWindow["target"],
): boolean {
  return a.pid === b.pid && a.created === b.created && a.hwnd === b.hwnd;
}
