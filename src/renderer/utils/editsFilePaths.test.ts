import { describe, expect, it } from "vitest";
import type { GitChange } from "../../shared/ipc";
import type { TurnFileChanges } from "../../shared/turnFileChanges";
import { resolveDisplayFiles, resolveEditsPath } from "./editsFilePaths";
import { findChangeFocus } from "./reviewFocus";

const REPO = "D:/proj";
const CWD = "D:/proj/packages/app";
const snapshot = { files: [{ path: "src/a.ts", additions: 7, deletions: 2 }] };

function change(path: string): GitChange {
  return { path, oldPath: null, status: "modified", layer: "unstaged", additions: 1, deletions: 0 };
}
function round(files: TurnFileChanges["files"]): TurnFileChanges {
  return { anchor: "first-tool", cwd: CWD, repoRoot: REPO, status: "ready", files };
}

describe("resolveDisplayFiles", () => {
  it("工具回落按 cwd 打开，不混入仓库根的同名文件", () => {
    const [file] = resolveDisplayFiles(snapshot, CWD, REPO);
    expect(file).toEqual({
      path: "src/a.ts",
      openPath: `${CWD}/src/a.ts`,
      origin: "cwd",
      additions: 7,
      deletions: 2,
    });
    expect(findChangeFocus(file.openPath, [], [], REPO, CWD, file.origin)).toBeNull();
  });

  it("固定快照使用卡片自己的仓库与工作目录，不随会话切换改写", () => {
    const entry = {
      ...snapshot,
      git: round([{ path: "src/a.ts", status: "deleted", additions: 0, deletions: 12 }]),
    };
    const [file] = resolveDisplayFiles(entry, "C:/other", "C:/other");
    expect(file).toMatchObject({
      path: "src/a.ts",
      openPath: `${REPO}/src/a.ts`,
      origin: "repo",
      status: "deleted",
      additions: 0,
      deletions: 12,
    });
    expect(entry.files[0].additions).toBe(7);
  });

  it.each([false, true])("路径定位不随工作区候选顺序变化（反转=%s）", (reverse) => {
    const rootFile = change("src/a.ts");
    const cwdFile = change("packages/app/src/a.ts");
    const changes = reverse ? [cwdFile, rootFile] : [rootFile, cwdFile];
    const [toolFile] = resolveDisplayFiles(snapshot, CWD, REPO);
    const [gitFile] = resolveDisplayFiles({ ...snapshot, git: round([rootFile]) }, CWD, REPO);
    expect(toolFile.path).toBe(gitFile.path);
    expect(
      findChangeFocus(toolFile.openPath, [rootFile], changes, REPO, CWD, toolFile.origin),
    ).toEqual({ change: cwdFile, source: "all" });
    expect(findChangeFocus(gitFile.openPath, [], changes, REPO, CWD, gitFile.origin)?.change).toBe(
      rootFile,
    );
  });

  it("Git 未知行数不冒用工具估算，成功空差量不回退工具记录", () => {
    const files = resolveDisplayFiles(
      {
        ...snapshot,
        git: round([
          { path: "packages/app/src/a.ts", status: "modified", additions: null, deletions: null },
        ]),
      },
      CWD,
      REPO,
    );
    expect(files[0]).toMatchObject({ additions: 0, deletions: 0 });
    expect(resolveDisplayFiles({ ...snapshot, git: round([]) }, CWD, REPO)).toEqual([]);
  });

  it("绝对/相对路径、盘符大小写、反斜杠、点路径和定位后缀按文件去重", () => {
    const files = resolveDisplayFiles(
      {
        files: [
          { path: "d:\\PROJ\\packages\\app\\src\\a.ts:12:3", additions: 9, deletions: 4 },
          { path: ".\\src\\a.ts", additions: 1, deletions: 2 },
        ],
      },
      CWD,
      REPO,
    );
    expect(files).toHaveLength(1);
    expect(files[0]).toMatchObject({ additions: 10, deletions: 6 });
    const git = round([change("packages/app/src/a.ts"), change("PACKAGES\\app\\src\\a.ts")]);
    expect(resolveDisplayFiles({ ...snapshot, git }, CWD, REPO)).toHaveLength(1);
  });

  it("绝对工具目标先保留，再按来源目录缩短标签", () => {
    const tool = {
      files: [
        { path: "d:\\PROJ\\packages\\app\\src\\a.ts:12:3", additions: 1, deletions: 0 },
        { path: "D:/proj/src/a.ts", additions: 2, deletions: 0 },
        { path: "C:/outside/src/a.ts", additions: 3, deletions: 0 },
      ],
    };
    expect(resolveDisplayFiles(tool, CWD, REPO).map((file) => file.path)).toEqual([
      "src/a.ts:12:3",
      "src/a.ts",
      "C:/outside/src/a.ts",
    ]);
  });

  it("不完整统计使用原轮 cwd；非 Git 与 UNC 保留正确根", () => {
    expect(resolveDisplayFiles(snapshot, "C:/plain/project", null)[0].openPath).toBe(
      "C:/plain/project/src/a.ts",
    );
    const git: TurnFileChanges = { ...round([]), status: "ambiguous", reason: "overlap" };
    expect(resolveDisplayFiles({ ...snapshot, git }, "C:/other", null)[0].openPath).toBe(
      `${CWD}/src/a.ts`,
    );
    const tool = { files: [{ path: "src\\a.ts:8:2", additions: 1, deletions: 0 }] };
    expect(
      resolveDisplayFiles(tool, "\\\\SERVER\\share\\proj\\app", "//server/share/proj")[0].openPath,
    ).toBe("//SERVER/share/proj/app/src/a.ts:8:2");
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
