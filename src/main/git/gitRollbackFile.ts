import { randomUUID } from "node:crypto";
import fs from "node:fs/promises";
import path from "node:path";
import { t } from "../../shared/i18n";

function isMissing(error: unknown): boolean {
  return error instanceof Error && "code" in error && error.code === "ENOENT";
}

/** 回滚只处理普通文件；拒绝通过符号链接或 junction 读写其他目录。 */
export async function assertRollbackPath(repoRoot: string, absolutePath: string): Promise<void> {
  const relative = path.relative(repoRoot, absolutePath);
  if (
    !relative ||
    relative === ".." ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(t("ui.rollback.unsupportedPath", { path: relative }));
  }
  const parts = relative.split(path.sep);
  let current = repoRoot;
  for (const [index, part] of parts.entries()) {
    current = path.join(current, part);
    let stat: Awaited<ReturnType<typeof fs.lstat>>;
    try {
      stat = await fs.lstat(current);
    } catch (error) {
      if (isMissing(error)) return;
      throw error;
    }
    if (
      stat.isSymbolicLink() ||
      (index < parts.length - 1 ? !stat.isDirectory() : !stat.isFile())
    ) {
      throw new Error(t("ui.rollback.unsupportedPath", { path: relative }));
    }
  }
}

/** 同目录临时文件替换，避免原地截断文件或修改硬链接指向的其他文件。 */
export async function writeRollbackFile(
  repoRoot: string,
  absolutePath: string,
  content: Buffer,
  beforeReplace?: () => Promise<void>,
): Promise<void> {
  await assertRollbackPath(repoRoot, absolutePath);
  await fs.mkdir(path.dirname(absolutePath), { recursive: true });
  await assertRollbackPath(repoRoot, absolutePath);
  const temporary = path.join(path.dirname(absolutePath), `.pidesk-rollback-${randomUUID()}.tmp`);
  const mode = await fs
    .stat(absolutePath)
    .then((stat) => stat.mode)
    .catch((error: unknown) => {
      if (isMissing(error)) return undefined;
      throw error;
    });
  try {
    await fs.writeFile(temporary, content, { flag: "wx", mode });
    await beforeReplace?.();
    await assertRollbackPath(repoRoot, absolutePath);
    await fs.rename(temporary, absolutePath);
  } finally {
    await fs.rm(temporary, { force: true }).catch(() => undefined);
  }
}
