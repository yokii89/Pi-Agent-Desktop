import fsp from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { dialog, type SaveDialogOptions } from "electron";
import { t } from "../../shared/i18n";
import type { SessionExportRequest } from "../../shared/ipc";
import { runAgentTask } from "../agent/agentTask";
import { getMainWindow } from "../window/createMainWindow";
import { buildSessionMarkdown, toExportFileName } from "./exportMarkdown";
import { exportHtml, liveSessionIdForFile } from "./piSession";
import { sessionFileKey } from "./sessionRegistry";
import { assertSessionFile, readSessionTranscript } from "./sessionTranscriptRead";

/** 大会话的 HTML 生成是 pi 侧同步渲染，给足时间但不无限挂起。 */
const HTML_EXPORT_TIMEOUT_MS = 60_000;

async function pickSavePath(options: SaveDialogOptions): Promise<string | null> {
  const parent = getMainWindow();
  const result = parent
    ? await dialog.showSaveDialog(parent, options)
    : await dialog.showSaveDialog(options);
  if (result.canceled || !result.filePath) return null;
  return result.filePath;
}

/**
 * 导出会话记录为 Markdown（行菜单「导出记录」，docs/design/45）：
 * 磁盘 transcript → 文档，标题作默认文件名（经净化）；用户取消时返回 null。
 * 纯转换逻辑在 exportMarkdown.ts，本模块只做对话框与写盘。
 */
export async function exportSessionMarkdown(
  req: SessionExportRequest,
): Promise<{ path: string } | null> {
  const resolved = assertSessionFile(req.file);
  const payload = await readSessionTranscript(resolved);
  const title = req.title?.trim() || t("session.export.defaultName");
  const markdown = buildSessionMarkdown(payload, {
    title,
    file: resolved,
    exportedAt: Date.now(),
  });

  const target = await pickSavePath({
    title: t("session.export.saveTitle"),
    defaultPath: toExportFileName(title),
    filters: [{ name: "Markdown", extensions: ["md"] }],
  });
  if (!target) return null;
  await fsp.writeFile(target, markdown, "utf8");
  return { path: target };
}

/**
 * 导出会话记录为 HTML（pi 原生导出）：
 * - 存活实例读会话内存态，包含系统提示词、工具定义与扩展自定义工具渲染；
 * - 冷会话只读文件，不加载扩展或新建常驻会话。
 */
export async function exportSessionHtml(
  req: SessionExportRequest,
): Promise<{ path: string } | null> {
  const resolved = assertSessionFile(req.file);
  const title = req.title?.trim() || t("session.export.defaultName");
  const target = await pickSavePath({
    title: t("session.export.saveTitle"),
    defaultPath: toExportFileName(title, "html"),
    filters: [{ name: "HTML", extensions: ["html"] }],
  });
  if (!target) return null;

  if (sessionFileKey(target) === sessionFileKey(resolved)) {
    throw new Error(t("sidenav.session.exportFailed"));
  }
  const liveId = liveSessionIdForFile(resolved);
  if (liveId) {
    await exportHtml(liveId, target);
  } else {
    await exportHtmlStandalone(resolved, target);
  }
  return { path: target };
}

async function exportHtmlStandalone(input: string, output: string): Promise<void> {
  // SDK 1.10 的 exportFromFile 会通过 SessionManager.open 就地升级旧版 JSONL。
  // 只能让它迁移临时副本；主进程负责在任务超时或崩溃后同样清理。
  const scratch = await fsp.mkdtemp(path.join(os.tmpdir(), "pidesk-export-"));
  try {
    const file = path.join(scratch, "snapshot.jsonl");
    await fsp.copyFile(input, file);
    await runAgentTask(
      os.homedir(),
      { op: "exportFile", file, outputPath: output },
      HTML_EXPORT_TIMEOUT_MS,
    );
  } finally {
    await fsp.rm(scratch, { recursive: true, force: true, maxRetries: 3 });
  }
}
