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
  isComputerCompletionDecision,
} from "../../shared/computer/completion";
import {
  isComputerLocator,
  locateComputerElement,
  supportsBackgroundAction,
} from "../../shared/computer/controls";
import {
  COMPUTER_GUIDE_LIMITS,
  type ComputerGuideInvalidation,
  resolveComputerGuide,
} from "../../shared/computer/guide";
import type { ComputerGuideRequestSnapshot } from "../../shared/computer/guideRequest";
import type {
  ComputerNativeAction,
  ComputerObservation,
  ComputerTarget,
  ComputerWindow,
  ComputerWindowSearch,
} from "../../shared/computer/protocol";
import { observationPoint } from "../../shared/computer/protocol";
import {
  type ComputerDemoStep,
  type ComputerPermission,
  type ComputerSelection,
  type ComputerServiceRequest,
  type ComputerServiceResult,
  type ComputerTaskContext,
  type ComputerTaskSnapshot,
  type ComputerTechnique,
  computerPermissionIncludes,
  isComputerDemoStep,
  COMPUTER_TASK_LIMITS as LIMIT,
} from "../../shared/computer/tasks";
import type { SessionActivity, SessionComputerWait } from "../session/sessionActivity";
import { checkComputerCompletion, computerCompletionContent } from "./completion";
import { type ComputerGuideBinding, ComputerGuideRequests } from "./guideRequests";
import { type ComputerGuideBackend, ComputerGuideStep, settleComputerGuide } from "./guideStep";
import { computerApplicationLabel, matchComputerGuideWindows } from "./windowMatch";

export interface ComputerBackend {
  windows(signal: AbortSignal): Promise<ComputerWindow[]>;
  guideWindows?(signal: AbortSignal): Promise<ComputerWindowSearch>;
  observe(target: ComputerTarget, signal: AbortSignal): Promise<ComputerObservation>;
  observeControls?(target: ComputerTarget, signal: AbortSignal): Promise<ComputerObservation>;
  stop(): void;
  act?(request: ComputerNativeAction, signal: AbortSignal): Promise<ComputerReceipt>;
  watch?(enabled: boolean): Promise<void>;
  guide?: ComputerGuideBackend["guide"];
  clearGuide?: ComputerGuideBackend["clearGuide"];
}
export interface ComputerOwner {
  token: object;
  idle: boolean;
  vision: boolean;
  modelLabel: string;
  permission: ComputerPermission;
  guideAvailable?: boolean;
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
}
interface Task {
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
  timer: ReturnType<typeof setTimeout>;
  generation: string;
  sequence: number;
  actions: Map<
    string,
    { signature: string; pending?: Promise<ComputerServiceResult>; receipt?: ComputerReceipt }
  >;
  confirm?: (approve: boolean) => void;
  lastActionAt?: number;
  baseline?: ComputerObservation;
  completion?: {
    review: ComputerCompletionReview;
    previous: ComputerObservation;
    checks: ComputerFinish["checks"];
    expiresAt: number;
  };
  guide?: ComputerGuideStep;
  guideCallId?: string;
}
const sameTarget = (a: ComputerTarget, b: ComputerTarget) =>
  a.pid === b.pid && a.created === b.created && a.hwnd === b.hwnd;

/** One application-wide lease, with action-specific local confirmation and no automatic replay. */
export class ComputerTaskBroker {
  readonly guideRequests: ComputerGuideRequests;
  private task?: Task;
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
      guideWait?: (binding: ComputerGuideBinding) => SessionComputerWait | null;
      guideChanged?: (snapshot: ComputerGuideRequestSnapshot) => void;
    },
  ) {
    this.guideRequests = new ComputerGuideRequests({
      wait: (binding) => this.deps.guideWait?.(binding) ?? null,
      available: (sessionId) =>
        this.closed || !this.deps.visible(sessionId)
          ? "authority"
          : !this.deps.enabled()
            ? "disabled"
            : null,
      owner: this.deps.owner,
      currentToken: this.deps.currentToken,
      search: this.deps.backend.guideWindows?.bind(this.deps.backend),
      occupied: () => !!(this.task || this.selectionSession || this.listing),
      reuse: async (binding, query) => {
        const task = this.task;
        if (!task) return null;
        if (
          task.snapshot.technique !== "foreground" ||
          task.snapshot.sessionId !== binding.sessionId ||
          task.token !== binding.token ||
          task.inputId !== binding.inputId ||
          task.snapshot.state !== "active" ||
          !matchComputerGuideWindows([task.window], query).some((match) => match.match === "strong")
        )
          return { kind: "guideRequest", status: "busy", reason: "occupied" };
        await this.authorized(task, binding.sessionId, binding.token, binding.inputId);
        return {
          kind: "guideRequest",
          status: "shared",
          taskId: task.snapshot.id,
          permission: task.snapshot.permission,
          technique: "foreground",
          application: computerApplicationLabel(task.window),
          title: task.snapshot.title,
          reused: true,
        };
      },
      begin: (binding, window, owner) => {
        this.available(binding.sessionId);
        if (this.task || this.selectionSession || this.listing) throw new Error("COMPUTER_BUSY");
        return this.createTask(
          binding.sessionId,
          window,
          owner,
          "foreground",
          "read",
          binding.inputId,
        );
      },
      changed: (snapshot) => this.deps.guideChanged?.(snapshot),
      release: () => {
        if (!this.task && !this.selectionSession && !this.listing) this.deps.backend.stop();
      },
      now: this.deps.now,
    });
  }

  private now() {
    return this.deps.now?.() ?? Date.now();
  }
  private available(sessionId: string): void {
    if (this.closed || !this.deps.enabled() || !this.deps.visible(sessionId))
      throw new Error("COMPUTER_UNAVAILABLE");
  }
  private async idleOwner(sessionId: string): Promise<ComputerOwner> {
    this.available(sessionId);
    const token = this.deps.currentToken(sessionId);
    if (!token) throw new Error("COMPUTER_SESSION");
    const owner = await this.deps.owner(sessionId);
    this.available(sessionId);
    if (owner.token !== token || this.deps.currentToken(sessionId) !== token || !owner.idle)
      throw new Error("COMPUTER_SESSION");
    return owner;
  }

  async choices(sessionId: string): Promise<ComputerSelection> {
    if (this.task || this.guideRequests.busy) throw new Error("COMPUTER_BUSY");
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
    if (this.guideRequests.busy) throw new Error("COMPUTER_BUSY");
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
    return this.createTask(sessionId, window, owner, technique, permission);
  }

  private createTask(
    sessionId: string,
    window: ComputerWindow,
    owner: ComputerOwner,
    technique: ComputerTechnique,
    permission: ComputerPermission,
    inputId?: string,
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
    };
    const timer = setTimeout(() => this.revoke("expired"), LIMIT.taskMs);
    timer.unref?.();
    this.task = {
      snapshot,
      token: owner.token,
      target: window.target,
      window: structuredClone(window),
      capability: owner.permission,
      inputId,
      abort: new AbortController(),
      inFlight: false,
      timer,
      generation: randomUUID(),
      sequence: 0,
      actions: new Map(),
    };
    this.emit(this.task);
    return structuredClone(snapshot);
  }

  snapshot(sessionId: string): ComputerTaskSnapshot | null {
    if (this.task?.snapshot.sessionId !== sessionId) return null;
    return structuredClone(this.task.snapshot);
  }
  holds(sessionId: string): boolean {
    return this.task?.snapshot.sessionId === sessionId || this.guideRequests.holds(sessionId);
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
      this.now() - task.snapshot.startedAt >= LIMIT.taskMs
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
    this.guideRequests.viewing(sessionId);
    const owner = this.task?.snapshot.sessionId ?? this.selectionSession;
    if (owner && owner !== sessionId) this.invalidate("session_changed");
  }

  guideInvalidated(event: ComputerGuideInvalidation): void {
    const task = this.task;
    if (!task?.guide?.invalidate(event)) return;
    task.observation = undefined;
    if (task.snapshot.guide)
      task.snapshot.guide.state = event.reason === "expired" ? "expired" : "changed";
    this.emit(task);
  }

  /** Snapshot only this active Guide wait; it is never a general busy-input exemption. */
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
  guideVoiceState(
    sessionId: string,
    token: object,
  ): { inputId: string; guideId: string; callId: string } | undefined {
    const task = this.task;
    if (
      !task ||
      task.token !== token ||
      task.snapshot.sessionId !== sessionId ||
      task.snapshot.state !== "active" ||
      task.snapshot.guide?.state !== "waiting" ||
      !task.guide ||
      !task.inputId ||
      !task.guideCallId ||
      this.deps.currentToken(sessionId) !== token ||
      !this.deps.visible(sessionId)
    )
      return undefined;
    return { inputId: task.inputId, guideId: task.guide.request.guideId, callId: task.guideCallId };
  }
  /** Called after SDK steer accepted. Identity prevents a late response waking a newer wait. */
  releaseGuideVoice(sessionId: string, token: object, guideId: string): void {
    const state = this.guideVoiceState(sessionId, token);
    if (!state || state.guideId !== guideId) return;
    const request = this.task?.guide?.request;
    if (request) this.guideInvalidated({ ...request, reason: "cleared" });
  }

  activity(event: SessionActivity): void {
    this.guideRequests.activity(event);
    if (event.kind === "access") {
      if (
        this.selectionSession === event.sessionId ||
        this.task?.snapshot.sessionId === event.sessionId
      )
        this.invalidate("access_changed");
      return;
    }
    if (this.selectionSession === event.sessionId) {
      this.invalidate("input_changed");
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
    if (request.action === "requestGuide")
      return this.guideRequests.request(
        { sessionId, token, inputId: request.inputId, callId: request.callId },
        request.query,
      );
    if (request.action === "cancel") {
      this.guideRequests.cancelInput(sessionId, token, request.inputId);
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
    if (request.action !== "completeReview") task.completion = undefined;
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
      if (task.sequence >= LIMIT.steps) throw new Error("COMPUTER_BUDGET");
      task.inFlight = true;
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
        });
      return item.pending;
    }
    if (task.inFlight) throw new Error("COMPUTER_BUSY");
    task.inFlight = true;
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
        return await this.finish(
          task,
          sessionId,
          token,
          request.inputId,
          structuredClone(request.evidence),
        );
      }
      if (request.action === "completeReview") {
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
      if (request.action !== "demo" || !isComputerDemoStep(request.step))
        throw new Error("COMPUTER_STEP");
      if (task.snapshot.steps.length >= LIMIT.steps) throw new Error("COMPUTER_BUDGET");
      this.validateStep(task, request.step);
      await this.geometry(task, request.step);
      await this.authorized(task, sessionId, token, request.inputId);
      if (request.step.annotations)
        return await this.guide(
          task,
          sessionId,
          token,
          request.inputId,
          request.step,
          request.callId,
        );
      task.snapshot.steps.push({
        id: randomUUID(),
        description: request.step.description.trim(),
        at: this.now(),
      });
      this.emit(task);
      return { kind: "demo", ...this.context(task), status: "demonstrated", injected: false };
    } catch (error) {
      if (
        error instanceof Error &&
        [
          "COMPUTER_STALE_OBSERVATION",
          "COMPUTER_GUIDE_FOREGROUND",
          "COMPUTER_GUIDE_BOUNDS",
        ].includes(error.message)
      )
        throw error;
      if (this.task === task) this.revoke("unavailable");
      throw error;
    } finally {
      task.inFlight = false;
    }
  }

  private async guide(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
    step: ComputerDemoStep,
    callId?: string,
  ): Promise<ComputerServiceResult> {
    const observation = task.observation;
    if (!observation) throw new Error("COMPUTER_STALE_OBSERVATION");
    const backend = this.deps.backend;
    if (task.snapshot.technique !== "foreground") throw new Error("COMPUTER_GUIDE_FOREGROUND");
    if (!backend.guide || !backend.clearGuide || !step.annotations)
      throw new Error("COMPUTER_MODE");
    const marks = resolveComputerGuide(observation, step.annotations);
    const guide = new ComputerGuideStep({
      guideId: randomUUID(),
      taskId: task.snapshot.id,
      generation: task.generation,
      observationId: observation.observationId,
      target: task.target,
      marks,
      expiresAtMs: this.now() + COMPUTER_GUIDE_LIMITS.waitMs,
    });
    task.guide = guide;
    task.guideCallId = callId;
    const description = step.description.trim();
    try {
      const reason = await guide.run(
        { guide: backend.guide, clearGuide: backend.clearGuide },
        task.abort.signal,
        () => {
          task.snapshot.guide = { id: guide.request.guideId, state: "waiting", description };
          task.snapshot.steps.push({ id: guide.request.guideId, description, at: this.now() });
          this.emit(task);
        },
      );
      await this.authorized(task, sessionId, token, inputId);
      task.observation = undefined;
      const state: "expired" | "changed" = reason === "expired" ? "expired" : "changed";
      task.snapshot.guide = { id: guide.request.guideId, state, description };
      this.emit(task);
      const result = {
        kind: "demo" as const,
        ...this.context(task),
        status: "demonstrated" as const,
        injected: false as const,
        guide: { id: guide.request.guideId, state, reason },
      };
      if (reason === "target" || reason === "unavailable") {
        this.revoke("target_unavailable");
        return result;
      }
      if (!["input", "content", "geometry"].includes(reason)) return result;
      await settleComputerGuide(task.abort.signal);
      const fresh = await this.observe(task, sessionId, token, inputId);
      return { ...result, observation: fresh };
    } catch (error) {
      task.observation = undefined;
      if (error instanceof Error && error.message === "Computer helper: stale_guide")
        throw new Error("COMPUTER_STALE_OBSERVATION");
      throw error;
    } finally {
      if (task.guide === guide) {
        task.guide = undefined;
        task.guideCallId = undefined;
      }
    }
  }

  private async observe(
    task: Task,
    sessionId: string,
    token: object,
    inputId: string,
  ): Promise<ComputerObservation> {
    await this.authorized(task, sessionId, token, inputId);
    this.current(sessionId, token, inputId);
    if (task.snapshot.observations >= LIMIT.observations) throw new Error("COMPUTER_BUDGET");
    task.observation = undefined;
    const observation =
      task.snapshot.technique === "background"
        ? await this.deps.backend.observeControls?.(task.target, task.abort.signal)
        : await this.deps.backend.observe(task.target, task.abort.signal);
    await this.authorized(task, sessionId, token, inputId);
    if (
      !observation ||
      (observation.source === "uia") !== (task.snapshot.technique === "background")
    )
      throw new Error("COMPUTER_MODE");
    if (!sameTarget(task.target, observation.target)) throw new Error("COMPUTER_TARGET");
    if (task.lastActionAt !== undefined && observation.captureStartedAtMs <= task.lastActionAt)
      throw new Error("COMPUTER_STALE_OBSERVATION");
    task.observation = observation;
    task.baseline ??= structuredClone(observation);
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
      if (this.task === task) this.revoke("access_changed");
      throw new Error("COMPUTER_PERMISSION");
    }
    this.current(sessionId, token, inputId);
    if (
      permission !== task.capability ||
      !computerPermissionIncludes(permission, task.snapshot.permission)
    ) {
      this.revoke("access_changed");
      throw new Error("COMPUTER_PERMISSION");
    }
  }

  private async geometry(task: Task, step: ComputerDemoStep): Promise<void> {
    this.validateStep(task, step);
    const windows = await this.deps.backend.windows(task.abort.signal);
    const w = windows.find((v) => sameTarget(v.target, task.target));
    const o = task.observation;
    if (!w) {
      task.observation = undefined;
      // A disappeared/replaced target cannot retain authority after an old approval.
      if (this.task === task && !task.abort.signal.aborted) this.revoke("target_unavailable");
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
      if (task.snapshot.technique === "background")
        this.validateStep(task, {
          observationId: step.observationId,
          description: step.description,
        });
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
      this.current(sessionId, token, inputId);
      await this.deps.backend.watch?.(false);
      await this.executable(task, sessionId, token, inputId);
      const o = task.observation;
      const elementId = "elementId" in step.action ? step.action.elementId : undefined;
      const element = o?.elements.find((e) => e.id === elementId);
      const approve = await new Promise<boolean>((resolve) => {
        let settled = false;
        const done = (value: boolean) => {
          if (settled) return;
          settled = true;
          clearTimeout(timer);
          task.abort.signal.removeEventListener("abort", abort);
          task.confirm = undefined;
          task.snapshot.confirmation = undefined;
          resolve(value);
        };
        const abort = () => done(false);
        const timer = setTimeout(() => done(false), LIMIT.confirmationMs);
        task.confirm = done;
        task.abort.signal.addEventListener("abort", abort, { once: true });
        task.snapshot.confirmation = {
          id: randomUUID(),
          step: structuredClone(step),
          targetLabel: element
            ? `${element.name} (${element.automationId || element.role})`
            : `${"x" in step.action ? step.action.x : ""}, ${"y" in step.action ? step.action.y : ""}`,
          expiresAt: this.now() + LIMIT.confirmationMs,
        };
        this.emit(task);
      });
      this.current(sessionId, token, inputId);
      if (!approve) {
        const receipt: ComputerReceipt = {
          ...binding,
          startedAtMs,
          finishedAtMs: this.now(),
          status: "rejected",
          verification: "unknown",
          method: "none",
          reason: "confirmation_denied",
        };
        task.snapshot.lastReceipt = receipt;
        this.revoke("confirmation_denied");
        return { kind: "action", ...this.context(task), receipt, requiresObservation: true };
      }
      await this.executable(task, sessionId, token, inputId);
      await this.geometry(task, reference);
      supported();
      await this.executable(task, sessionId, token, inputId);
      task.observation = undefined;
      dispatched = true;
      const receipt = await this.deps.backend.act?.(
        {
          ...binding,
          mode: task.snapshot.technique,
          target: task.target,
          observationId: step.observationId,
          action: step.action,
        },
        task.abort.signal,
      );
      this.current(sessionId, token, inputId);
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
      task.snapshot.steps.push({
        id: `${sequence}`,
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

  /** The response is valid only for the currently displayed action; stale confirmations never transfer. */
  async confirm(sessionId: string, confirmationId: string, approve: boolean): Promise<void> {
    const task = this.task;
    if (
      !task ||
      task.snapshot.sessionId !== sessionId ||
      task.snapshot.confirmation?.id !== confirmationId ||
      !task.inputId
    )
      throw new Error("COMPUTER_CONFIRMATION");
    this.current(sessionId, task.token, task.inputId);
    if (approve) await this.executable(task, sessionId, task.token, task.inputId);
    if (this.task !== task || task.snapshot.confirmation?.id !== confirmationId)
      throw new Error("COMPUTER_CONFIRMATION");
    if (this.now() >= task.snapshot.confirmation.expiresAt)
      throw new Error("COMPUTER_CONFIRMATION");
    task.confirm?.(approve);
    this.emit(task);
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
      task.sequence > 0 &&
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
  ): ComputerServiceResult {
    const verified = verification.reason === "conditions_met";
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
    };
  }

  private validateStep(task: Task, step: ComputerDemoStep): void {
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
    if (this.now() - task.snapshot.startedAt >= LIMIT.taskMs) {
      this.revoke("expired");
      throw new Error("COMPUTER_EXPIRED");
    }
    return task;
  }
  stop(sessionId: string): void {
    this.guideRequests.stop(sessionId);
    if (this.task?.snapshot.sessionId === sessionId) this.revoke("stopped");
    if (this.selectionSession === sessionId) this.invalidate("stopped");
  }
  invalidate(reason: string): void {
    this.guideRequests.invalidate();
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
    clearTimeout(task.timer);
    task.abort.abort();
    task.observation = undefined;
    task.baseline = undefined;
    task.completion = undefined;
    task.snapshot.state = reason === "verified" ? "finished" : "stopped";
    task.snapshot.verified ??= false;
    task.snapshot.reason = reason;
    this.deps.backend.stop();
    this.emit(task);
  }
  private emit(task: Task): void {
    this.deps.changed(structuredClone(task.snapshot));
  }
}
