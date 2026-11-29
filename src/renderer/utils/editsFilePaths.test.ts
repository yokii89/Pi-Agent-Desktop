import { describe, expect, it } from "vitest";
import type { GitChange } from "../../shared/ipc";
import { resolveDisplayFiles, resolveEditsPath } from "./editsFilePaths";
import { findChangeFocus } from "./reviewFocus";

const REPO = "D:/proj";
const CWD = "D:/proj/packages/app";
const snapshot = { files: [{ path: "src/a.ts", additions: 7, deletions: 2 }] };

function change(path: string): GitChange {
  return { path, oldPath: null, status: "modified", layer: "unstaged", additions: 1, deletions: 0 };
}

describe("resolveDisplayFiles", () => {
  it.each([false, true])("历史卡与最新卡工具回落都按 cwd 打开（最新=%s）", (isLatest) => {
    const [file] = resolveDisplayFiles(snapshot, isLatest, [], CWD, REPO);
    expect(file).toEqual({
      path: "src/a.ts",
      openPath: "D:/proj/packages/app/src/a.ts",
      origin: "cwd",
      additions: 7,
      deletions: 2,
    });
    // 已提交后没有可审阅条目时，预览回落沿用同一个 openPath。
    expect(findChangeFocus(file.openPath, [], [], REPO, CWD, file.origin)).toBeNull();
    expect(file.openPath).not.toBe("D:/proj/src/a.ts");
  });

  it("历史卡不被 Git lastRound 改成仓库根的同名文件", () => {
    const [file] = resolveDisplayFiles(snapshot, false, [change("src/a.ts")], CWD, REPO);
    expect(file.origin).toBe("cwd");
    expect(file.openPath).toBe("D:/proj/packages/app/src/a.ts");
    expect(file.additions).toBe(7);
  });

  it.each([false, true])("展示、审阅定位与预览目标不随候选顺序变化（反转=%s）", (reverse) => {
    const rootFile = change("src/a.ts");
    const cwdFile = change("packages/app/src/a.ts");
    const changes = reverse ? [cwdFile, rootFile] : [rootFile, cwdFile];
    const [toolFile] = resolveDisplayFiles(snapshot, false, [], CWD, REPO);
    const [gitFile] = resolveDisplayFiles(snapshot, true, [rootFile], CWD, REPO);
    expect(toolFile.path).toBe(gitFile.path);
    expect(
      findChangeFocus(toolFile.openPath, [rootFile], changes, REPO, CWD, toolFile.origin),
    ).toEqual({
      change: cwdFile,
      source: "all",
    });
    expect(findChangeFocus(gitFile.openPath, [], changes, REPO, CWD, gitFile.origin)?.change).toBe(
      rootFile,
    );
    expect(toolFile.openPath).toBe(`${CWD}/src/a.ts`);
    expect(gitFile.openPath).toBe(`${REPO}/src/a.ts`);
  });

  it("Git 空统计只从绝对目标相同的工具快照回填", () => {
    const round = [
      { path: "src/a.ts", additions: null, deletions: null },
      { path: "packages/app/src/a.ts", additions: null, deletions: null },
    ];
    const files = resolveDisplayFiles(snapshot, true, round, CWD, REPO);
    expect(files.map(({ path, additions, deletions }) => ({ path, additions, deletions }))).toEqual(
      [
        { path: "src/a.ts", additions: 0, deletions: 0 },
        { path: "packages/app/src/a.ts", additions: 7, deletions: 2 },
      ],
    );
    expect(files.map((file) => file.openPath)).toEqual([
      "D:/proj/src/a.ts",
      "D:/proj/packages/app/src/a.ts",
    ]);
  });

  it("盘符大小写、反斜杠、定位后缀不妨碍统计回填和 staged/unstaged 去重", () => {
    const tool = {
      files: [{ path: "d:\\PROJ\\packages\\app\\src\\a.ts:12:3", additions: 9, deletions: 4 }],
    };
    const round = [
      { path: "packages/app/src/a.ts", additions: null, deletions: 0 },
      { path: "PACKAGES\\app\\src\\a.ts", additions: 10, deletions: 10 },
    ];
    expect(resolveDisplayFiles(tool, true, round, CWD, REPO)).toEqual([
      {
        path: "packages/app/src/a.ts",
        openPath: "D:/proj/packages/app/src/a.ts",
        origin: "repo",
        additions: 9,
        deletions: 0,
      },
    ]);
  });

  it("绝对快照先保留目标，再按来源目录缩短标签", () => {
    const tool = {
      files: [
        { path: "d:\\PROJ\\packages\\app\\src\\a.ts:12:3", additions: 1, deletions: 0 },
        { path: "D:/proj/src/a.ts", additions: 2, deletions: 0 },
        { path: "C:/outside/src/a.ts", additions: 3, deletions: 0 },
      ],
    };
    const files = resolveDisplayFiles(tool, false, [], CWD, REPO);
    expect(files.map((file) => file.path)).toEqual([
      "src/a.ts:12:3",
      "src/a.ts",
      "C:/outside/src/a.ts",
    ]);
    expect(files.map((file) => file.openPath)).toEqual([
      "d:/PROJ/packages/app/src/a.ts:12:3",
      "D:/proj/src/a.ts",
      "C:/outside/src/a.ts",
    ]);
  });

  it("非 Git 工作区按 cwd 回落，UNC 快照保留共享根和定位后缀", () => {
    expect(resolveDisplayFiles(snapshot, true, [], "C:/plain/project", null)[0].openPath).toBe(
      "C:/plain/project/src/a.ts",
    );
    const tool = { files: [{ path: "src\\a.ts:8:2", additions: 1, deletions: 0 }] };
    const [file] = resolveDisplayFiles(
      tool,
      true,
      [],
      "\\\\SERVER\\share\\proj\\app",
      "//server/share/proj",
    );
    expect(file.path).toBe("src/a.ts:8:2");
    expect(file.openPath).toBe("//SERVER/share/proj/app/src/a.ts:8:2");
  });
});

describe("resolveEditsPath", () => {
  it.each([
    ["repo", "src/a.ts", "D:/proj/src/a.ts"],
    ["cwd", "src/a.ts", "D:/proj/packages/app/src/a.ts"],
    ["cwd", ".\\src\\..\\a.ts:12:3", "D:/proj/packages/app/a.ts:12:3"],
    ["cwd", "../../../outside/a.ts", "D:/outside/a.ts"],
    ["repo", "C:\\other\\src\\a.ts:9", "C:/other/src/a.ts:9"],
    ["cwd", "//server/share/src/a.ts", "//server/share/src/a.ts"],
  ] as const)("%s 来源的 %s 只解析一个目标", (origin, path, expected) => {
    expect(resolveEditsPath(path, origin, REPO, CWD)).toBe(expected);
  });

  it("保留 POSIX 根与 UNC 共享根，.. 不可吃掉根", () => {
    expect(resolveEditsPath("../a.ts", "cwd", null, "/project/app")).toBe("/project/a.ts");
    expect(resolveEditsPath("../../../a.ts", "cwd", null, "//server/share/app")).toBe(
      "//server/share/a.ts",
    );
    expect(resolveEditsPath("../../a.ts", "repo", "D:/", null)).toBe("D:/a.ts");
  });

  it("缺少所属根时不借用其他来源目录", () => {
    expect(resolveEditsPath("src/a.ts", "cwd", REPO, null)).toBe("src/a.ts");
    expect(resolveEditsPath("src/a.ts", "repo", null, CWD)).toBe("src/a.ts");
    expect(resolveEditsPath("", "cwd", REPO, CWD)).toBe("");
  });
});
