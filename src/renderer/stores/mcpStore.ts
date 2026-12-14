import { useSyncExternalStore } from "react";
import type { McpProbeResult, McpReloadResult } from "../../shared/ipc";
import { mcpService } from "../services/mcpService";

/**
 * MCP 面板的跨页持久状态（docs/design/40 MCP优化方案 1）：
 * 探测最长 60 秒，切页（中央区按页条件渲染）不应丢快照；dirty 横幅同理——
 * 「改了配置待重载」的提醒一旦消失，用户可能忘记重载会话。
 * 探测中的开始时间一并保留，返回页面后已等待秒数从真实起点续算。
 */
export interface McpPagePersistentState {
  probe: McpProbeResult | null;
  /** 本次探测使用的项目 cwd（null = 主进程默认目录）；换项目后快照即失效。 */
  probeCwd: string | null;
  probing: boolean;
  probingStartedAt: number | null;
  probeError: string | null;
  /** 配置已变更待重载活跃会话。 */
  dirty: boolean;
}

const initialState: McpPagePersistentState = {
  probe: null,
  probeCwd: null,
  probing: false,
  probingStartedAt: null,
  probeError: null,
  dirty: false,
};

let state: McpPagePersistentState = initialState;
let configRevision = 0;
const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of listeners) listener();
}

export const mcpStore = {
  get(): McpPagePersistentState {
    return state;
  },
  /** 浅合并更新；跨页保留的状态都经此写入。 */
  set(partial: Partial<McpPagePersistentState>): void {
    state = { ...state, ...partial };
    emit();
  },
  /** 修改会影响同名项目覆盖关系。保留其他服务的快照，等用户下次主动探测。 */
  configChanged(...names: string[]): void {
    configRevision++;
    const servers = state.probe?.servers.filter((report) => !names.includes(report.name));
    mcpStore.set({
      dirty: true,
      probeError: null,
      probe: state.probe && servers?.length ? { ...state.probe, servers, errors: [] } : null,
    });
  },
  /** 重载期间再次保存的配置仍需用户重新应用。 */
  async reloadSessions(): Promise<McpReloadResult> {
    const revision = configRevision;
    const result = await mcpService.reloadSessions();
    if (revision === configRevision && !result.failures.length) mcpStore.set({ dirty: false });
    return result;
  },
  /** 只有探测按钮调用。跨页共用进行中标记，旧请求结束前不复用主进程的同目录探测。 */
  async runProbe(cwd: string | null): Promise<boolean> {
    if (state.probing) return false;
    const revision = configRevision;
    mcpStore.set({
      probing: true,
      probingStartedAt: Date.now(),
      probe: state.probeCwd === cwd ? state.probe : null,
      probeError: null,
      probeCwd: cwd,
    });
    try {
      const probe = await mcpService.probe(cwd);
      if (revision !== configRevision) return false;
      mcpStore.set({ probe });
      return true;
    } catch (err) {
      if (revision === configRevision) {
        mcpStore.set({ probeError: err instanceof Error ? err.message : String(err) });
      }
      return false;
    } finally {
      mcpStore.set({ probing: false, probingStartedAt: null });
    }
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
};

/** 订阅 MCP 面板跨页状态（McpPage 挂载即复用，切页不丢）。 */
export function useMcpPageState(): McpPagePersistentState {
  return useSyncExternalStore(mcpStore.subscribe, mcpStore.get);
}
