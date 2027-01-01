import type { PiSlashCommand } from "../../shared/ipc";
import { sessionService } from "./sessionService";
import { readSlashCommandCache, writeSlashCommandCache } from "./slashCommandCache";

/** 菜单查询只借用存活实例、缓存或静态目录，不创建 Runtime。 */
export async function readSlashCommandMenu(
  cwd: string | null,
  liveSessionId: string | null,
  borrowSessionId: string | null,
): Promise<PiSlashCommand[]> {
  const id = liveSessionId ?? borrowSessionId;
  if (id) {
    const commands = await sessionService.getCommands(id);
    if (liveSessionId || commands.length > 0) {
      writeSlashCommandCache(cwd, commands);
      return commands;
    }
    // 借用实例可能在读取期间退出；继续读缓存和静态目录。
  }
  const cached = readSlashCommandCache(cwd);
  if (cached) return cached;
  // 部分目录不写入完整命令缓存，避免遮住 Runtime 后续注册的命令。
  return sessionService.getStaticCommands(cwd);
}
