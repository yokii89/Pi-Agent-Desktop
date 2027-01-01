import type { ComputerGuideQuery } from "../../shared/computer/guideRequest";
import type { ComputerWindow } from "../../shared/computer/protocol";

const applications = [
  { exe: "excel", name: "Microsoft Excel", aliases: ["excel", "microsoft excel", "微软表格"] },
  { exe: "winword", name: "Microsoft Word", aliases: ["word", "microsoft word", "微软文档"] },
  {
    exe: "powerpnt",
    name: "Microsoft PowerPoint",
    aliases: ["powerpoint", "microsoft powerpoint", "ppt", "幻灯片"],
  },
  { exe: "notepad", name: "Notepad", aliases: ["notepad", "记事本"] },
  { exe: "calc", name: "Calculator", aliases: ["calculator", "calc", "计算器"] },
  { exe: "calculatorapp", name: "Calculator", aliases: ["calculator", "calc", "计算器"] },
  { exe: "chrome", name: "Google Chrome", aliases: ["chrome", "google chrome", "谷歌浏览器"] },
  { exe: "msedge", name: "Microsoft Edge", aliases: ["edge", "microsoft edge", "微软浏览器"] },
  { exe: "firefox", name: "Firefox", aliases: ["firefox", "火狐", "火狐浏览器"] },
  { exe: "et", name: "WPS Spreadsheets", aliases: ["wps 表格", "wps spreadsheets", "et"] },
  { exe: "wps", name: "WPS Writer", aliases: ["wps", "wps 文字", "wps writer"] },
  { exe: "wpp", name: "WPS Presentation", aliases: ["wps 演示", "wps presentation", "wpp"] },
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

/** Bounded local candidates, with strong application identity preferred over title heuristics. */
export function matchComputerGuideWindows(
  windows: readonly ComputerWindow[],
  query: ComputerGuideQuery,
): { window: ComputerWindow; match: "strong" | "possible" }[] {
  const hint = normalizeComputerHint(query.applicationHint).replace(/\.exe$/, "");
  const title = query.titleHint ? normalizeComputerHint(query.titleHint) : undefined;
  const aliases = applications.filter((app) => app.aliases.some((alias) => alias === hint));
  const eligible = windows.slice(0, 128).filter((window) => window.application);
  const strong = eligible.filter((window) => {
    const exe = executable(window);
    return (
      exe === hint ||
      aliases.some((app) => app.exe === exe) ||
      (window.application?.name && normalizeComputerHint(window.application.name) === hint)
    );
  });
  const narrowed = title
    ? strong.filter((window) => normalizeComputerHint(window.title).includes(title))
    : strong;
  if (narrowed.length) return narrowed.map((window) => ({ window, match: "strong" }));
  // A document clue that disagrees with a known app never falls through to another app.
  if (strong.length) return strong.map((window) => ({ window, match: "possible" }));
  if (hint.length < 2) return [];
  return eligible
    .filter((window) => {
      const app = normalizeComputerHint(computerApplicationLabel(window));
      const caption = normalizeComputerHint(window.title);
      return (app.includes(hint) || caption.includes(hint)) && (!title || caption.includes(title));
    })
    .map((window) => ({ window, match: "possible" }));
}
