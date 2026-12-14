import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { app } from "electron";
import type { IPty } from "node-pty";
import { spawn } from "node-pty";
import type { TerminalCreateResult, TerminalPushMessage } from "../../shared/ipc";
import { INITIAL_TERMINAL_SIZE, TERMINAL_IPC } from "../../shared/ipc";
import { resolveBashForTerminal } from "../session/piShell";
import { getSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { buildPowerShellCommand, ensureBashInputrc } from "./completionInit";
import { resolveTerminalWindowsPty } from "./terminalRuntime";

interface TerminalEntry {
  pty: IPty;
  /** 待合批发送的 stdout 缓冲。 */
  outBuf: string;
  /** 合批定时器；null 表示当前无待发数据。 */
  flushTimer: ReturnType<typeof setTimeout> | null;
}

const terminals = new Map<string, TerminalEntry>();
let terminalSeq = 0;

/** pty 输出合批窗口（ms）：高速刷屏时合并 IPC。 */
const OUTPUT_BATCH_MS = 16;

function push(message: TerminalPushMessage): void {
  getMainWindow()?.webContents.send(TERMINAL_IPC.output, message);
}

function flushTerminalOutput(id: string, entry: TerminalEntry): void {
  if (entry.flushTimer !== null) {
    clearTimeout(entry.flushTimer);
    entry.flushTimer = null;
  }
  if (!entry.outBuf) return;
  const payload = entry.outBuf;
  entry.outBuf = "";
  push({ id, type: "data", payload });
}

interface ShellLaunch {
  file: string;
  args: string[];
  /** 叠加在 process.env 上的变量（bash 的 INPUTRC）。 */
  env?: Record<string, string>;
  fallbackNotice?: string;
}

/**
 * 终端 Shell 启动参数。中文 Windows 下 PowerShell/CMD 默认 GBK 代码页，
 * 固定先切换到 UTF-8（65001），避免 xterm 按 UTF-8 渲染出现乱码。
 * Git Bash 原生 UTF-8，无需 chcp；解析顺序见 resolveBashForTerminal。
 * Tab 菜单式补全只改这里（docs/design/60）：命令串与 INPUTRC 由 completionInit 拼装，
 * cmd 自身没有补全设施，开关对它无意义。
 */
async function resolveShell(): Promise<ShellLaunch> {
  const settings = getSettings();
  const tabCompletion = settings.terminalTabCompletion;
  const powershell = (fallbackNotice?: string): ShellLaunch => ({
    file: "powershell.exe",
    args: ["-NoLogo", "-NoExit", "-Command", buildPowerShellCommand(tabCompletion)],
    ...(fallbackNotice ? { fallbackNotice } : {}),
  });

  if (settings.terminalShell === "cmd") {
    return { file: "cmd.exe", args: ["/d", "/k", "chcp 65001 >nul"] };
  }
  if (settings.terminalShell === "gitbash") {
    const bash = await resolveBashForTerminal();
    if (bash) {
      // --login 加载 Git Bash profile，得到彩色提示符；env 透传 process.env
      // 两档都要键表：cycle 靠 menu-complete 换掉出厂 complete，list 靠 show-all-if-ambiguous 提前铺清单
      return {
        file: bash,
        args: ["--login"],
        env: {
          INPUTRC: ensureBashInputrc(path.join(app.getPath("userData"), "terminal"), tabCompletion),
        },
      };
    }
    return powershell("\r\n\x1b[33m[PiDesk] 未找到 Git Bash，已回退到 PowerShell\x1b[0m\r\n\r\n");
  }
  return powershell();
}

/** 新建终端并返回实例 id 与 PTY 配置；cwd 不存在时回落到用户主目录。 */
export async function createTerminal(cwd?: string): Promise<TerminalCreateResult> {
  const id = `term-${++terminalSeq}`;
  const windowsPty = resolveTerminalWindowsPty(process.platform, os.release());
  const shell = await resolveShell();
  const workdir = cwd && fs.existsSync(cwd) ? cwd : os.homedir();
  // 回退提示要在 pty 数据之前送达，否则用户看不到开头的那行说明
  if (shell.fallbackNotice) {
    push({ id, type: "data", payload: shell.fallbackNotice });
  }
  const pty = spawn(shell.file, shell.args, {
    name: "xterm-256color",
    ...INITIAL_TERMINAL_SIZE,
    useConpty: windowsPty?.backend === "conpty",
    cwd: workdir,
    env: { ...(process.env as Record<string, string>), ...shell.env },
  });
  const entry: TerminalEntry = { pty, outBuf: "", flushTimer: null };
  pty.onData((data) => {
    entry.outBuf += data;
    if (entry.flushTimer === null) {
      entry.flushTimer = setTimeout(() => {
        entry.flushTimer = null;
        flushTerminalOutput(id, entry);
      }, OUTPUT_BATCH_MS);
    }
  });
  pty.onExit(({ exitCode }) => {
    flushTerminalOutput(id, entry);
    terminals.delete(id);
    push({ id, type: "exit", payload: exitCode });
  });
  terminals.set(id, entry);
  return { id, windowsPty };
}

export function writeTerminal(id: string, data: string): void {
  terminals.get(id)?.pty.write(data);
}

export function resizeTerminal(id: string, cols: number, rows: number): void {
  const entry = terminals.get(id);
  if (!entry) return;
  entry.pty.resize(cols, rows);
}

export function disposeTerminal(id: string): void {
  const entry = terminals.get(id);
  if (!entry) return;
  terminals.delete(id);
  flushTerminalOutput(id, entry);
  try {
    entry.pty.kill();
  } catch {
    // 进程已退出时忽略
  }
}

/** 关闭询问使用的存活终端数，不包含已退出的页签。 */
export function liveTerminalCount(): number {
  return terminals.size;
}

/** 应用退出时回收所有 pty（index.ts will-quit 调用）。 */
export function disposeAllTerminals(): void {
  for (const id of [...terminals.keys()]) {
    disposeTerminal(id);
  }
}

export function registerTerminalLifecycle(): void {
  app.on("will-quit", () => {
    disposeAllTerminals();
  });
}
