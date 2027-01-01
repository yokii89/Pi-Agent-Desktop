import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import type { PiLocalResourceItem, PiSlashCommand } from "../../shared/ipc";
import { listLocalResourceDirs } from "../extension/localResources";
import { listPackageEntries } from "../extension/packageStore";

function readSettings(dir: string): Record<string, unknown> | null {
  try {
    const value: unknown = JSON.parse(
      fs.readFileSync(path.join(dir, "settings.json"), "utf8").replace(/^﻿/, ""),
    );
    return value && typeof value === "object" && !Array.isArray(value)
      ? (value as Record<string, unknown>)
      : null;
  } catch {
    return null;
  }
}

/** 只投影可确定的常用 YAML 文本字段；复杂 YAML 留待 Runtime 解析。 */
function textField(header: string, key: string): string | undefined {
  const match = header.match(new RegExp(`^${key}:[ \t]*(.*)$`, "m"));
  if (!match) return undefined;
  const value = match[1].trim();
  if (/^[>|][-+]?\d?$/.test(value)) {
    const following = header.slice((match.index ?? 0) + match[0].length);
    return following
      .match(/^(?:\r?\n[ \t]+[^\r\n]*)+/)?.[0]
      .trim()
      .replace(/\s+/g, " ");
  }
  if (value.startsWith('"')) {
    try {
      const parsed: unknown = JSON.parse(value);
      return typeof parsed === "string" ? parsed : undefined;
    } catch {
      return undefined;
    }
  }
  if (value.startsWith("'")) {
    return /^'(?:[^']|'')*'$/.test(value) ? value.slice(1, -1).replace(/''/g, "'") : undefined;
  }
  if (!value || /^[!&*[{]/.test(value) || /^(true|false|null|~|[+-]?\d+(?:\.\d+)?)$/i.test(value))
    return undefined;
  return value.replace(/[ \t]+#.*$/, "").trim();
}

function resourceCommand(
  item: PiLocalResourceItem,
  source: "prompt" | "skill",
): PiSlashCommand | null {
  if (!item.enabled) return null;
  try {
    const file =
      source === "skill" && fs.statSync(item.path).isDirectory()
        ? path.join(item.path, "SKILL.md")
        : item.path;
    // 菜单只需元数据，不为大文件分配完整正文。
    if (fs.statSync(file).size > 128 * 1024) return null;
    const text = fs.readFileSync(file, "utf8").replace(/^﻿/, "");
    const frontmatter = text.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
    const header = frontmatter?.[1] ?? "";
    const description = textField(header, "description");
    if (source === "skill") {
      if (!description) return null;
      const name = textField(header, "name") ?? path.basename(path.dirname(file));
      // 有复杂 name 字段时不猜测调用名。
      if (/^name:/m.test(header) && !textField(header, "name")) return null;
      return { name: `skill:${name}`, description, source, filePath: file };
    }
    const body = frontmatter ? text.slice(frontmatter[0].length) : text;
    return {
      name: path.basename(file, ".md"),
      description:
        description ||
        body
          .split(/\r?\n/)
          .find((line) => line.trim())
          ?.slice(0, 60),
      source,
    };
  } catch {
    return null;
  }
}

/**
 * 冷菜单的部分目录：复用已安装包及默认本地目录的启停快照，只读技能/模板元数据。
 * 不加载 SDK 或扩展；扩展动态命令和复杂资源配置由存活 Runtime 提供完整结果。
 */
export function listStaticSlashCommands(
  cwd: string | null,
  homeDir = os.homedir(),
): PiSlashCommand[] {
  const entries = listPackageEntries(cwd);
  const commands = new Map<string, PiSlashCommand>();
  const add = (item: PiLocalResourceItem, source: "prompt" | "skill") => {
    const command = resourceCommand(item, source);
    if (command && !commands.has(command.name)) commands.set(command.name, command);
  };
  const local = (dir: string, settings: Record<string, unknown> | null, shared: boolean) => {
    for (const resource of listLocalResourceDirs(
      dir,
      settings,
      homeDir,
      shared ? ["skills", "sharedSkills", "prompts"] : ["skills", "prompts"],
    )) {
      for (const item of resource.items)
        add(item, resource.kind === "prompts" ? "prompt" : "skill");
    }
  };
  // SDK 名称冲突采用 first-wins：项目自动发现 > 全局自动发现 > 包。
  if (cwd) {
    const projectDir = path.join(cwd, ".pi");
    local(projectDir, readSettings(projectDir), false);
  }
  local(entries.agentDir, entries.userSettings, true);
  for (const entry of [...entries.project, ...entries.user]) {
    if (!entry.enabled || !entry.installed) continue;
    for (const item of entry.resourceItems.skills) add(item, "skill");
    for (const item of entry.resourceItems.prompts) add(item, "prompt");
  }
  return [...commands.values()];
}
