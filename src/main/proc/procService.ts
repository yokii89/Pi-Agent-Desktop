import type {
  ManagedProcess,
  ProcDetail,
  ProcPushMessage,
  ProcStopAllResult,
  ProcStopResult,
  SessionId,
} from "../../shared/ipc";
import { PROC_IPC } from "../../shared/ipc";
import { setBackgroundJobProbe } from "../session/backgroundJobs";
import {
  loadProcRegistry,
  type PersistedIgnored,
  type PersistedProc,
  procIdentity,
  saveProcRegistry,
} from "../settings/procRegistryStore";
import { getMainWindow } from "../window/createMainWindow";
import { resolveJobInfo } from "./jobLogs";
import { readProcessDetail } from "./processDetail";
import {
  enumerateProcesses,
  getProcessSnapshot,
  isPidReuse,
  killManagedProcess,
  killManagedProcessesSync,
  queryProcess,
} from "./processKill";
import { ProcessRegistry } from "./processRegistry";
import {
  type EnumerateProcesses,
  type ProcessSnapshot,
  type ProcessSnapshotRow,
  ProcessWatcher,
  WATCH_TIMING,
} from "./processWatch";

/** 认领待收养项时可复用的快照最大年龄：启动收养刚枚举过一次，不必再来一次。 */
const CLAIM_SNAPSHOT_MAX_AGE_MS = 15_000;
/** 登记变化频繁，整份 JSON 重写跟推送一样合批。 */
const PERSIST_DEBOUNCE_MS = 1_500;
/** managed-processes.json 的当前版本。 */
const PERSIST_FILE_VERSION = 1;

/**
 * 后台进程域编排：登记表 + bash 边界监听 + 合批 push + 跨重启收养（docs/design/133）。
 * 不改 SessionPushMessage；推送走独立通道 `pidesk:proc:changed`。
 */
class ProcService {
  readonly registry = new ProcessRegistry({
    onChange: (sessionId) => {
      // abandonAll 也会触发变更；最终快照写完后不能用清空的登记表覆盖它。
      if (this.quitMode) return;
      this.schedulePush(sessionId);
      this.schedulePersist();
    },
  });

  private watcher: ProcessWatcher;
  private enumerate: EnumerateProcesses;
  private pushTimers = new Map<SessionId, ReturnType<typeof setTimeout>>();
  private quitMode?: "kill" | "keep";
  /** 上次非正常退出的残留提示（§5.4 P0）；消费一次后清空。 */
  private residualNotice = false;
  /** 会话 JSONL 锚点：SessionId 每次启动都换，落盘与重启收养只认 sessionFile。 */
  private readonly sessionFiles = new Map<SessionId, string>();
  /** 上次运行留下、还没被同名会话认领的登记项（认领时才进桶，避免幽灵行）。 */
  private pendingAdopt: PersistedProc[] = [];
  private startupSnapshot?: Promise<ProcessSnapshot | null>;
  /** 同一 JSONL 可能在系统枚举期间关闭再重开；只能由最后一次仍有效的请求认领。 */
  private readonly claims = new Map<string, { sessionId: SessionId }>();
  /** 用户点过「忽略」的进程，跨重启保持忽略；启动收养时按存活收敛。 */
  private ignoredMap = new Map<string, PersistedIgnored>();
  private persistTimer: ReturnType<typeof setTimeout> | null = null;

  constructor(enumerate: EnumerateProcesses = enumerateProcesses) {
    this.enumerate = enumerate;
    // 会话空闲回收（docs/design/138 §3.4）：后台还有活着的登记项时，该会话正在等命令回执，
    // 不属于"无用进程"。注入而不是反向 import session 模块：procService → session 已有依赖，
    // 反向再 import 会成环（见 backgroundJobs.ts 文件头）
    setBackgroundJobProbe((sessionId) => this.hasBackgroundWork(sessionId));
    this.watcher = new ProcessWatcher({
      enumerate,
      register: (input) => {
        this.registry.register(input);
      },
      markExited: (pid, sessionId) => {
        for (const proc of this.registry.listBySession(sessionId)) {
          if (proc.pid === pid && proc.status === "alive") {
            this.registry.setStatus(proc.id, "exited");
          }
        }
      },
    });
  }

  /** piSession 转发 bash tool_execution_start。 */
  noteBashStart(sessionId: SessionId, rootPid: number, toolCallId: string): void {
    void this.watcher.noteBashStart(sessionId, rootPid, toolCallId);
  }

  /** piSession 转发 bash tool_execution_end。 */
  noteBashEnd(sessionId: SessionId, toolCallId?: string, skipped = false): void {
    this.watcher.noteBashEnd(sessionId, toolCallId, skipped);
  }

  list(sessionId: SessionId): ManagedProcess[] {
    return this.registry.listBySession(sessionId);
  }

  listAlive(sessionId: SessionId): ManagedProcess[] {
    return this.registry.listAliveBySession(sessionId);
  }

  /** 按 id 取登记项（outputStart / isJobLogLive 用）。 */
  get(id: string): ManagedProcess | null {
    return this.registry.get(id);
  }

  listAllAlive(): ManagedProcess[] {
    return this.registry.listAllAlive();
  }

  countAlive(sessionId: SessionId): number {
    return this.registry.countAlive(sessionId);
  }

  /** 回收安全检查独立于展示过滤；忽略、尚未认领和未完成探测都不等于进程结束。 */
  async hasBackgroundWork(sessionId: SessionId): Promise<boolean> {
    const snapshot = await this.enumerate();
    if (!snapshot) return true;
    if (this.watcher.hasPotentialBackgroundWork(sessionId, snapshot)) return true;
    const sessionFile = this.sessionFiles.get(sessionId);
    const candidates = [
      ...this.registry
        .listBySession(sessionId)
        .filter((proc) => proc.status === "alive" || proc.status === "ignored"),
      ...this.pendingAdopt.filter((proc) => proc.sessionFile === sessionFile),
      ...[...this.ignoredMap.values()].filter((proc) => proc.sessionFile === sessionFile),
    ];
    return candidates.some((proc) => {
      const row = snapshot.get(proc.pid);
      // 命令行能被进程自己改写；只能凭创建时间证明 PID 已复用，未知时仍保护。
      return (
        row !== undefined &&
        (!proc.startedAt || !row.startedAt || Math.abs(proc.startedAt - row.startedAt) <= 2000)
      );
    });
  }

  /**
   * 存活复核（§5.2）：agent 自杀 / 进程消失后标 exited。
   * 复核窗只覆盖登记后 15s，长期存活项靠 list / 浮窗打开时 lazy 校验。
   */
  async revalidate(sessionId: SessionId): Promise<ManagedProcess[]> {
    const alive = this.registry.listAliveBySession(sessionId);
    if (alive.length > 0) {
      const snapshot = await this.enumerate();
      if (snapshot) {
        for (const proc of alive) {
          const row = snapshot.get(proc.pid);
          if (!row) {
            this.registry.setStatus(proc.id, "exited");
            continue;
          }
          // PID 复用：创建时间漂移过大视为已消失
          if (proc.startedAt && row.startedAt && Math.abs(proc.startedAt - row.startedAt) > 2000) {
            this.registry.setStatus(proc.id, "exited");
          }
        }
      }
    }
    return this.registry.listBySession(sessionId);
  }

  async stop(id: string): Promise<ProcStopResult> {
    const proc = this.registry.get(id);
    if (!proc) return { stillAlive: false, message: "进程已不存在" };
    if (proc.status === "ignored") return { stillAlive: false, message: "已忽略" };
    const result = await killManagedProcess(proc);
    if (!result.stillAlive) {
      // 「进程已变化，未终止」= PID 复用拒杀；「进程已退出」= 已消失；其余 = 真 kill
      const status =
        result.message === "进程已变化，未终止" || result.message === "进程已退出"
          ? "exited"
          : "killed";
      this.registry.setStatus(id, status);
    }
    return result;
  }

  ignore(id: string): ManagedProcess | null {
    const proc = this.registry.get(id);
    const sessionFile = proc ? this.sessionFiles.get(proc.sessionId) : undefined;
    if (proc && sessionFile) {
      // 忽略要跨重启有效：桶里的行会随 clearSession 消失，键先记到独立表
      const key = procIdentity(sessionFile, proc.pid, proc.startedAt);
      this.ignoredMap.set(key, {
        sessionFile,
        pid: proc.pid,
        commandLine: proc.commandLine,
        startedAt: proc.startedAt,
      });
    }
    return this.registry.setStatus(id, "ignored");
  }

  /** 进程详情（子树 / 端口 / 内存）；只接受属于该 session 的登记 id。 */
  async detail(sessionId: SessionId, id: string): Promise<ProcDetail> {
    const proc = this.registry.get(id);
    if (!proc || proc.sessionId !== sessionId) throw new Error("进程登记项不存在");
    const detail = await readProcessDetail(proc);
    // 方案 B：job 档日志可用性随详情轮询带回，渲染层据此决定是否开实时跟随
    detail.jobLogAvailable = resolveJobInfo(proc) !== null;
    return detail;
  }

  /**
   * 登记项对应的作业是否仍在 running / orphaned（tail 的 ended 判定用）；
   * 登记项不存在返回 null——tail 不能据此误判结束。
   */
  isJobLogLive(id: string): boolean | null {
    const proc = this.registry.get(id);
    if (!proc) return null;
    return resolveJobInfo(proc)?.live ?? null;
  }

  async stopAll(sessionId: SessionId): Promise<ProcStopAllResult> {
    const alive = this.registry.listAliveBySession(sessionId);
    let stopped = 0;
    for (const proc of alive) {
      const result = await this.stop(proc.id);
      if (!result.stillAlive) stopped += 1;
    }
    return { stopped };
  }

  /** 实例退出时只取消未决的 Bash 探测和认领，不清除已登记的后台服务。 */
  noteSessionDisposed(sessionId: SessionId): void {
    this.watcher.cancelSession(sessionId);
    const file = this.sessionFiles.get(sessionId);
    if (file && this.claims.get(file)?.sessionId === sessionId) this.claims.delete(file);
  }

  /** 会话登记清理（stopAll 之后或用户要求清空）；是否 kill 由调用方先决定。 */
  clearSession(sessionId: SessionId): void {
    this.noteSessionDisposed(sessionId);
    this.registry.clearSession(sessionId);
    const timer = this.pushTimers.get(sessionId);
    if (timer) {
      clearTimeout(timer);
      this.pushTimers.delete(sessionId);
    }
    this.push(sessionId, []);
  }

  /**
   * piSession 启动 / 重开：记住 JSONL 锚点，并把上次留下的同 sessionFile 登记项认领回来。
   * 认领时才进桶——行要能被 5s 对账与详情轮询纠错，挂在一个没有会话的桶里没有意义。
   */
  noteSessionFile(sessionId: SessionId, sessionFile: string | null): void {
    if (!sessionFile || this.quitMode) return;
    this.sessionFiles.set(sessionId, sessionFile);
    if (this.registry.listAliveBySession(sessionId).length) this.schedulePersist();
    void this.claimPending(sessionId, sessionFile);
  }

  /** 启动时异步核验磁盘记录，先打开会话也要等这次枚举确认身份才能认领。 */
  async adoptSurvivors(): Promise<void> {
    const file = loadProcRegistry();
    this.ignoredMap = new Map(
      file.ignored.map((item) => [procIdentity(item.sessionFile, item.pid, item.startedAt), item]),
    );
    if (file.entries.length === 0) return;
    // 首屏恢复和退出都不等 PowerShell。先保留线索供认领、空闲保护与退出写盘，
    // 只有快照核验通过才允许进入实际登记表。
    this.pendingAdopt = file.entries.filter(
      (entry) => !this.ignoredMap.has(procIdentity(entry.sessionFile, entry.pid, entry.startedAt)),
    );
    this.startupSnapshot = this.enumerate();
    const snapshot = await this.startupSnapshot;
    this.startupSnapshot = undefined;
    if (!snapshot || this.quitMode) return;
    // 忽略项也按存活收敛：进程已经没了还留着键，等于给未来同 pid 的进程发免死金牌
    for (const [key, item] of [...this.ignoredMap]) {
      const row = snapshot.get(item.pid);
      if (!row || isPidReuse(item, row)) this.ignoredMap.delete(key);
    }
    this.pendingAdopt = this.pendingAdopt.filter((entry) => {
      const row = snapshot.get(entry.pid);
      return !!row && !isPidReuse(entry, row);
    });
    this.persist();
  }

  private async claimPending(sessionId: SessionId, sessionFile: string): Promise<void> {
    if (!this.pendingAdopt.some((entry) => entry.sessionFile === sessionFile)) return;
    const claim = { sessionId };
    this.claims.set(sessionFile, claim);
    const snapshot = await (this.startupSnapshot ?? getProcessSnapshot(CLAIM_SNAPSHOT_MAX_AGE_MS));
    if (this.claims.get(sessionFile) !== claim) return;
    this.claims.delete(sessionFile);
    if (!snapshot || this.sessionFiles.get(sessionId) !== sessionFile) return;
    const take = this.pendingAdopt.filter((entry) => entry.sessionFile === sessionFile);
    this.pendingAdopt = this.pendingAdopt.filter((entry) => entry.sessionFile !== sessionFile);
    for (const entry of take) {
      const row = snapshot.get(entry.pid);
      if (!row || isPidReuse(entry, row)) continue;
      this.registry.register({
        sessionId,
        pid: entry.pid,
        ppid: entry.ppid,
        commandLine: entry.commandLine,
        name: entry.name,
        startedAt: entry.startedAt,
        origin: entry.origin,
      });
    }
  }

  /** 登记变化写盘很频繁，整份 JSON 重写跟推送一样合批一次。 */
  private schedulePersist(): void {
    if (this.persistTimer) return;
    this.persistTimer = setTimeout(() => {
      this.persistTimer = null;
      this.persist();
    }, PERSIST_DEBOUNCE_MS);
    this.persistTimer.unref?.();
  }

  /** 落盘：在世登记项 + 未认领条目 + 忽略键；退出路径走同步版。 */
  private persist(): void {
    const entries: PersistedProc[] = [];
    for (const proc of this.registry.listAllAlive()) {
      const sessionFile = this.sessionFiles.get(proc.sessionId);
      if (!sessionFile) continue;
      entries.push({
        sessionFile,
        pid: proc.pid,
        ppid: proc.ppid,
        name: proc.name,
        commandLine: proc.commandLine,
        startedAt: proc.startedAt,
        registeredAt: proc.registeredAt,
        origin: proc.origin,
      });
    }
    entries.push(...this.pendingAdopt);
    saveProcRegistry({
      version: PERSIST_FILE_VERSION,
      entries,
      ignored: [...this.ignoredMap.values()],
    });
  }

  /** 应用退出：kill 或放弃。两条路都要先把在世项写盘，abandonAll 之后就没有登记表了。 */
  prepareQuit(mode: "kill" | "keep"): number {
    if (this.quitMode) return 0;
    this.quitMode = mode;
    this.claims.clear();
    for (const timer of this.pushTimers.values()) clearTimeout(timer);
    this.pushTimers.clear();
    if (this.persistTimer) {
      clearTimeout(this.persistTimer);
      this.persistTimer = null;
    }
    this.persist();
    if (mode === "keep") {
      this.registry.abandonAll();
      this.watcher.dispose();
      return 0;
    }
    const alive = this.registry.listAllAlive();
    const stopped = killManagedProcessesSync(alive);
    this.watcher.dispose();
    this.registry.abandonAll();
    return stopped;
  }

  isQuitKeep(): boolean {
    return this.quitMode === "keep";
  }

  /** 启动时发现上次非正常退出（§5.4 P0）。 */
  markResidualNotice(): void {
    this.residualNotice = true;
  }

  /** 消费一次残留提示；无则 false。 */
  consumeResidualNotice(): boolean {
    const hit = this.residualNotice;
    this.residualNotice = false;
    return hit;
  }

  private schedulePush(sessionId: SessionId): void {
    if (this.pushTimers.has(sessionId)) return;
    const timer = setTimeout(() => {
      this.pushTimers.delete(sessionId);
      this.push(sessionId, this.registry.listBySession(sessionId));
    }, WATCH_TIMING.pushBatchMs);
    this.pushTimers.set(sessionId, timer);
  }

  private push(sessionId: SessionId, processes: ManagedProcess[]): void {
    const message: ProcPushMessage = { sessionId, processes };
    getMainWindow()?.webContents.send(PROC_IPC.changed, message);
  }
}

export const procService = new ProcService();

/** 测试可注入枚举实现。 */
export function createProcService(enumerate: EnumerateProcesses): ProcService {
  return new ProcService(enumerate);
}

export type { ProcService };
export { type ProcessSnapshotRow, queryProcess };
