import type { GitDiffLine } from "../../shared/ipc";

export interface DiffLinePresentation {
  sign: "+" | "-" | "";
  noNewline: boolean;
  lineEnding: "lf" | "crlf" | null;
}

type LineEnding = NonNullable<GitDiffLine["lineEnding"]>;

/**
 * 为差异行生成辅助标识；只有同一替换块内正文相同、行尾不同才提示 CRLF/LF，
 * 避免在普通代码改动或纯新增文件的每一行堆叠行尾标签。
 */
export function presentDiffLines(lines: readonly GitDiffLine[]): DiffLinePresentation[] {
  const result: DiffLinePresentation[] = lines.map((line) => ({
    sign: line.kind === "add" ? "+" : line.kind === "del" ? "-" : "",
    noNewline: line.noNewline === true,
    lineEnding: null,
  }));

  let start = 0;
  while (start < lines.length) {
    if (lines[start].kind === "context") {
      start += 1;
      continue;
    }
    let end = start;
    const oldEndings = new Map<string, Set<LineEnding>>();
    const newEndings = new Map<string, Set<LineEnding>>();
    while (end < lines.length && lines[end].kind !== "context") {
      const line = lines[end];
      if (line.lineEnding && !line.noNewline) {
        const endings = line.kind === "del" ? oldEndings : newEndings;
        const existing = endings.get(line.text) ?? new Set<LineEnding>();
        existing.add(line.lineEnding);
        endings.set(line.text, existing);
      }
      end += 1;
    }
    for (let index = start; index < end; index += 1) {
      const line = lines[index];
      if (!line.lineEnding || line.noNewline) continue;
      const counterparts = (line.kind === "del" ? newEndings : oldEndings).get(line.text);
      if (counterparts && [...counterparts].some((ending) => ending !== line.lineEnding)) {
        result[index].lineEnding = line.lineEnding;
      }
    }
    start = end;
  }
  return result;
}
