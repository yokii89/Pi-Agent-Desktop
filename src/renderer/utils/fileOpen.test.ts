import { beforeEach, describe, expect, it, vi } from "vitest";
import type { FsReadTextResult } from "../../shared/ipc";
import { fsService } from "../services/fsService";
import { relativeToPath, resolveForPreview, resolvePath, toNativePath } from "./fileOpen";

vi.mock("../services/fsService", () => ({
  fsService: { preview: vi.fn(), search: vi.fn() },
}));

describe("toNativePath", () => {
  it("内部 `/` 分隔转成 Windows 反斜杠（复制给资源管理器 / 终端）", () => {
    expect(toNativePath("D:/Code/PI/pidesk/src/app.ts")).toBe("D:\\Code\\PI\\pidesk\\src\\app.ts");
  });

  it("已是反斜杠的路径不变", () => {
    expect(toNativePath("D:\\Code\\app.ts")).toBe("D:\\Code\\app.ts");
  });
});

describe("resolveForPreview", () => {
  const preview: FsReadTextResult = {
    kind: "text",
    content: "expected file",
    truncated: false,
    byteLength: 13,
    mtimeMs: 1,
  };

  beforeEach(() => {
    vi.mocked(fsService.preview).mockReset();
    vi.mocked(fsService.search).mockReset();
  });

  it("绝对目标不存在时不以工作区的同名文件替代", async () => {
    vi.mocked(fsService.preview).mockRejectedValue(new Error("missing"));
    vi.mocked(fsService.search).mockResolvedValue([
      { path: "D:/repo/a.ts", displayPath: "a.ts", kind: "file" },
    ]);
    expect(await resolveForPreview("D:/repo/pkg/a.ts:12:3", "D:/repo/pkg", "D:/repo")).toEqual({
      status: "missing",
    });
    expect(fsService.preview).toHaveBeenCalledTimes(1);
    expect(fsService.preview).toHaveBeenCalledWith("D:/repo/pkg/a.ts");
    expect(fsService.search).not.toHaveBeenCalled();
  });

  it("绝对目标成功时返回原目标及读取结果", async () => {
    vi.mocked(fsService.preview).mockResolvedValue(preview);
    expect(await resolveForPreview("D:/repo/pkg/a.ts:12", "D:/repo/pkg", "D:/repo")).toEqual({
      status: "ok",
      path: "D:/repo/pkg/a.ts",
      result: preview,
    });
    expect(fsService.search).not.toHaveBeenCalled();
  });

  it("未定位的相对路径仍可搜索唯一文件", async () => {
    vi.mocked(fsService.preview)
      .mockRejectedValueOnce(new Error("missing"))
      .mockResolvedValueOnce(preview);
    vi.mocked(fsService.search).mockResolvedValue([
      { path: "D:/repo/src/a.ts", displayPath: "src/a.ts", kind: "file" },
    ]);
    expect(await resolveForPreview("a.ts", "D:/repo", "D:/repo")).toEqual({
      status: "ok",
      path: "D:/repo/src/a.ts",
      result: preview,
    });
    expect(fsService.search).toHaveBeenCalledTimes(1);
    expect(fsService.search).toHaveBeenCalledWith("D:/repo", "a.ts");
  });
});

describe("joinPath / resolvePath", () => {
  it.each([
    ["/repo/app", "src/a.ts", "/repo/app/src/a.ts"],
    ["/repo/app", "../../../a.ts", "/a.ts"],
    ["/", "../a.ts", "/a.ts"],
    ["D:/repo/app", "../../../../a.ts", "D:/a.ts"],
    ["D:/", "../a.ts", "D:/a.ts"],
    ["//server/share/app", "../../../../a.ts", "//server/share/a.ts"],
    ["\\\\server\\share\\app", "../a.ts", "//server/share/a.ts"],
  ])("joins %s + %s without losing its root", (base, rel, expected) => {
    expect(resolvePath(rel, base)).toBe(expected);
  });

  it("retains a double-slash root with no path segments", () => {
    expect(resolvePath("a.ts", "//")).toBe("//a.ts");
  });
});

describe("relativeToPath", () => {
  it("根下目标取相对路径（大小写不敏感）", () => {
    expect(relativeToPath("D:/Code/PI/pidesk", "d:/code/pi/pidesk/src/app.ts")).toBe("src/app.ts");
  });

  it("根尾带斜杠也认", () => {
    expect(relativeToPath("D:/Code/PI/pidesk/", "D:/Code/PI/pidesk/src")).toBe("src");
  });

  it("不在根下的目标原样返回（不猜、不剥前缀）", () => {
    expect(relativeToPath("D:/Code/PI/pidesk", "D:/Other/app.ts")).toBe("D:/Other/app.ts");
  });

  it("前缀相同但不是子目录时不能误判（pidesk2 不是 pidesk 的子目录）", () => {
    expect(relativeToPath("D:/Code/pidesk", "D:/Code/pidesk2/app.ts")).toBe(
      "D:/Code/pidesk2/app.ts",
    );
  });
});
