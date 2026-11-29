import { describe, expect, it } from "vitest";
import type { GitChange } from "../../shared/ipc";
import { findChangeFocus } from "./reviewFocus";

const REPO = "D:/proj";
const CWD = "D:/proj";

function change(
  path: string,
  layer: GitChange["layer"] = "unstaged",
  oldPath: string | null = null,
): GitChange {
  return { path, oldPath, status: "modified", layer, additions: 1, deletions: 1 };
}

describe("findChangeFocus", () => {
  it("仓库相对路径命中本轮改动，口径切 lastRound", () => {
    const round = [change("src/a.ts")];
    const all = [...round, change("src/b.ts", "staged")];
    expect(findChangeFocus("src/a.ts", round, all, REPO, CWD)).toEqual({
      change: round[0],
      source: "lastRound",
    });
  });

  it("只在全量改动里命中时口径切 all", () => {
    const all = [change("src/b.ts", "staged")];
    const hit = findChangeFocus("src/b.ts", [], all, REPO, CWD);
    expect(hit?.source).toBe("all");
    expect(hit?.change.path).toBe("src/b.ts");
  });

  it("绝对路径剥仓库根后匹配；反斜杠与大小写不影响命中", () => {
    const all = [change("Src/A.ts")];
    expect(findChangeFocus("D:\\proj\\src\\a.ts", [], all, REPO, CWD)?.source).toBe("all");
  });

  it("绝对路径带 :line:col 定位后缀仍能命中", () => {
    const all = [change("src/a.ts")];
    expect(findChangeFocus("D:/proj/src/a.ts:12:3", [], all, REPO, CWD)).not.toBeNull();
  });

  it("会话目录在仓库子目录时，相对 cwd 的展示路径也命中", () => {
    const all = [change("packages/app/src/a.ts")];
    const hit = findChangeFocus("src/a.ts", [], all, REPO, "D:/proj/packages/app");
    expect(hit?.change.path).toBe("packages/app/src/a.ts");
  });

  it("rename 条目按原路径也能命中", () => {
    const all = [change("src/new.ts", "staged", "src/old.ts")];
    expect(findChangeFocus("src/old.ts", [], all, REPO, CWD)?.change.path).toBe("src/new.ts");
  });

  it("仓库外的绝对路径不命中，交回调用方兜底", () => {
    const all = [change("src/a.ts")];
    expect(findChangeFocus("C:/other/src/a.ts", [], all, REPO, CWD)).toBeNull();
    // 仓库根未知：绝对展示路径剥不出相对形态
    expect(findChangeFocus("D:/proj/src/a.ts", [], all, null, null)).toBeNull();
  });

  it.each([
    [false, false],
    [false, true],
    [true, false],
    [true, true],
  ])("显式来源不受双同名候选顺序影响（本轮=%s，反转=%s）", (inRound, reverse) => {
    const rootFile = change("src/a.ts");
    const cwdFile = change("packages/app/src/a.ts");
    const all = reverse ? [cwdFile, rootFile] : [rootFile, cwdFile];
    const round = inRound ? all : [];
    const cwd = "D:/proj/packages/app";
    expect(findChangeFocus("src/a.ts", round, all, REPO, cwd, "repo")?.change).toBe(rootFile);
    expect(findChangeFocus("src/a.ts", round, all, REPO, cwd, "cwd")?.change).toBe(cwdFile);
    // 旧调用仍接受唯一解释，但两种解释都存在时不得猜测。
    expect(findChangeFocus("src/a.ts", round, all, REPO, cwd)).toBeNull();
  });

  it("本轮中同名的其他目标不能覆盖明确来源的全量条目", () => {
    const rootFile = change("src/a.ts");
    const cwdFile = change("packages/app/src/a.ts");
    const cwd = "D:/proj/packages/app";
    expect(findChangeFocus("src/a.ts", [rootFile], [cwdFile], REPO, cwd, "cwd")).toEqual({
      change: cwdFile,
      source: "all",
    });
    expect(findChangeFocus("src/a.ts", [rootFile], [cwdFile], REPO, cwd)).toBeNull();
  });

  it("明确来源未命中时不尝试同名的另一种路径解释", () => {
    const cwd = "D:/proj/packages/app";
    expect(findChangeFocus("src/a.ts", [], [change("src/a.ts")], REPO, cwd, "cwd")).toBeNull();
    expect(
      findChangeFocus("src/a.ts", [], [change("packages/app/src/a.ts")], REPO, cwd, "repo"),
    ).toBeNull();
    expect(findChangeFocus("src/a.ts", [], [change("src/a.ts")], REPO, null, "cwd")).toBeNull();
  });

  it.each(["repo", "cwd"] as const)("绝对目标优先于 %s 来源，同名路径不可混用", (origin) => {
    const rootFile = change("src/a.ts");
    const cwdFile = change("packages/app/src/a.ts");
    const hit = findChangeFocus(
      "d:\\PROJ\\packages\\app\\src\\a.ts:12:3",
      [rootFile],
      [rootFile, cwdFile],
      REPO,
      "D:/proj/packages/app",
      origin,
    );
    expect(hit).toEqual({ change: cwdFile, source: "all" });
    expect(
      findChangeFocus("C:/other/src/a.ts", [rootFile], [cwdFile], REPO, CWD, origin),
    ).toBeNull();
  });

  it("cwd 相对的 rename 原路径与点段按同一目标命中", () => {
    const renamed = change("packages/app/src/new.ts", "staged", "packages/app/src/old.ts");
    expect(
      findChangeFocus(
        ".\\src\\..\\src\\old.ts:5:2",
        [],
        [change("src/old.ts"), renamed],
        REPO,
        "D:/proj/packages/app",
        "cwd",
      )?.change,
    ).toBe(renamed);
  });

  it("仓库外 cwd 与仓库同前缀目录都不能匹配仓库根同名文件", () => {
    const all = [change("src/a.ts")];
    expect(findChangeFocus("src/a.ts", [], all, REPO, "C:/other", "cwd")).toBeNull();
    expect(findChangeFocus("D:/proj-extra/src/a.ts", [], all, REPO, CWD)).toBeNull();
    expect(findChangeFocus("../../src/a.ts", [], all, REPO, CWD, "cwd")).toBeNull();
  });

  it.each(["//server/share/proj", "\\\\SERVER\\share\\proj\\"])(
    "UNC 仓库前缀、反斜杠和大小写归一（%s）",
    (repo) => {
      const target = change("packages/app/src/a.ts");
      const all = [change("src/a.ts"), target];
      expect(
        findChangeFocus("src/a.ts:7", [], all, repo, "//server/share/proj/packages/app", "cwd")
          ?.change,
      ).toBe(target);
      expect(
        findChangeFocus("\\\\server\\share\\proj\\packages\\app\\src\\a.ts", [], all, repo, null)
          ?.change,
      ).toBe(target);
      expect(findChangeFocus("//server/other/proj/src/a.ts", [], all, repo, null)).toBeNull();
    },
  );

  it("空路径不命中", () => {
    expect(findChangeFocus("", [], [], REPO, CWD)).toBeNull();
  });

  it("本轮优先于全量：同一路径两层都在时取 lastRound 条目", () => {
    const round = [change("src/a.ts", "staged")];
    const all = [change("src/a.ts"), ...round];
    expect(findChangeFocus("src/a.ts", round, all, REPO, CWD)?.change).toBe(round[0]);
  });
});
