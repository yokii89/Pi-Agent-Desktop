import { randomUUID } from "node:crypto";
import fs from "node:fs";
import path from "node:path";

/** 仅文件不存在代表首次使用。读失败不能触发清空配置或首次迁移。 */
export function readProfileObject(file: string): Record<string, unknown> | null {
  let raw: string;
  try {
    raw = fs.readFileSync(file, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
  const value: unknown = JSON.parse(raw.startsWith("\uFEFF") ? raw.slice(1) : raw);
  if (!value || typeof value !== "object" || Array.isArray(value))
    throw new Error("INVALID_PROFILE");
  return value as Record<string, unknown>;
}

/** 同目录写完并刷盘后再替换，升级退出或写盘失败不会截断原文件。 */
export function writeProfileObject(file: string, value: object): void {
  const json = JSON.stringify(value, null, 2);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${randomUUID()}.tmp`;
  const fd = fs.openSync(temporary, "wx", 0o600);
  try {
    try {
      fs.writeFileSync(fd, json, "utf8");
      fs.fsyncSync(fd);
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temporary, file);
  } catch (error) {
    fs.rmSync(temporary, { force: true });
    throw error;
  }
}
