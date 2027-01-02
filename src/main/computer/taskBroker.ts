import { AsyncLocalStorage } from "node:async_hooks";
import { randomUUID } from "node:crypto";
import {
  type ComputerActionStep,
  type ComputerFinish,
  type ComputerReceipt,
  computerId,
  isComputerActionStep,
  isComputerFinish,
} from "../../shared/computer/actions";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionDecision,
  type ComputerCompletionReport,
  type ComputerCompletionReview,
  type ComputerCompletionStage,
  isComputerCompletionDecision,
} from "../../shared/computer/completion";
import {
  isComputerLocator,
  locateComputerElement,
  supportsBackgroundAction,
} from "../../shared/computer/controls";
import { isRecoverableComputerError } from "../../shared/computer/errors";
import type {
  ComputerNativeAction,
  ComputerObservation,
  ComputerTarget,
  ComputerWindow,
} from "../../shared/computer/protocol";
import { observationPoint } from "../../shared/computer/protocol";
import {
  type ComputerPermission,
  type ComputerSelection,
  type ComputerServiceRequest,
  type ComputerServiceResult,
  type ComputerTaskContext,
  type ComputerTaskSnapshot,
  type ComputerTechnique,
  computerPermissionIncludes,
  COMPUTER_TASK_LIMITS as LIMIT,
} from "../../shared/computer/tasks";
import type { SessionActivity, SessionComputerWait } from "../session/sessionActivity";
import { checkComputerCompletion, computerCompletionContent } from "./completion";
import { ComputerCompletionSequence } from "./completionSequence";
import { ComputerTargetRegistry, type ComputerWindowBackend } from "./targetRegistry";
import { ComputerTaskEvidence } from "./taskEvidence";
import { ComputerTaskProgressTracker } from "./taskProgress";

export interface ComputerBackend extends ComputerWindowBackend {
  windows(signal: AbortSignal): Promise<ComputerWindow[]>;
  observe(target: ComputerTarget, signal: AbortSignal): Promise<ComputerObservation>;
  observeControls?(target: ComputerTarget, signal: AbortSignal): Promise<ComputerObservation>;
  stop(): void;
  act?(request: ComputerNativeAction, signal: AbortSignal): Promise<ComputerReceipt>;
  watch?(enabled: boolean): Promise<void>;
}
export interface ComputerOwner {
  token: object;
  idle: boolean;
  vision: boolean;
  modelLabel: string;
  permission: ComputerPermission;
}
/** Host-only identity captured at the physical key-down edge. */
export interface ComputerVoiceBinding {
  sessionId: string;
  token: object;
  taskId: string;
  target: ComputerTarget;
  generation: string;
  title: string;
  interrupted: boolean;
  voiceRevision?: number;
}
interface Task {
  voiceRevision?: number;
  snapshot: ComputerTaskSnapshot;
  token: object;
  target: ComputerTarget;
  window: ComputerWindow;
  capability: ComputerPermission;
  inputId?: string;
  abort: AbortController;
  observation?: ComputerObservation;
  observationAt?: number;
  inFlight: boolean;
  targets: ComputerTargetRegistry;
  windowId: string;
  evidence: ComputerTaskEvidence;
  progress: ComputerTaskProgressTracker;
  finishSummary?: string;
  completionSequence?: ComputerCompletionSequence;
  completionCallId?: string;
  generation: string;
  sequence: number;
  completedSteps: number;
  actions: Map<
    string,
    { signature: string; pending?: Promise<ComputerServiceResult>; receipt?: ComputerReceipt }
  >;
  lastActionAt?: number;
  baseline?: ComputerObservation;
  completion?: {
    review: ComputerCompletionReview;
    previous: ComputerObservation;
    checks: ComputerFinish["checks"];
    expiresAt: number;
  };
}
const sameTarget = (a: ComputerTarget, b: ComputerTarget) =>
  a.pid === b.pid && a.created === b.created && a.hwnd === b.hwnd;

class PausedComputerAction extends Error {
  constructor(readonly receipt: ComputerReceipt) {
    super("COMPUTER_PAUSED");
  }
}

/** One accepted local desktop task, with per-action validation and no automatic replay. */
export class ComputerTaskBroker {
  private execution = new AsyncLocalStorage<SessionComputerWait | undefined>();
  private task?: Task;
  private recent = new Map<string, ComputerTaskSnapshot>();
  private directory?: {
    sessionId: string;
    token: object;
    inputId: string;
    targets: ComputerTargetRegistry;
    abort: AbortController;
    denied?: boolean;
    busy?: boolean;
  };
  private technique: ComputerTechnique = "foreground";
  private resumeWaiters = new Set<() => void>();
  private selection?: {
    sessionId: string;
    token: object;
    at: number;
    windows: Map<string, ComputerWindow>;
    permission: ComputerPermission;
  };
  private listing?: AbortController;
  private selectionSession?: string;
  private selectionTimer?: ReturnType<typeof setTimeout>;
  private revision = 0;
  private closed = false;
  constructor(
    private deps: {
      backend: ComputerBackend;
      owner: (sessionId: string) => Promise<ComputerOwner>;
      currentToken: (sessionId: string) => object | null;
      visible: (sessionId: string) => boolean;
      enabled: () => boolean;
      changed: (snapshot: ComputerTaskSnapshot) => void;
      now?: () => number;
      access: (sessionId: string, token: object) => Promise<ComputerPermission | null>;
      ensureConsent?: (signal: AbortSignal) => Promise<void>;
      toolWait?: (binding: {
        sessionId: string;
        token: object;
        inputId: string;
        callId: string;
      }) => SessionComputerWait | null;
      revokeInput?: (sessionId: string, token: object, inputId: string) => void;
      evidenceRoot?: string;
    },
  ) {}

  private now() {
    return this.deps.now?.() ?? Date.now();
  }
  private available(_sessionId: string): void {
    if (this.closed || !this.deps.enabled()) throw new Error("COMPUTER_UNAVAILABLE");
  }
  private async idleOwner(sessionId: string): Promise<ComputerOwner> {
    this.available(sessionId);
    if (!this.deps.visible(sessionId)) throw new Error("COMPUTER_UNAVAILABLE");
    const token = this.deps.currentToken(sessionId);
    if (!token) throw new Error("COMPUTER_SESSION");
    const owner = await this.deps.owner(sessionId);
    this.available(sessionId);
    if (!this.deps.visible(sessionId)) throw new Error("COMPUTER_UNAVAILABLE");
    if (owner.token !== token || this.deps.currentToken(sessionId) !== token || !owner.idle)
      throw new Error("COMPUTER_SESSION");
    return owner;
  }

  async choices(sessionId: string): Promise<ComputerSelection> {
    if (this.task || this.directory) throw new Error("COMPUTER_BUSY");
    const revision = ++this.revision;
    this.listing?.abort();
    this.selection = undefined;
    clearTimeout(this.selectionTimer);
    this.selectionSession = sessionId;
    const abort = new AbortController();
    this.listing = abort;
    try {
      const owner = await this.idleOwner(sessionId);
      if (revision !== this.revision) throw new Error("COMPUTER_CANCELLED");
      const current = () => {
        this.available(sessionId);
        if (
          abort.signal.aborted ||
          revision !== this.revision ||
          this.task ||
          this.deps.currentToken(sessionId) !== owner.token
        )
          throw new Error("COMPUTER_CANCELLED");
      };
      const windows = await this.deps.backend.windows(abort.signal);
      current();
      // Native enumeration can outlive Runtime tool changes, even without a mode View update.
      const permission = await this.deps.access(sessionId, owner.token).catch(() => null);
      current();
      if (permission !== owner.permission) throw new Error("COMPUTER_PERMISSION");
      const refs = new Map(windows.map((window) => [randomUUID(), window]));
      this.selection = {
        sessionId,
        token: owner.token,
        at: this.now(),
        windows: refs,
        permission: owner.permission,
      };
      this.selectionTimer = setTimeout(
        () => this.invalidate("selection_expired"),
        LIMIT.selectionMs,
      );
      this.selectionTimer.unref?.();
      return {
        choices: [...refs].map(([id, window]) => ({ id, title: window.title })),
        permission: owner.permission,
        foregroundAvailable: owner.vision,
      };
    } catch (error) {
      if (revision === this.revision) this.invalidate("selection_failed");
      throw error;
    } finally {
      if (this.listing === abort) this.listing = undefined;
    }
  }

  async begin(
    sessionId: string,
    choiceId: string,
    technique: ComputerTechnique,
    permission: ComputerPermission,
  ): Promise<ComputerTaskSnapshot> {
    if (
      (technique !== "foreground" && technique !== "background") ||
      (permission !== "read" && permission !== "write")
    )
      throw new Error("COMPUTER_MODE");
    if (technique === "background" && !this.deps.backend.observeControls)
      throw new Error("COMPUTER_MODE");
    const revision = this.revision;
    const selection = this.selection;
    const window = selection?.windows.get(choiceId);
    if (
      !selection ||
      selection.sessionId !== sessionId ||
      !window ||
      this.now() - selection.at > LIMIT.selectionMs
    )
      throw new Error("COMPUTER_SELECTION");
    const owner = await this.idleOwner(sessionId);
    if (technique === "foreground" && !owner.vision) throw new Error("COMPUTER_VISION");
    if (owner.permission !== permission || selection.permission !== permission)
      throw new Error("COMPUTER_PERMISSION");
    if (this.task) throw new Error("COMPUTER_BUSY");
    if (
      revision !== this.revision ||
      selection !== this.selection ||
      selection.token !== owner.token
    )
      throw new Error("COMPUTER_SELECTION");
    this.selection = undefined;
    this.selectionSession = undefined;
    clearTimeout(this.selectionTimer);
    this.technique = technique;
    return this.createTask(sessionId, window, owner, technique, permission);
  }

  private createTask(
    sessionId: string,
    window: ComputerWindow,
    owner: ComputerOwner,
    technique: ComputerTechnique,
    permission: ComputerPermission,
    inputId?: string,
    goal?: string,
  ): ComputerTaskSnapshot {
    if (!computerPermissionIncludes(owner.permission, permission))
      throw new Error("COMPUTER_PERMISSION");
    const snapshot: ComputerTaskSnapshot = {
      id: randomUUID(),
      sessionId,
      title: window.title,
      modelLabel: owner.modelLabel,
      permission,
      technique,
      state: inputId ? "active" : "armed",
      startedAt: this.now(),
      observations: 0,
      steps: [],
      goal:
        typeof goal === "string"
          ? goal.trim().slice(0, COMPUTER_COMPLETION_LIMITS.goal)
          : undefined,
    };
    const targets =
      this.directory?.sessionId === sessionId && this.directory.inputId === inputId
        ? this.directory.targets
        : new ComputerTargetRegistry(this.deps.backend);
    this.task = {
      snapshot,
      token: owner.token,
      target: window.target,
      window: structuredClone(window),
      capability: owner.permission,
      inputId,
      abort: new AbortController(),
      inFlight: false,
      targets,
      windowId: targets.remember(window),
      evidence: new ComputerTaskEvidence(this.deps.evidenceRoot),
      progress: new ComputerTaskProgressTracker(),
      generation: randomUUID(),
      sequence: 0,
      completedSteps: 0,
      actions: new Map(),
    };
    this.emit(this.task);
    return structuredClone(snapshot);
  }

  snapshot(sessionId: string): ComputerTaskSnapshot | null {
    const value =
      this.task?.snapshot.sessionId === sessionId ? this.task.snapshot : this.recent.get(sessionId);
    return value ? structuredClone(value) : null;
  }
  active(): ComputerTaskSnapshot | null {
    return this.task ? structuredClone(this.task.snapshot) : null;
  }
  getTechnique(): ComputerTechnique {
    return this.technique;
  }
  setTechnique(value: ComputerTechnique): void {
    if (value === this.technique) return;
    this.technique = value;
    if (this.task) {
      this.pause("technique_changed");
      this.task.snapshot.technique = value;
      this.emit(this.task);
    }
  }
  pause(reason: string): void {
    const task = this.task;
    if (!task || task.snapshot.state === "paused") return;
    task.snapshot.state = "paused";
    task.snapshot.reason = reason;
    task.progress.invalidate();
    task.progress.doing("thinking");
    task.abort.abort();
    task.observation = undefined;
    task.completion = undefined;
    task.completionSequence = undefined;
    this.deps.backend.stop();
    this.emit(task);
  }
  async resume(sessionId: string): Promise<void> {
    const task = this.task;
    if (!task || task.snapshot.sessionId !== sessionId || task.snapshot.state !== "paused")
      throw new Error("COMPUTER_AUTHORITY");
    const owner = await this.deps.owner(sessionId);
    this.available(sessionId);
    if (
      this.task !== task ||
      this.deps.currentToken(sessionId) !== task.token ||
      owner.token !== task.token
    )
      throw new Error("COMPUTER_AUTHORITY");
    if (this.technique === "foreground" && !owner.vision) throw new Error("COMPUTER_VISION");
    const snapshot = structuredClone(task.snapshot);
    snapshot.state = task.inputId ? "active" : "armed";
    snapshot.reason = undefined;
    const live = await this.deps.access(sessionId, task.token);
    if (this.task !== task || live !== owner.permission) throw new Error("COMPUTER_PERMISSION");
    snapshot.permission = owner.permission;
    snapshot.technique = this.technique;
    this.task = {
      ...task,
      snapshot,
      capability: owner.permission,
      abort: new AbortController(),
      generation: randomUUID(),
      sequence: 0,
      inFlight: false,
      actions: new Map(),
      observation: undefined,
      completion: undefined,
      completionSequence: undefined,
    };
    this.emit(this.task);
    for (const wake of [...this.resumeWaiters]) wake();
  }
  private async waitForResume(
    sessionId: string,
    token: object,
    request: ComputerServiceRequest,
  ): Promise<void> {
    while (this.task?.snapshot.state === "paused") {
      const task = this.task;
      if (
        task.snapshot.sessionId !== sessionId ||
        task.token !== token ||
        task.inputId !== request.inputId
      )
        throw new Error("COMPUTER_BUSY");
      const wait = request.callId
        ? this.deps.toolWait?.({
            sessionId,
            token,
            inputId: request.inputId,
            callId: request.callId,
          })
        : undefined;
      if (!wait || wait.signal.aborted) throw new Error("COMPUTER_PAUSED");
      await new Promise<void>((resolve, reject) => {
        const wake = () => {
          cleanup();
          resolve();
        };
        const cancel = () => {
          cleanup();
          reject(new Error("COMPUTER_AUTHORITY"));
        };
        const cleanup = () => {
          this.resumeWaiters.delete(wake);
          wait.signal.removeEventListener("abort", cancel);
        };
        this.resumeWaiters.add(wake);
        wait.signal.addEventListener("abort", cancel, { once: true });
        if (wait.signal.aborted) cancel();
      });
    }
  }
  holds(sessionId: string): boolean {
    return this.task?.snapshot.sessionId === sessionId || this.directory?.sessionId === sessionId;
  }
  voiceBinding(): ComputerVoiceBinding | undefined {
    const task = this.task;
    if (!task) return undefined;
    try {
      this.available(task.snapshot.sessionId);
    } catch {
      return undefined;
    }
    if (
      this.deps.currentToken(task.snapshot.sessionId) !== task.token ||
      !this.deps.visible(task.snapshot.sessionId) ||
      task.snapshot.state === "paused"
    )
      return undefined;
    return {
      sessionId: task.snapshot.sessionId,
      token: task.token,
      taskId: task.snapshot.id,
      target: { ...task.target },
      generation: task.generation,
      title: task.snapshot.title,
      interrupted: task.snapshot.state !== "armed" || !!task.inputId,
      voiceRevision: task.voiceRevision ?? 0,
    };
  }
  /** Synchronous final check immediately before prompt ingress; switching back cannot revive a lease. */
  voiceMatches(binding: ComputerVoiceBinding): boolean {
    const current = this.voiceBinding();
    return (
      !!current &&
      !current.interrupted &&
      current.sessionId === binding.sessionId &&
      current.token === binding.token &&
      current.taskId === binding.taskId &&
      current.generation === binding.generation &&
      current.voiceRevision === binding.voiceRevision &&
      sameTarget(current.target, binding.target)
    );
  }
  async validateVoice(binding: ComputerVoiceBinding): Promise<boolean> {
    if (!this.voiceMatches(binding)) return false;
    const task = this.task;
    if (!task) return false;
    try {
      const owner = await this.idleOwner(binding.sessionId);
      if (
        owner.permission !== task.capability ||
        !computerPermissionIncludes(owner.permission, task.snapshot.permission)
      )
        return false;
      if (!this.voiceMatches(binding)) return false;
      const windows = await this.deps.backend.windows(task.abort.signal);
      return (
        this.voiceMatches(binding) &&
        windows.some((window) => sameTarget(window.target, binding.target))
      );
    } catch {
      return false;
    }
  }
  viewing(sessionId: string | null): void {
    if (this.task && this.task.snapshot.sessionId !== sessionId)
      this.task.voiceRevision = (this.task.voiceRevision ?? 0) + 1;
    if (this.selectionSession && this.selectionSession !== sessionId && !this.task)
      this.invalidate("selection_changed");
  }

  hasExecutingAction(sessionId: string, token: object): boolean {
    const task = this.task;
    return (
      !!task &&
      task.snapshot.sessionId === sessionId &&
      task.token === token &&
      this.deps.currentToken(sessionId) === token &&
      [...task.actions.values()].some((action) => !!action.pending)
    );
  }
  private async desktopRequest(
    sessionId: string,
    token: object,
    request: Extract<ComputerServiceRequest, { action: "windows" | "selectWindow" }>,
  ): Promise<ComputerServiceResult> {
    const binding = { sessionId, token, inputId: request.inputId, callId: request.callId ?? "" };
    const wait = this.deps.toolWait?.(binding);
    if (this.deps.toolWait && (!wait || wait.signal.aborted)) throw new Error("COMPUTER_AUTHORITY");
    if (this.selectionSession || this.listing) throw new Error("COMPUTER_BUSY");
    if (
      this.task &&
      (this.task.snapshot.sessionId !== sessionId ||
        this.task.token !== token ||
        this.task.inputId !== request.inputId)
    )
      throw new Error("COMPUTER_BUSY");
    if (
      this.directory &&
      (this.directory.sessionId !== sessionId ||
        this.directory.token !== token ||
        this.directory.inputId !== request.inputId)
    )
      throw new Error("COMPUTER_BUSY");
    this.directory ??= {
      sessionId,
      token,
      inputId: request.inputId,
      targets: this.task?.targets ?? new ComputerTargetRegistry(this.deps.backend),
      abort: new AbortController(),
    };
    const directory = this.directory;
    if (directory.denied) throw new Error("COMPUTER_CONSENT");
    if (directory.busy || this.task?.inFlight) throw new Error("COMPUTER_BUSY");
    directory.busy = true;
    const signal = wait
      ? AbortSignal.any([wait.signal, directory.abort.signal])
      : directory.abort.signal;
    const current = () => {
      signal.throwIfAborted();
      if (
        this.closed ||
        this.directory !== directory ||
        this.deps.currentToken(sessionId) !== token
      )
        throw new Error("COMPUTER_AUTHORITY");
      this.available(sessionId);
    };
    let selectedTask: Task | undefined;
    try {
      try {
        await this.deps.ensureConsent?.(signal);
      } catch (error) {
        directory.denied = true;
        throw error;
      }
      current();
      const owner = await this.deps.owner(sessionId);
      current();
      if (owner.token !== token) throw new Error("COMPUTER_AUTHORITY");
      if (request.action === "windows") {
        const result = await directory.targets.list(request.query, request.cursor, signal);
        current();
        return result;
      }
      if (!computerId(request.windowId, 64)) throw new Error("COMPUTER_SELECTION");
      const window = await directory.targets.resolve(request.windowId, signal);
      const windowId = directory.targets.remember(window, request.windowId);
      current();
      const technique = this.technique;
      if (technique === "foreground" && !owner.vision) throw new Error("COMPUTER_VISION");
      const permission = owner.permission;
      const live = await this.deps.access(sessionId, token);
      current();
      if (!computerPermissionIncludes(live, permission)) throw new Error("COMPUTER_PERMISSION");
      let task = this.task;
      if (!task) {
        this.createTask(
          sessionId,
          window,
          owner,
          technique,
          permission,
          request.inputId,
          request.goal,
        );
        task = this.task;
      } else {
        current();
        if (this.task !== task) throw new Error("COMPUTER_AUTHORITY");
        task.observation = undefined;
        task.baseline = undefined;
        task.completion = undefined;
        task.completionSequence = undefined;
        task.target = window.target;
        task.window = structuredClone(window);
        task.snapshot.title = window.title;
        task.snapshot.permission = permission;
        task.snapshot.technique = technique;
        task.capability = owner.permission;
      }
      if (!task) throw new Error("COMPUTER_AUTHORITY");
      selectedTask = task;
      task.windowId = windowId;
      task.progress.doing("observing");
      this.emit(task);
      task.inFlight = true;
      try {
        const observation = await this.observe(task, sessionId, token, request.inputId);
        current();
        return { kind: "observation", ...this.context(task), observation };
      } finally {
        task.inFlight = false;
        if (this.task === task && task.snapshot.state !== "paused") {
          task.progress.doing("thinking");
          this.emit(task);
        }
      }
    } catch (error) {
      if (
        selectedTask &&
        this.task === selectedTask &&
        !isRecoverableComputerError(error instanceof Error ? error.message : "")
      )
        this.pause("unavailable");
      throw error;
    } finally {
      directory.busy = false;
    }
  }

  activity(event: SessionActivity): void {
    if (event.kind === "access") {
      if (!this.task && this.directory?.sessionId === event.sessionId) {
        this.directory.abort.abort();
        this.directory = undefined;
      }
      if (
        this.selectionSession === event.sessionId ||
        this.task?.snapshot.sessionId === event.sessionId
      )
        this.pause("access_changed");
      return;
    }
    if (this.selectionSession === event.sessionId) {
      this.invalidate("input_changed");
    }
    if (
      this.directory?.sessionId === event.sessionId &&
      this.directory.token === event.token &&
      !(event.kind === "accepted" && event.inputId === this.directory.inputId)
    ) {
      this.directory.abort.abort();
      this.directory = undefined;
    }
    const task = this.task;
    if (!task || task.snapshot.sessionId !== event.sessionId || task.token !== event.token) return;
    if (
      event.kind === "input" &&
      event.origin.source === "local" &&
      task.snapshot.state === "armed" &&
      !task.inputId
    ) {
      task.inputId = event.origin.id;
    } else if (
      event.kind === "accepted" &&
      event.inputId === task.inputId &&
      event.disposition === "started"
    ) {
      task.snapshot.state = "active";
      this.emit(task);
    } else {
      this.revoke(event.kind === "input" ? "input_changed" : event.kind);
    }
  }

  async run(
    sessionId: string,
    token: object,
    request: ComputerServiceRequest,
  ): Promise<ComputerServiceResult> {
    let proof: SessionComputerWait | undefined;
    if (request.action !== "cancel" && this.deps.toolWait) {
      const wait = request.callId
        ? this.deps.toolWait({ sessionId, token, inputId: request.inputId, callId: request.callId })
        : null;
      const names = {
        windows: "computer_windows",
        selectWindow: "computer_select_window",
        observe: "computer_observe",
        locate: "computer_locate",
        act: "computer_act",
        finish: "computer_finish",
        completeReview: "computer_finish",
      };
      if (
        !wait ||
        wait.signal.aborted ||
        (wait.toolName && wait.toolName !== names[request.action])
      )
        throw new Error("COMPUTER_AUTHORITY");
      proof = wait;
    }
    try {
      return await this.execution.run(proof, () => this.dispatch(sessionId, token, request));
    } catch (error) {
      const task = this.task;
      if (
        task?.snapshot.sessionId === sessionId &&
        task.token === token &&
        task.inputId === request.inputId
      ) {
        if (task.snapshot.state === "paused") {
          if (!proof || proof.signal.aborted) throw new Error("COMPUTER_PAUSED");
          // Keep the real SDK invocation pending so agent settlement cannot erase Resume.
          // Resumption returns evidence requirements, never replays the interrupted request.
          await this.waitForResume(sessionId, token, request);
          if (proof.signal.aborted) throw new Error("COMPUTER_AUTHORITY");
          this.current(sessionId, token, request.inputId);
          if (!(error instanceof PausedComputerAction))
            throw new Error("COMPUTER_STALE_OBSERVATION");
        }
        if (error instanceof PausedComputerAction && proof && !proof.signal.aborted) {
          const resumed = this.current(sessionId, token, request.inputId);
          resumed.snapshot.lastReceipt = error.receipt;
          this.emit(resumed);
          return {
            kind: "action",
            ...this.context(resumed),
            receipt: error.receipt,
            requiresObservation: true,
          };
        }
      }
      throw error;
    }
  }

  private operationSignal(task: Task): AbortSignal {
    const proof = this.execution.getStore();
    return proof ? AbortSignal.any([task.abort.signal, proof.signal]) : task.abort.signal;
  }

  private async dispatch(
    sessionId: string,
    token: object,
    request: ComputerServiceRequest,
  ): Promise<ComputerServiceResult> {
    if (request.action !== "cancel") await this.waitForResume(sessionId, token, request);
    if (request.action === "windows" || request.action === "selectWindow")
      return this.desktopRequest(sessionId, token, request);
    if (request.action === "cancel") {
      this.deps.revokeInput?.(sessionId, token, request.inputId);
      if (
        this.directory?.sessionId === sessionId &&
        this.directory.token === token &&
        this.directory.inputId === request.inputId
      ) {
        this.directory.abort.abort();
        this.directory = undefined;
        if (!this.task) this.deps.backend.stop();
      }
      if (
        this.task?.snapshot.sessionId === sessionId &&
        this.task.token === token &&
        this.task.inputId === request.inputId
      )
        this.revoke("cancelled");
      return { kind: "cancelled" };
    }
    const task = this.current(sessionId, token, request.inputId);
    await this.authorized(task, sessionId, token, request.inputId);
    if (!task.snapshot.goal && typeof request.goal === "string")
      task.snapshot.goal = request.goal.trim().slice(0, COMPUTER_COMPLETION_LIMITS.goal);
    if (request.action !== "completeReview") {
      task.completion = undefined;
      task.completionSequence = undefined;
      task.completionCallId = undefined;
    }
    if (request.action === "act") {
      if (!computerId(request.callId, 128) || !isComputerActionStep(request.step))
        throw new Error("COMPUTER_STEP");
      const step = structuredClone(request.step);
      const signature = JSON.stringify(step);
      const prior = task.actions.get(request.callId);
      if (prior) {
        if (prior.signature !== signature) throw new Error("COMPUTER_DUPLICATE");
        if (prior.pending) return prior.pending;
        if (!prior.receipt) throw new Error("COMPUTER_UNCERTAIN");
        return {
          kind: "action",
          ...this.context(task),
          receipt: prior.receipt,
          replay: true,
          requiresObservation: true,
        };
      }
      if (task.inFlight) throw new Error("COMPUTER_BUSY");
      if (task.sequence >= Number.MAX_SAFE_INTEGER - 1) {
        task.generation = randomUUID();
        task.sequence = 0;
        task.observation = undefined;
        this.deps.backend.stop();
        throw new Error("COMPUTER_STALE_OBSERVATION");
      }
      for (const [id, item] of task.actions) {
        if (
          !item.pending &&
          !this.deps.toolWait?.({ sessionId, token, inputId: request.inputId, callId: id })
        )
          task.actions.delete(id);
      }
      task.inFlight = true;
      task.progress.doing("acting", step.description);
      this.emit(task);
      const item: {
        signature: string;
        pending?: Promise<ComputerServiceResult>;
        receipt?: ComputerReceipt;
      } = { signature };
      task.actions.set(request.callId, item);
      item.pending = this.act(task, sessionId, token, request.inputId, step)
        .then((result) => {
          if (result.kind === "action") item.receipt = result.receipt;
          return result;
        })
        .finally(() => {
          item.pending = undefined;
          task.inFlight = false;
          if (this.task === task && task.snapshot.state !== "paused") {
            task.progress.doing("thinking");
            this.emit(task);
          }
        });
      return item.pending;
    }
    if (task.inFlight) throw new Error("COMPUTER_BUSY");
    task.inFlight = true;
    task.progress.doing(
      request.action === "finish" || request.action === "completeReview"
        ? "verifying"
        : "observing",
    );
    this.emit(task);
    try {
      if (request.action === "locate") {
        if (!isComputerLocator(request.locator)) throw new Error("COMPUTER_LOCATOR");
        this.validateStep(task, {
          observationId: request.locator.observationId,
          description: "locate",
        });
        const observation = task.observation;
        if (!observation) throw new Error("COMPUTER_STALE_OBSERVATION");
        return {
          kind: "location",
          ...this.context(task),
          observationId: observation.observationId,
          ...locateComputerElement(observation.elements, request.locator.selector),
        };
      }
      if (request.action === "observe") {
        const observation = await this.observe(task, sessionId, token, request.inputId);
        return {
          kind: "observation",
          ...this.context(task),
          observation,
        };
      }
      if (request.action === "finish") {
        if (!isComputerFinish(request.evidence)) throw new Error("COMPUTER_EVIDENCE");
        task.completionCallId = request.callId;
        return await this.finish(
          task,
          sessionId,
          token,
          request.inputId,
          structuredClone(request.evidence),
        );
      }
      if (request.action === "completeReview") {
        if (request.callId !== task.completionCallId) throw new Error("COMPUTER_STALE_OBSERVATION");
        if (!computerId(request.reviewId) || !isComputerCompletionDecision(request.decision))
          throw new Error("COMPUTER_EVIDENCE");
        return await this.completeReview(
          task,
          sessionId,
          token,
          request.inputId,
          request.reviewId,
          structuredClone(request.decision),
        );
      }
      throw new Error("COMPUTER_STEP");
    } catch (error) {
      if (
        task.snapshot.state === "paused" ||
        (error instanceof Error && isRecoverableComputerError(error.message))
      )
        throw error;
      if (this.task === task) this.pause("unavailable");
      throw error;
    } finally {
      task.inFlight = false;
      if (
        this.task === task &&
        task.snapshot.state !== "paused" &&
        !task.completion &&
        !task.completionSequence
      ) {
        task.progress.doing("thinking");
        this.emit(task);
      }
    }
  }

  private async observe(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
  ): Promise<ComputerObservation> {
    return this.observeWindow(task, sessionId, token, inputId, task.windowId);
  }
  private async observeWindow(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
    windowId: string,
  ): Promise<ComputerObservation> {
    await this.authorized(task, sessionId, token, inputId);
    const window = await task.targets.resolve(windowId, this.operationSignal(task));
    await this.authorized(task, sessionId, token, inputId);
    task.observation = undefined;
    const observation =
      task.snapshot.technique === "background"
        ? await this.deps.backend.observeControls?.(window.target, this.operationSignal(task))
        : await this.deps.backend.observe(window.target, this.operationSignal(task));
    await this.authorized(task, sessionId, token, inputId);
    if (
      !observation ||
      (observation.source === "uia") !== (task.snapshot.technique === "background")
    )
      throw new Error("COMPUTER_MODE");
    if (!sameTarget(window.target, observation.target)) throw new Error("COMPUTER_TARGET");
    if (task.lastActionAt !== undefined && observation.captureStartedAtMs <= task.lastActionAt)
      throw new Error("COMPUTER_STALE_OBSERVATION");
    task.evidence.observe(windowId, observation);
    if (windowId === task.windowId) {
      task.observation = observation;
      task.baseline = task.evidence.read(windowId).baseline;
    }
    task.observationAt = this.now();
    task.snapshot.observations++;
    this.emit(task);
    return observation;
  }

  private async executable(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
  ): Promise<void> {
    if (task.snapshot.permission !== "write" || !this.deps.backend.act)
      throw new Error("COMPUTER_PERMISSION");
    await this.authorized(task, sessionId, token, inputId);
  }

  private context(task: Task): ComputerTaskContext {
    return {
      taskId: task.snapshot.id,
      windowId: task.windowId,
      permission: task.snapshot.permission,
      technique: task.snapshot.technique,
    };
  }

  private async authorized(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
  ): Promise<void> {
    let permission: ComputerPermission | null;
    try {
      permission = await this.deps.access(sessionId, token);
    } catch {
      if (this.task === task) this.pause("access_changed");
      throw new Error("COMPUTER_PERMISSION");
    }
    if (this.current(sessionId, token, inputId) !== task) throw new Error("COMPUTER_AUTHORITY");
    if (
      permission !== task.capability ||
      !computerPermissionIncludes(permission, task.snapshot.permission)
    ) {
      this.pause("access_changed");
      throw new Error("COMPUTER_PERMISSION");
    }
  }

  private async geometry(
    task: Task,
    step: {
      observationId: string;
      description: string;
      elementId?: string;
      x?: number;
      y?: number;
    },
  ): Promise<void> {
    this.validateStep(task, step);
    const w = await task.targets
      .current(task.target, this.operationSignal(task))
      .catch(() => undefined);
    const o = task.observation;
    if (!w) {
      task.observation = undefined;
      // A disappeared/replaced target cannot retain the original window grant.
      throw new Error("COMPUTER_STALE_OBSERVATION");
    }
    if (!o || w.dpi !== o.geometry.dpi || w.bounds.some((n, i) => n !== o.geometry.bounds[i])) {
      task.observation = undefined;
      throw new Error("COMPUTER_STALE_OBSERVATION");
    }
    this.validateStep(task, step);
    task.window = structuredClone(w);
    task.snapshot.title = w.title;
  }

  private async act(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
    step: ComputerActionStep,
  ): Promise<ComputerServiceResult> {
    let dispatched = false;
    const sequence = ++task.sequence;
    const startedAtMs = this.now();
    const binding = { taskId: task.snapshot.id, generation: task.generation, sequence };
    const reference = { ...step, ...step.action };
    const supported = () => {
      this.validateStep(task, task.snapshot.technique === "background" ? step : reference);
      const id = "elementId" in step.action ? step.action.elementId : undefined;
      const element = id ? task.observation?.elements.find((e) => e.id === id) : undefined;
      if (
        task.snapshot.technique === "background" &&
        !supportsBackgroundAction(step.action, element)
      )
        throw new Error("COMPUTER_BACKGROUND_ACTION");
    };
    try {
      await this.executable(task, sessionId, token, inputId);
      supported();
      await this.geometry(task, reference);
      supported();
      if (this.current(sessionId, token, inputId) !== task) throw new Error("COMPUTER_AUTHORITY");
      await this.deps.backend.watch?.(false);
      await this.executable(task, sessionId, token, inputId);
      await this.geometry(task, reference);
      await this.executable(task, sessionId, token, inputId);
      if (this.current(sessionId, token, inputId) !== task) throw new Error("COMPUTER_AUTHORITY");
      supported();
      task.observation = undefined;
      task.evidence.action(task.windowId);
      task.progress.action(task.windowId, task.snapshot.title, step.description);
      dispatched = true;
      const receipt = await this.deps.backend.act?.(
        {
          ...binding,
          mode: task.snapshot.technique,
          target: task.target,
          observationId: step.observationId,
          action: step.action,
        },
        this.operationSignal(task),
      );
      if (this.current(sessionId, token, inputId) !== task) throw new Error("COMPUTER_AUTHORITY");
      if (
        !receipt ||
        receipt.taskId !== binding.taskId ||
        receipt.generation !== binding.generation ||
        receipt.sequence !== sequence ||
        (task.snapshot.technique === "background" && receipt.method === "input")
      )
        throw new Error("COMPUTER_RECEIPT");
      task.lastActionAt = receipt.finishedAtMs;
      task.snapshot.lastReceipt = receipt;
      task.completedSteps++;
      task.snapshot.steps.push({
        id: `${task.generation}:${sequence}`,
        description: step.description,
        at: this.now(),
      });
      this.emit(task);
      const observation = await this.observe(task, sessionId, token, inputId);
      return {
        kind: "action",
        ...this.context(task),
        receipt,
        observation,
        requiresObservation: false,
      };
    } catch (error) {
      if (task.snapshot.state === "paused") {
        if (dispatched)
          throw new PausedComputerAction({
            ...binding,
            status: "uncertain",
            verification: "unknown",
            method: "none",
            reason: "result_unavailable",
            startedAtMs,
            finishedAtMs: this.now(),
          });
        throw new Error("COMPUTER_PAUSED");
      }
      if (this.task !== task || task.abort.signal.aborted) throw error;
      if (!dispatched) {
        if (
          error instanceof Error &&
          [
            "COMPUTER_STALE_OBSERVATION",
            "COMPUTER_PLAN",
            "COMPUTER_PERMISSION",
            "COMPUTER_MODE",
            "COMPUTER_BACKGROUND_ACTION",
          ].includes(error.message)
        )
          throw error;
        this.revoke("unavailable");
        throw error;
      }
      task.observation = undefined;
      const receipt: ComputerReceipt = {
        ...binding,
        status: "uncertain",
        verification: "unknown",
        method: "none",
        reason: "result_unavailable",
        startedAtMs,
        finishedAtMs: this.now(),
      };
      task.lastActionAt = receipt.finishedAtMs;
      task.snapshot.lastReceipt = receipt;
      this.emit(task);
      return { kind: "action", ...this.context(task), receipt, requiresObservation: true };
    }
  }

  private async finish(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
    evidence: ComputerFinish,
  ): Promise<ComputerServiceResult> {
    this.validateStep(task, {
      observationId: evidence.observationId,
      description: evidence.summary,
    });
    if (evidence.windowId && evidence.windowId !== task.windowId)
      throw new Error("COMPUTER_TARGET");
    const current = task.observation;
    if (!current) throw new Error("COMPUTER_EVIDENCE");
    task.finishSummary = evidence.summary;
    if (evidence.checkpoint || evidence.targets?.length || task.evidence.written().length > 1) {
      if (!this.completionExecutable(task))
        return this.finishResult(task, current, {
          method: "model",
          reason: "execution_required",
        });
      const sequence = new ComputerCompletionSequence({
        store: task.evidence,
        currentId: task.windowId,
        evidence,
        capture: (id) => this.observeWindow(task, sessionId, token, inputId, id),
        title: (id) => task.targets.known(id)?.title ?? "",
        now: () => this.now(),
        active: () => {
          if (this.current(sessionId, token, inputId) !== task)
            throw new Error("COMPUTER_AUTHORITY");
        },
      });
      task.completionSequence = sequence;
      return this.sequenceResult(task, await sequence.start());
    }
    const previous = task.observation;
    if (!previous) throw new Error("COMPUTER_EVIDENCE");
    const observation = await this.observe(task, sessionId, token, inputId);
    const method = evidence.criteria?.length ? "model" : "exact";
    if (!this.completionExecutable(task))
      return this.finishResult(task, observation, { method, reason: "execution_required" });
    if (!checkComputerCompletion(previous, observation, task.baseline, evidence.checks))
      return this.finishResult(task, observation, { method, reason: "checks_failed" });
    if (!evidence.criteria?.length)
      return this.finishResult(task, observation, { method, reason: "conditions_met" });
    const visual = evidence.criteria.some((c) => c.kind === "visual");
    if (visual && (!observation.image || !task.baseline?.image))
      return this.finishResult(task, observation, { method, reason: "visual_unavailable" });
    if (
      !task.baseline ||
      computerCompletionContent(task.baseline, visual) ===
        computerCompletionContent(observation, visual)
    )
      return this.finishResult(task, observation, { method, reason: "no_progress" });
    const review: ComputerCompletionReview = {
      id: randomUUID(),
      summary: evidence.summary,
      criteria: evidence.criteria,
      baseline: structuredClone(task.baseline),
      observation: structuredClone(observation),
    };
    task.completion = {
      review,
      previous,
      checks: evidence.checks,
      expiresAt: this.now() + COMPUTER_COMPLETION_LIMITS.reviewMs,
    };
    return { kind: "finishReview", ...this.context(task), review: structuredClone(review) };
  }

  private completionExecutable(task: Task): boolean {
    return (
      task.snapshot.permission === "write" &&
      task.evidence.written().length > 0 &&
      task.snapshot.lastReceipt?.status === "executed"
    );
  }

  private async completeReview(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
    reviewId: string,
    decision: ComputerCompletionDecision,
  ): Promise<ComputerServiceResult> {
    if (task.completionSequence)
      return this.sequenceResult(task, await task.completionSequence.decide(reviewId, decision));
    const pending = task.completion;
    const current = task.observation;
    // Consume before any asynchronous work. Re-observation/action invalidates the review.
    task.completion = undefined;
    if (
      !pending ||
      pending.review.id !== reviewId ||
      current?.observationId !== pending.review.observation.observationId
    )
      throw new Error("COMPUTER_STALE_OBSERVATION");
    const report: ComputerCompletionReport = { method: "model", reason: "review_expired" };
    if (this.now() >= pending.expiresAt) return this.finishResult(task, current, report);
    if (decision.status !== "reviewed") {
      report.reason =
        decision.status === "timeout"
          ? "review_timeout"
          : decision.status === "invalid"
            ? "review_invalid"
            : "review_unavailable";
      return this.finishResult(task, current, report);
    }
    const { criteria } = decision.verdict;
    if (criteria.length !== pending.review.criteria.length) {
      report.reason = "review_invalid";
      return this.finishResult(task, current, report);
    }
    report.criteria = criteria;
    report.goal = decision.verdict.goal;
    if (decision.verdict.goal !== "met" || criteria.some((c) => c.after !== "met")) {
      report.reason = "conditions_unmet";
      return this.finishResult(task, current, report);
    }
    if (!criteria.some((c) => c.before === "not_met")) {
      report.reason = "no_progress";
      return this.finishResult(task, current, report);
    }
    const observation = await this.observe(task, sessionId, token, inputId);
    const visual = pending.review.criteria.some((c) => c.kind === "visual");
    report.reason =
      this.now() >= pending.expiresAt
        ? "review_expired"
        : !this.completionExecutable(task)
          ? "execution_required"
          : !checkComputerCompletion(pending.previous, observation, task.baseline, pending.checks)
            ? "checks_failed"
            : computerCompletionContent(current, visual) !==
                computerCompletionContent(observation, visual)
              ? "evidence_changed"
              : "conditions_met";
    return this.finishResult(task, observation, report);
  }

  private finishResult(
    task: Task,
    observation: ComputerObservation,
    verification: ComputerCompletionReport,
    stages?: ComputerCompletionStage[],
  ): ComputerServiceResult {
    const verified = verification.reason === "conditions_met";
    if (verified) {
      task.progress.checked(
        stages ?? [
          {
            windowId: task.windowId,
            title: task.snapshot.title,
            summary: task.finishSummary ?? task.snapshot.title,
            conditions: [],
            evidence: [],
          },
        ],
      );
    }
    task.progress.result(verification);
    this.emit(task);
    if (verified) {
      task.snapshot.verified = true;
      this.revoke("verified");
    }
    return {
      kind: "finish",
      ...this.context(task),
      status: verified ? "verified" : "unverified",
      observation,
      verification,
      task: {
        goal: task.snapshot.goal,
        title: task.snapshot.title,
        progress: task.progress.snapshot(),
      },
    };
  }
  private sequenceResult(
    task: Task,
    result: Awaited<ReturnType<ComputerCompletionSequence["start"]>>,
  ): ComputerServiceResult {
    if (result.kind === "review")
      return { kind: "finishReview", ...this.context(task), review: result.review };
    task.completionSequence = undefined;
    const observation = task.observation ?? task.evidence.read(task.windowId).latest;
    if (result.checkpoint && result.report.reason === "conditions_met") {
      task.progress.checked(result.stages);
      task.progress.doing("thinking");
      this.emit(task);
      return {
        kind: "finish",
        ...this.context(task),
        status: "checkpoint",
        observation,
        verification: result.report,
        task: {
          goal: task.snapshot.goal,
          title: task.snapshot.title,
          progress: task.progress.snapshot(),
        },
      };
    }
    return this.finishResult(task, observation, result.report, result.stages);
  }

  private validateStep(
    task: Task,
    step: {
      observationId: string;
      description: string;
      elementId?: string;
      x?: number;
      y?: number;
    },
  ): void {
    const observation = task.observation;
    if (
      !observation ||
      step.observationId !== observation.observationId ||
      this.now() - (task.observationAt ?? 0) > LIMIT.observationMs
    )
      throw new Error("COMPUTER_STALE_OBSERVATION");
    if (step.elementId && !observation.elements.some((e) => e.id === step.elementId))
      throw new Error("COMPUTER_ELEMENT");
    if (step.x !== undefined && step.y !== undefined) observationPoint(observation, step.x, step.y);
  }

  private current(sessionId: string, token: object, inputId: string): Task {
    this.available(sessionId);
    if (this.execution.getStore()?.signal.aborted) throw new Error("COMPUTER_AUTHORITY");
    const task = this.task;
    if (
      !task ||
      task.snapshot.sessionId !== sessionId ||
      task.token !== token ||
      this.deps.currentToken(sessionId) !== token ||
      !inputId ||
      task.inputId !== inputId ||
      task.snapshot.state !== "active" ||
      task.abort.signal.aborted
    )
      throw new Error("COMPUTER_AUTHORITY");
    return task;
  }
  stop(sessionId: string): void {
    const binding =
      this.task?.snapshot.sessionId === sessionId
        ? this.task
        : this.directory?.sessionId === sessionId
          ? this.directory
          : undefined;
    if (binding?.inputId) this.deps.revokeInput?.(sessionId, binding.token, binding.inputId);
    if (this.directory?.sessionId === sessionId) {
      this.directory.abort.abort();
      this.directory = undefined;
      if (!this.task) this.deps.backend.stop();
    }
    if (this.task?.snapshot.sessionId === sessionId) this.revoke("stopped");
    if (this.selectionSession === sessionId) this.invalidate("stopped");
  }
  invalidate(reason: string): void {
    if (this.directory)
      this.deps.revokeInput?.(
        this.directory.sessionId,
        this.directory.token,
        this.directory.inputId,
      );
    this.directory?.abort.abort();
    this.directory = undefined;
    this.revision++;
    this.selection = undefined;
    this.selectionSession = undefined;
    clearTimeout(this.selectionTimer);
    this.listing?.abort();
    if (this.task) this.revoke(reason);
    else this.deps.backend.stop();
  }
  close(): void {
    this.closed = true;
    this.invalidate("closed");
  }
  private revoke(reason: string): void {
    const task = this.task;
    if (!task) return;
    this.task = undefined;
    if (task.inputId) this.deps.revokeInput?.(task.snapshot.sessionId, task.token, task.inputId);
    task.abort.abort();
    task.observation = undefined;
    task.baseline = undefined;
    task.completion = undefined;
    task.completionSequence = undefined;
    task.evidence.close();
    if (this.directory?.targets === task.targets) {
      this.directory.abort.abort();
      this.directory = undefined;
    }
    task.snapshot.state = reason === "verified" ? "finished" : "stopped";
    task.snapshot.verified ??= false;
    task.snapshot.reason = reason;
    task.progress.doing("thinking");
    this.deps.backend.stop();
    this.emit(task);
    this.recent.delete(task.snapshot.sessionId);
    this.recent.set(task.snapshot.sessionId, structuredClone(task.snapshot));
    if (this.recent.size > 20) {
      const oldest = this.recent.keys().next().value;
      if (oldest !== undefined) this.recent.delete(oldest);
    }
    for (const wake of [...this.resumeWaiters]) wake();
  }
  private emit(task: Task): void {
    const excess = task.snapshot.steps.length - LIMIT.recentSteps;
    if (excess > 0) task.snapshot.steps.splice(0, excess);
    task.snapshot.totalSteps = task.completedSteps;
    task.snapshot.progress = task.progress.snapshot();
    this.deps.changed(structuredClone(task.snapshot));
  }
}
