import type { TerminalPushMessage, TerminalWindowsPty } from "../../shared/ipc";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";
import { TerminalHistory, type TerminalReplay } from "./terminalHistory";
import { type TerminalViewport, TerminalViewports } from "./terminalViewports";

const histories = new Map<string, TerminalHistory>();
const windowsPtys = new Map<string, TerminalWindowsPty>();

function historyFor(id: string): TerminalHistory {
  let history = histories.get(id);
  if (!history) {
    history = new TerminalHistory();
    histories.set(id, history);
  }
  return history;
}

const dataListeners = new Map<string, Set<(chunk: string) => void>>();
const exitListeners = new Map<string, Set<(exitCode: number) => void>>();
const viewports = new Map<string, TerminalViewports>();
let bound = false;

function ensureBound(): void {
  const api = pideskApi();
  if (bound || !api) return;
  bound = true;
  api.terminal.onOutput((message: TerminalPushMessage) => {
    const { id, type, payload } = message;
    if (type === "data" && typeof payload === "string") {
      historyFor(id).append(payload);
      for (const listener of dataListeners.get(id) ?? []) listener(payload);
    } else if (type === "exit") {
      for (const listener of exitListeners.get(id) ?? []) listener(Number(payload));
      histories.delete(id);
      windowsPtys.delete(id);
      dataListeners.delete(id);
      exitListeners.delete(id);
      viewports.delete(id);
    }
  });
}

/** 底部面板与右侧栏共用的独立终端实例（每 Tab 一个 pty）。 */
export const terminalService = {
  create(cwd?: string): Promise<string | null> {
    const api = pideskApi();
    if (!api) return Promise.resolve(null);
    ensureBound();
    return unwrap(api.terminal.create({ cwd }))
      .then(({ id, windowsPty }) => {
        if (windowsPty) windowsPtys.set(id, windowsPty);
        return id;
      })
      .catch(() => null);
  },
  write(id: string, data: string): void {
    const api = pideskApi();
    api?.terminal.input(id, data).catch(() => {});
  },
  resize(id: string, cols: number, rows: number): void {
    historyFor(id).resize(cols, rows);
    const api = pideskApi();
    api?.terminal.resize(id, cols, rows).catch(() => {});
  },
  dispose(id: string): void {
    const api = pideskApi();
    histories.delete(id);
    windowsPtys.delete(id);
    dataListeners.delete(id);
    exitListeners.delete(id);
    viewports.delete(id);
    api?.terminal.dispose(id).catch(() => {});
  },
  /** 挂载共享终端视图；dispose 仅注销显示位置，不销毁 pty 或输出缓冲。 */
  connectViewport(id: string, apply: (cols: number, rows: number) => void): TerminalViewport {
    let coordinator = viewports.get(id);
    if (!coordinator) {
      coordinator = new TerminalViewports((cols, rows) => terminalService.resize(id, cols, rows));
      viewports.set(id, coordinator);
    }
    return coordinator.connect(apply);
  },
  /** 订阅指定实例的数据 chunk。 */
  subscribeData(id: string, callback: (chunk: string) => void): () => void {
    ensureBound();
    let listeners = dataListeners.get(id);
    if (!listeners) {
      listeners = new Set();
      dataListeners.set(id, listeners);
    }
    listeners.add(callback);
    return () => listeners.delete(callback);
  },
  /** 订阅指定实例的退出事件（关闭确认等场景）。 */
  subscribeExit(id: string, callback: (exitCode: number) => void): () => void {
    ensureBound();
    let listeners = exitListeners.get(id);
    if (!listeners) {
      listeners = new Set();
      exitListeners.set(id, listeners);
    }
    listeners.add(callback);
    return () => listeners.delete(callback);
  },
  /** 指定实例保留的原始输出；视图恢复应使用包含尺寸变化的 getReplay。 */
  peekBacklog(id: string): string {
    ensureBound();
    return historyFor(id)
      .snapshot()
      .events.filter((event) => event.type === "data")
      .map((event) => event.data)
      .join("");
  },
  /** 回放包含原始字符网格，不能在当前面板尺寸下重放全部控制序列。 */
  getReplay(id: string): TerminalReplay {
    ensureBound();
    return historyFor(id).snapshot();
  },
  /** 同一实例的所有显示位置使用主进程确认的 Windows PTY 配置。 */
  getWindowsPty(id: string): TerminalWindowsPty | undefined {
    return windowsPtys.get(id);
  },
};
