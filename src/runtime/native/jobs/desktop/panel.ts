/** Session-bound resident PiBash panel. The SDK owns the pipe, slot retries and frame clock. */
import type { ExtensionContext } from "@earendil-works/pi-coding-agent";
import type {
  DesktopViewClient,
  LiveViewSession,
  SlotRegisterFailure,
  SlotSupervisor,
  SuperviseSlotOptions,
  ViewFrameScheduler,
  ViewFrameSchedulerOptions,
  ViewOpenFailureCode,
  ViewSessionEvent,
} from "../../desktop.js";
import * as sdk from "../../desktop.js";
import type { Job, JobRegistry } from "../core/jobs.js";
import {
  applyWorkspaceValue,
  BASH_PANEL_ID,
  BASH_WORKSPACE_ID,
  type BashPanelFrame,
  type BashPanelState,
  isBashWorkspaceJob,
  newBashPanelState,
  renderBashUpgrade,
  renderBashWorkspace,
  stopActionId,
  validateWorkspaceValue,
} from "./projection.js";

export interface BashDesktopPorts {
  acquire: () => DesktopViewClient | null;
  release: () => void;
  supervise: (options: SuperviseSlotOptions<LiveViewSession>) => SlotSupervisor<LiveViewSession>;
  openPanel: typeof sdk.openPanelResult;
  contributionKey: typeof sdk.resolveContributionKey;
  supportsWorkspace: (client: DesktopViewClient) => boolean;
  createFrames: (options: ViewFrameSchedulerOptions) => ViewFrameScheduler;
}

const defaultPorts: BashDesktopPorts = {
  acquire: sdk.acquireProcessViewClient,
  release: sdk.releaseProcessViewClient,
  supervise: sdk.superviseSlot,
  openPanel: sdk.openPanelResult,
  contributionKey: sdk.resolveContributionKey,
  supportsWorkspace: (client) => sdk.supportsBashWorkspace(client),
  createFrames: sdk.createViewFrameScheduler,
};

interface LiveBinding {
  session?: LiveViewSession;
  abort: AbortController;
  frames?: ViewFrameScheduler;
  timer?: ReturnType<typeof setInterval>;
  unsubscribeRegistry?: () => void;
  rings: Map<string, { job: Job; unsubscribe: () => void }>;
  advertisedStopId?: string;
}

interface PanelBinding {
  ctx?: Pick<ExtensionContext, "sessionManager">;
  rootSessionId: string;
  hostSessionId: string;
  client?: DesktopViewClient;
  abort: AbortController;
  state: BashPanelState;
  supervisor?: SlotSupervisor<LiveViewSession>;
  live?: LiveBinding;
  openingFrame?: { session: LiveViewSession; frame: BashPanelFrame };
}

function slotFailure(code: ViewOpenFailureCode): SlotRegisterFailure {
  switch (code) {
    case "no-host":
      return "no-host";
    case "placement":
      return "unsupported";
    case "invalid":
    case "aborted":
      return "invalid";
    case "handshake-timeout":
      return "timeout";
    case "transport":
      return "transport";
    default:
      return "refused";
  }
}

/** Cancellable and bounded; this observer never alters job status. */
function observeExit(
  exited: Job["exited"],
  signal: AbortSignal,
): Promise<"exited" | "timeout" | "cancelled"> {
  return new Promise((resolve) => {
    let done = false;
    const finish = (result: "exited" | "timeout" | "cancelled") => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      signal.removeEventListener("abort", onAbort);
      resolve(result);
    };
    const onAbort = () => finish("cancelled");
    const timer = setTimeout(() => finish("timeout"), 5_000);
    timer.unref?.();
    signal.addEventListener("abort", onAbort, { once: true });
    if (signal.aborted) onAbort();
    void exited.then(() => finish("exited"));
  });
}

export class BashDesktopPanel {
  private binding?: PanelBinding;

  constructor(
    private readonly registry: Pick<JobRegistry, "list" | "get" | "kill" | "onEvent">,
    private readonly ports: BashDesktopPorts = defaultPorts,
  ) {}

  /** Only the independent session_start handler calls this; activation allocates no resources. */
  start(ctx: Pick<ExtensionContext, "sessionManager">): void {
    this.stop();
    const client = this.ports.acquire();
    if (!client) return;
    const rootSessionId = ctx.sessionManager.getSessionId();
    const hostSessionId = client.env.sessionId;
    // Persisted pi session identity and Host runtime identity are deliberately distinct.
    if (!rootSessionId || !hostSessionId || client.env.role === "worker") {
      this.ports.release();
      return;
    }
    const binding: PanelBinding = {
      ctx,
      rootSessionId,
      hostSessionId,
      client,
      abort: new AbortController(),
      state: newBashPanelState(),
    };
    this.binding = binding;
    binding.supervisor = this.ports.supervise({
      client,
      leaseKey: "pi-bash-jobs:panel",
      getSession: (session) => session,
      register: async (desktop) => {
        this.clearLive(binding);
        if (!this.isCurrent(binding)) return { ok: false, reason: "invalid" };
        if (!(await desktop.ensureConnected())) return { ok: false, reason: "no-host" };
        if (!this.isCurrent(binding)) return { ok: false, reason: "invalid" };
        const frame = this.project(binding);
        const result = await this.ports.openPanel(desktop, {
          panelId: BASH_PANEL_ID,
          title: "PiBash",
          contributionKey: this.ports.contributionKey(BASH_PANEL_ID),
          root: frame.root,
          actions: frame.actions,
          signal: binding.abort.signal,
          onEvent: (event, session) => this.onEvent(binding, session, event),
        });
        if (!result.ok) return { ok: false, reason: slotFailure(result.code) };
        if (!this.isCurrent(binding)) {
          result.session.close();
          return { ok: false, reason: "invalid" };
        }
        binding.openingFrame = { session: result.session, frame };
        return { ok: true, handle: result.session };
      },
      onRegistered: (session) => this.activateLive(binding, session),
      onStatusChange: (snapshot) => {
        if (snapshot.status !== "registered") this.clearLive(binding);
      },
    });
    void binding.supervisor.ensure().catch((error) => this.warn(error));
  }

  /** Panel teardown never stops a process or clears the registry. */
  stop(): void {
    const binding = this.binding;
    if (!binding) return;
    this.binding = undefined;
    this.clearLive(binding);
    binding.abort.abort();
    binding.supervisor?.stop();
    binding.supervisor = undefined;
    binding.openingFrame = undefined;
    binding.ctx = undefined;
    binding.client = undefined;
    this.ports.release();
  }

  private isCurrent(binding: PanelBinding): boolean {
    return (
      this.binding === binding &&
      !binding.abort.signal.aborted &&
      binding.ctx?.sessionManager.getSessionId() === binding.rootSessionId &&
      binding.client?.env.sessionId === binding.hostSessionId &&
      binding.client.env.role !== "worker"
    );
  }

  private isLive(binding: PanelBinding, live: LiveBinding): boolean {
    return (
      this.isCurrent(binding) &&
      binding.live === live &&
      !live.abort.signal.aborted &&
      live.session !== undefined &&
      binding.supervisor?.handle === live.session
    );
  }

  private clearLive(binding: PanelBinding): void {
    const live = binding.live;
    binding.live = undefined;
    binding.state.visibleIds.clear();
    if (binding.state.stoppingJobId)
      binding.state.notice = "先前已请求停止；连接已变化，请查看作业实际状态。";
    binding.state.stoppingJobId = undefined;
    if (!live) return;
    live.abort.abort();
    live.frames?.stop();
    live.frames = undefined;
    if (live.timer !== undefined) clearInterval(live.timer);
    live.timer = undefined;
    live.unsubscribeRegistry?.();
    live.unsubscribeRegistry = undefined;
    for (const entry of live.rings.values()) entry.unsubscribe();
    live.rings.clear();
    live.session = undefined;
    live.advertisedStopId = undefined;
  }

  private activateLive(binding: PanelBinding, session: LiveViewSession): void {
    if (!this.isCurrent(binding)) {
      session.close();
      return;
    }
    if (binding.live?.session === session) return;
    const initialFrame =
      binding.openingFrame?.session === session ? binding.openingFrame.frame : undefined;
    binding.openingFrame = undefined;
    this.clearLive(binding);
    const live: LiveBinding = { session, abort: new AbortController(), rings: new Map() };
    binding.live = live;
    live.frames = this.ports.createFrames({
      intervalMs: 250,
      setTimer: (handler, ms) => {
        const timer = setTimeout(handler, ms);
        timer.unref?.();
        return timer;
      },
      clearTimer: (timer) => clearTimeout(timer as ReturnType<typeof setTimeout>),
      send: () => {
        if (!this.isLive(binding, live)) {
          this.clearIfStale(binding, live);
          return;
        }
        this.reconcileRings(binding, live);
        const frame = this.project(binding);
        live.session?.update(frame);
        live.advertisedStopId =
          frame.root.type === "bash-workspace" ? frame.root.stopActionId : undefined;
      },
    });
    // Only the frame actually sent by open() may authorize events before the first update.
    if (initialFrame?.root.type === "bash-workspace") {
      binding.state.visibleIds = new Set(initialFrame.root.jobs.map((job) => job.id));
      live.advertisedStopId = initialFrame.root.stopActionId;
    }
    if (this.ports.supportsWorkspace(binding.client!)) {
      live.unsubscribeRegistry = this.registry.onEvent(() => {
        if (!this.isLive(binding, live)) {
          this.clearIfStale(binding, live);
          return;
        }
        this.reconcileRings(binding, live);
        live.frames?.markDirty();
      });
      this.reconcileRings(binding, live);
      // pending(), detach and remove do not all emit events. Sampling only marks the SDK dirty.
      live.timer = setInterval(() => {
        if (!this.isLive(binding, live)) {
          this.clearIfStale(binding, live);
          return;
        }
        this.reconcileRings(binding, live);
        live.frames?.markDirty();
      }, 1_000);
      live.timer.unref?.();
    }
    live.frames.markDirty();
  }

  private clearIfStale(binding: PanelBinding, live: LiveBinding): void {
    if (binding.live !== live) return;
    if (!this.isCurrent(binding) && this.binding === binding) this.stop();
    else this.clearLive(binding);
  }

  private reconcileRings(binding: PanelBinding, live: LiveBinding): void {
    const jobs = this.registry.list().filter(isBashWorkspaceJob);
    const current = new Map(jobs.map((job) => [job.id, job]));
    for (const [id, entry] of live.rings) {
      if (current.get(id) !== entry.job) {
        entry.unsubscribe();
        live.rings.delete(id);
      }
    }
    for (const job of jobs)
      if (!live.rings.has(job.id)) {
        const unsubscribe = job.ring.onCommit(() => {
          if (this.isLive(binding, live)) live.frames?.markDirty();
        });
        live.rings.set(job.id, { job, unsubscribe });
      }
  }

  private project(binding: PanelBinding): BashPanelFrame {
    const client = binding.client!;
    return this.ports.supportsWorkspace(client)
      ? renderBashWorkspace(this.registry.list(), binding.state, client.limits)
      : renderBashUpgrade(binding.state, client.limits);
  }

  private onEvent(binding: PanelBinding, session: LiveViewSession, event: ViewSessionEvent): void {
    const live = binding.live;
    if (!live || live.session !== session || !this.isLive(binding, live)) return;
    if (event.type === "error") {
      this.warn(event.error);
      return;
    }
    if (!this.ports.supportsWorkspace(binding.client!)) return;
    if (event.type === "change") {
      if (
        event.nodeId !== BASH_WORKSPACE_ID ||
        !validateWorkspaceValue(event.value, binding.state, binding.client!.limits.maxStringBytes)
      )
        return;
      applyWorkspaceValue(event.value, binding.state);
      live.advertisedStopId = undefined;
      live.frames?.markDirty();
    } else if (event.type === "action") {
      const state = binding.state;
      const id = state.selectedId;
      if (
        !id ||
        !state.visibleIds.has(id) ||
        state.stoppingJobId ||
        event.actionId !== stopActionId(id) ||
        live.advertisedStopId !== event.actionId
      )
        return;
      const job = this.registry.get(id);
      if (job?.status !== "running") return;
      void this.stopJob(binding, live, job);
    }
  }

  private async stopJob(binding: PanelBinding, live: LiveBinding, job: Job): Promise<void> {
    const state = binding.state;
    // Claim synchronously: a second confirmed event cannot race the first kill/exit observer.
    state.stoppingJobId = job.id;
    state.notice = "已请求停止，正在等待进程真实退出。";
    live.frames?.markDirty();
    try {
      if (!this.registry.kill(job.id, "user")) {
        if (this.isLive(binding, live)) state.notice = "未能请求停止；请查看作业的实际状态。";
        return;
      }
      const result = await observeExit(job.exited, live.abort.signal);
      if (!this.isLive(binding, live)) return;
      if (result === "timeout")
        state.notice = "停止请求已发送，但 5 秒内未观察到退出；作业仍按实际状态显示。";
      else if (result === "exited")
        state.notice =
          job.status === "running"
            ? "退出事件与作业状态不一致；请查看实际状态。"
            : "已观察到进程退出。";
    } catch (error) {
      if (this.isLive(binding, live))
        state.notice = `停止请求失败：${error instanceof Error ? error.message : String(error)}`;
    } finally {
      if (this.isLive(binding, live)) {
        state.stoppingJobId = undefined;
        live.frames?.markDirty();
      }
    }
  }

  private warn(error: unknown): void {
    console.warn("[pi-bash-jobs] Desktop panel:", error);
  }
}
