import { randomUUID } from "node:crypto";
import { lstat, open, realpath, stat } from "node:fs/promises";
import path from "node:path";
import type {
  RecoveredSession,
  SessionRecoveryRequest,
  SessionRecoverySource,
} from "../../shared/ipc";
import { getSettings } from "../settings/settings";
import { getPiAgentDir } from "./piInfo";
import { sessionFileInUse, startRecoveredSession, waitForSessionDisposal } from "./piSession";
import { reclaimSpeculativeSessions } from "./runtimeCoordinator";
import { encodeCwdToSessionDir, getSessionMeta, resolveSessionFile } from "./sessionHistory";

const recovering = new Set<string>();
const sessionRoot = () => path.join(getPiAgentDir(), "sessions");
const samePath = (a: string, b: string) => path.relative(a, b) === "";

/** 仅接受历史枚举能发现的普通文件，不追随链接到别的目录或任意文件。 */
async function savedFile(input: unknown): Promise<string> {
  const file = resolveSessionFile(input);
  const dir = path.dirname(file);
  if (!samePath(path.dirname(dir), sessionRoot())) throw new Error("RECOVERY_INVALID_SOURCE");
  const [folderInfo, fileInfo] = await Promise.all([lstat(dir), lstat(file)]);
  if (!folderInfo.isDirectory() || !fileInfo.isFile()) throw new Error("RECOVERY_INVALID_SOURCE");
  return file;
}

async function missingDirectory(dir: string): Promise<boolean> {
  try {
    return !(await stat(dir)).isDirectory();
  } catch (error) {
    // 暂时不可读不等于目录丢失，避免错误地建议复制会话。
    const code = (error as NodeJS.ErrnoException).code;
    return code === "ENOENT" || code === "ENOTDIR";
  }
}

interface RecoveryHeader {
  id: string;
  cwd?: string;
  parentSession?: string;
}

async function readSessionHeader(file: string): Promise<RecoveryHeader | null> {
  const handle = await open(file, "r");
  let firstLine: string;
  try {
    const prefix = Buffer.alloc(64 * 1024);
    const { bytesRead } = await handle.read(prefix, 0, prefix.length, 0);
    const lineEnd = prefix.subarray(0, bytesRead).indexOf(0x0a);
    if (lineEnd < 0) return null;
    firstLine = prefix.subarray(0, lineEnd).toString("utf8").replace(/\r$/, "");
  } finally {
    await handle.close();
  }
  try {
    const record: unknown = JSON.parse(firstLine);
    if (!record || typeof record !== "object" || Array.isArray(record)) return null;
    const header = record as Record<string, unknown>;
    if (header.type !== "session" || typeof header.id !== "string" || !header.id) return null;
    return {
      id: header.id,
      ...(typeof header.cwd === "string" ? { cwd: header.cwd } : {}),
      ...(typeof header.parentSession === "string" ? { parentSession: header.parentSession } : {}),
    };
  } catch {
    throw new Error("RECOVERY_INVALID_SOURCE");
  }
}

async function readRecoverySource(input: unknown): Promise<SessionRecoverySource | null> {
  const file = await savedFile(input);
  const header = await readSessionHeader(file);
  const cwd = header?.cwd;
  const { viewOwner } = await getSessionMeta(file);
  if (!header || viewOwner || typeof cwd !== "string" || !path.isAbsolute(cwd)) return null;
  if (!(await missingDirectory(cwd))) return null;
  return { file, id: header.id, cwd };
}

/** 仅在打开历史时检查文件头，列表扫描不访问每个历史项目目录。 */
export async function checkRecovery(input: unknown): Promise<SessionRecoverySource | null> {
  const source = await readRecoverySource(input);
  if (!source || sessionFileInUse(source.file)) return null;
  return source;
}

function requireProject({ projectId, projectDir }: SessionRecoveryRequest): string {
  const project = getSettings().projects.find((item) => item.id === projectId);
  if (!project || project.dir !== projectDir || !path.isAbsolute(project.dir)) {
    throw new Error("RECOVERY_PROJECT_CHANGED");
  }
  return project.dir;
}

async function checkProject(request: SessionRecoveryRequest, expected?: string): Promise<string> {
  const dir = requireProject(request);
  const actual = await realpath(dir).catch(() => null);
  const info = await stat(dir).catch(() => null);
  if (!actual || !info?.isDirectory() || (expected && !samePath(actual, expected))) {
    throw new Error("RECOVERY_PROJECT_CHANGED");
  }
  // 等待磁盘期间，项目可能已经移除或被另一个同名项目替换。
  requireProject(request);
  return actual;
}

function isRecoveryRequest(value: unknown): value is SessionRecoveryRequest {
  if (!value || typeof value !== "object") return false;
  const { source, projectId, projectDir } = value as Partial<SessionRecoveryRequest>;
  return (
    typeof source?.file === "string" &&
    typeof source.id === "string" &&
    typeof source.cwd === "string" &&
    typeof projectId === "string" &&
    typeof projectDir === "string"
  );
}

/** 使用 pi 原生分支写入目标目录，原文件始终只读，失败只清理这次新启动的进程。 */
export async function recoverSession(request: unknown): Promise<RecoveredSession> {
  if (!isRecoveryRequest(request)) throw new Error("RECOVERY_INVALID_SOURCE");
  const file = resolveSessionFile(request.source.file);
  const key = process.platform === "win32" ? file.toLowerCase() : file;
  if (recovering.has(key)) throw new Error("RECOVERY_IN_PROGRESS");
  recovering.add(key);
  try {
    const cwd = requireProject(request);
    const realDir = await checkProject(request);
    const source = await readRecoverySource(file);
    if (
      !source ||
      sessionFileInUse(file) ||
      source.id !== request.source.id ||
      source.cwd !== request.source.cwd
    ) {
      throw new Error("RECOVERY_INVALID_SOURCE");
    }
    await Promise.all(reclaimSpeculativeSessions().map(waitForSessionDisposal));
    const id = randomUUID();
    const targetDir = path.join(sessionRoot(), encodeCwdToSessionDir(cwd));
    const started = await startRecoveredSession(
      {
        sourceFile: file,
        newId: id,
        cwd,
        beforeSpawn: async () => {
          // 目标目录可能尚未由 pi 创建，已有时须与正常历史枚举的边界一致。
          const folder = await lstat(targetDir).catch((error: NodeJS.ErrnoException) => {
            if (error.code !== "ENOENT") throw error;
            return null;
          });
          if (folder && !folder.isDirectory()) throw new Error("RECOVERY_PROJECT_CHANGED");
          const source = await readRecoverySource(file);
          if (!source || source.id !== request.source.id || source.cwd !== request.source.cwd) {
            throw new Error("RECOVERY_INVALID_SOURCE");
          }
          await checkProject(request, realDir);
        },
      },
      async (branch) => {
        if (samePath(branch, file) || !samePath(path.dirname(branch), targetDir)) {
          throw new Error("RECOVERY_INVALID_BRANCH");
        }
        const { header: savedHeader, viewOwner } = await getSessionMeta(await savedFile(branch));
        const branchHeader = await readSessionHeader(branch);
        if (
          !branchHeader ||
          viewOwner ||
          branchHeader.id !== id ||
          branchHeader.id === request.source.id ||
          branchHeader.cwd !== cwd ||
          branchHeader.parentSession !== file ||
          savedHeader?.id !== id
        ) {
          throw new Error("RECOVERY_INVALID_BRANCH");
        }
        await checkProject(request, realDir);
      },
    );
    return { ...started, cwd, id, projectId: request.projectId };
  } finally {
    recovering.delete(key);
  }
}
