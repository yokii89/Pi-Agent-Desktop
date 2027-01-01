import { randomUUID } from "node:crypto";
import {
  type ComputerGuideDecision,
  type ComputerGuideQuery,
  type ComputerGuideRequestReason,
  type ComputerGuideRequestResult,
  type ComputerGuideRequestSnapshot,
  isComputerGuideQuery,
  COMPUTER_GUIDE_REQUEST_LIMITS as LIMIT,
} from "../../shared/computer/guideRequest";
import type { ComputerWindow, ComputerWindowSearch } from "../../shared/computer/protocol";
import type { ComputerTaskSnapshot } from "../../shared/computer/tasks";
import type { SessionActivity, SessionComputerWait } from "../session/sessionActivity";
import type { ComputerOwner } from "./taskBroker";
import {
  computerApplicationLabel,
  matchComputerGuideWindows,
  sameComputerTarget,
} from "./windowMatch";

export interface ComputerGuideBinding {
  sessionId: string;
  token: object;
  inputId: string;
  callId: string;
}
interface Pending {
  binding: ComputerGuideBinding;
  wait: SessionComputerWait;
  query: ComputerGuideQuery;
  snapshot: ComputerGuideRequestSnapshot;
  owner?: ComputerOwner;
  choices: Map<string, ComputerWindow>;
  abort: AbortController;
  search?: AbortController;
  timer: ReturnType<typeof setTimeout>;
  releaseWait: () => void;
  resolve: (result: ComputerGuideRequestResult) => void;
  approval?: Promise<void>;
  approvedChoice?: string;
}
interface Attempt {
  binding: ComputerGuideBinding;
  signature: string;
  result: Promise<ComputerGuideRequestResult>;
  approved?: { requestId: string; choiceId: string };
}

/** Local confirmation owns the candidates and deadline. The SDK keeps waiting on its original tool. */
export class ComputerGuideRequests {
  private pending?: Pending;
  private attempts = new Map<string, Attempt>();
  private last?: ComputerGuideRequestSnapshot;
  private revision = 0;
  constructor(
    private deps: {
      wait: (binding: ComputerGuideBinding) => SessionComputerWait | null;
      available: (sessionId: string) => ComputerGuideRequestReason | null;
      owner: (sessionId: string) => Promise<ComputerOwner>;
      currentToken: (sessionId: string) => object | null;
      search?: (signal: AbortSignal) => Promise<ComputerWindowSearch>;
      occupied: () => boolean;
      reuse: (
        binding: ComputerGuideBinding,
        query: ComputerGuideQuery,
      ) => Promise<ComputerGuideRequestResult | null>;
      begin: (
        binding: ComputerGuideBinding,
        window: ComputerWindow,
        owner: ComputerOwner,
      ) => ComputerTaskSnapshot;
      changed: (snapshot: ComputerGuideRequestSnapshot) => void;
      release: () => void;
      now?: () => number;
    },
  ) {}

  get busy(): boolean {
    return this.pending !== undefined;
  }
  holds(sessionId: string): boolean {
    return this.pending?.binding.sessionId === sessionId;
  }
  snapshot(sessionId: string): ComputerGuideRequestSnapshot | null {
    const snapshot = this.pending?.snapshot ?? this.last;
    return snapshot?.sessionId === sessionId ? structuredClone(snapshot) : null;
  }
  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
  private emit(pending: Pending): void {
    pending.snapshot.revision = ++this.revision;
    this.last = structuredClone(pending.snapshot);
    this.deps.changed(structuredClone(pending.snapshot));
  }
  private current(pending: Pending): void {
    const b = pending.binding;
    if (
      this.pending !== pending ||
      pending.abort.signal.aborted ||
      pending.wait.signal.aborted ||
      this.deps.wait(b) !== pending.wait ||
      this.deps.currentToken(b.sessionId) !== b.token
    )
      throw new Error("COMPUTER_AUTHORITY");
    if (this.now() >= pending.snapshot.expiresAt) {
      this.finish(pending, "timedOut", "expired");
      throw new Error("COMPUTER_EXPIRED");
    }
    const unavailable = this.deps.available(b.sessionId);
    if (unavailable) throw new Error(`COMPUTER_${unavailable.toUpperCase()}`);
  }
  private async owner(pending: Pending): Promise<ComputerOwner> {
    this.current(pending);
    const owner = await this.deps.owner(pending.binding.sessionId);
    this.current(pending);
    if (owner.token !== pending.binding.token) throw new Error("COMPUTER_AUTHORITY");
    if (owner.guideAvailable === false) throw new Error("COMPUTER_TOOLS");
    if (!owner.vision) throw new Error("COMPUTER_VISION");
    if (
      pending.owner &&
      (pending.owner.permission !== owner.permission ||
        pending.owner.modelLabel !== owner.modelLabel)
    )
      throw new Error("COMPUTER_PERMISSION");
    return owner;
  }

  request(
    binding: ComputerGuideBinding,
    query: ComputerGuideQuery,
  ): Promise<ComputerGuideRequestResult> {
    if (!isComputerGuideQuery(query) || !binding.callId || binding.callId.length > 128)
      return Promise.reject(new Error("COMPUTER_GUIDE_QUERY"));
    const wait = this.deps.wait(binding);
    if (!wait || wait.signal.aborted || this.deps.currentToken(binding.sessionId) !== binding.token)
      return Promise.reject(new Error("COMPUTER_AUTHORITY"));
    const signature = JSON.stringify(query);
    const previous = this.attempts.get(binding.sessionId);
    if (
      previous &&
      previous.binding.token === binding.token &&
      previous.binding.inputId === binding.inputId &&
      previous.binding.sessionId === binding.sessionId
    ) {
      if (previous.binding.callId === binding.callId)
        return previous.signature === signature
          ? previous.result
          : Promise.reject(new Error("COMPUTER_DUPLICATE"));
      // A successful share can be reused; denial/expiry cannot be turned into another prompt this turn.
      return this.deps.reuse(binding, query).then(
        (result) =>
          result ?? {
            kind: "guideRequest",
            status: this.pending ? "busy" : "unavailable",
            reason: "already_requested",
          },
      );
    }
    if (this.pending)
      return Promise.resolve({ kind: "guideRequest", status: "busy", reason: "occupied" });
    let resolve!: (result: ComputerGuideRequestResult) => void;
    const result = new Promise<ComputerGuideRequestResult>((done) => {
      resolve = done;
    });
    const pending: Pending = {
      binding: { ...binding },
      wait,
      query: structuredClone(query),
      snapshot: {
        requestId: randomUUID(),
        sessionId: binding.sessionId,
        revision: 0,
        state: "searching",
        purpose: query.purpose,
        modelLabel: "",
        expiresAt: this.now() + LIMIT.waitMs,
        choices: [],
        complete: false,
      },
      choices: new Map(),
      abort: new AbortController(),
      resolve,
      timer: setTimeout(() => this.finish(pending, "timedOut", "expired"), LIMIT.waitMs),
      releaseWait: () => {},
    };
    pending.timer.unref?.();
    this.pending = pending;
    this.attempts.set(binding.sessionId, { binding: pending.binding, signature, result });
    const abort = () => this.finish(pending, "invalidated", "authority");
    wait.signal.addEventListener("abort", abort, { once: true });
    pending.releaseWait = () => wait.signal.removeEventListener("abort", abort);
    this.emit(pending);
    void this.start(pending);
    return result;
  }

  private async start(pending: Pending): Promise<void> {
    try {
      const owner = await this.owner(pending);
      pending.owner = owner;
      pending.snapshot.modelLabel = owner.modelLabel;
      const reused = await this.deps.reuse(pending.binding, pending.query);
      this.current(pending);
      if (reused) {
        if (reused.status === "shared") this.complete(pending, reused);
        else this.finish(pending, "busy", "occupied");
        return;
      }
      if (this.deps.occupied()) {
        this.finish(pending, "busy", "occupied");
        return;
      }
      await this.search(pending);
    } catch (error) {
      this.fail(pending, error);
    }
  }
  private async search(pending: Pending): Promise<void> {
    this.current(pending);
    if (!this.deps.search) throw new Error("COMPUTER_HELPER");
    pending.search?.abort();
    const search = new AbortController();
    pending.search = search;
    const abort = () => search.abort();
    pending.abort.signal.addEventListener("abort", abort, { once: true });
    pending.choices.clear();
    pending.snapshot.choices = [];
    pending.snapshot.state = "searching";
    pending.snapshot.reason = undefined;
    this.emit(pending);
    try {
      const windows = await this.deps.search(search.signal);
      this.current(pending);
      if (pending.search !== search || search.signal.aborted) return;
      await this.owner(pending);
      this.current(pending);
      if (pending.search !== search || search.signal.aborted) return;
      this.setChoices(pending, windows);
    } finally {
      pending.abort.signal.removeEventListener("abort", abort);
      if (pending.search === search) pending.search = undefined;
    }
  }
  private setChoices(pending: Pending, enumeration: ComputerWindowSearch): void {
    this.current(pending);
    pending.choices.clear();
    const matches = matchComputerGuideWindows(enumeration.windows, pending.query);
    pending.snapshot.choices = matches.map(({ window, match }) => {
      const choiceId = randomUUID();
      pending.choices.set(choiceId, structuredClone(window));
      return {
        choiceId,
        application: computerApplicationLabel(window),
        title: window.title,
        bounds: [...window.bounds],
        match,
      };
    });
    pending.snapshot.complete = enumeration.complete;
    pending.snapshot.state = matches.length ? "choosing" : "notFound";
    this.emit(pending);
  }

  async decide(decision: ComputerGuideDecision): Promise<void> {
    const pending = this.pending;
    if (
      !pending ||
      pending.snapshot.requestId !== decision.requestId ||
      pending.binding.sessionId !== decision.sessionId
    ) {
      const attempt = this.attempts.get(decision.sessionId);
      if (
        decision.action === "approve" &&
        attempt?.approved?.requestId === decision.requestId &&
        attempt.approved.choiceId === decision.choiceId &&
        this.deps.currentToken(decision.sessionId) === attempt.binding.token
      )
        return;
      throw new Error("COMPUTER_GUIDE_REQUEST");
    }
    this.current(pending);
    if (decision.action === "cancel") {
      this.finish(
        pending,
        "cancelled",
        "cancelled",
        pending.snapshot.state === "notFound" ? "notFound" : "cancelled",
      );
      return;
    }
    if (decision.action === "refresh") {
      if (pending.approval || pending.snapshot.state === "searching") return;
      try {
        await this.search(pending);
      } catch (error) {
        this.fail(pending, error);
      }
      return;
    }
    if (pending.approval) {
      if (pending.approvedChoice !== decision.choiceId) throw new Error("COMPUTER_GUIDE_REQUEST");
      return pending.approval;
    }
    if (!decision.choiceId) throw new Error("COMPUTER_SELECTION");
    const window = pending.choices.get(decision.choiceId);
    if (pending.snapshot.state !== "choosing" || !window) throw new Error("COMPUTER_SELECTION");
    pending.approvedChoice = decision.choiceId;
    pending.snapshot.state = "starting";
    pending.snapshot.reason = undefined;
    this.emit(pending);
    pending.approval = this.approve(pending, window).finally(() => {
      pending.approval = undefined;
    });
    return pending.approval;
  }
  private async approve(pending: Pending, window: ComputerWindow): Promise<void> {
    try {
      const owner = await this.owner(pending);
      if (this.deps.occupied()) {
        this.finish(pending, "busy", "occupied");
        return;
      }
      const enumeration = await this.deps.search?.(pending.abort.signal);
      this.current(pending);
      if (!enumeration) throw new Error("COMPUTER_HELPER");
      const fresh = enumeration.windows.find((candidate) =>
        sameComputerTarget(candidate.target, window.target),
      );
      if (
        !fresh ||
        fresh.title !== window.title ||
        JSON.stringify(fresh.application) !== JSON.stringify(window.application)
      ) {
        pending.snapshot.reason = "target_changed";
        this.setChoices(pending, enumeration);
        return;
      }
      await this.owner(pending);
      this.current(pending);
      if (this.deps.occupied()) {
        this.finish(pending, "busy", "occupied");
        return;
      }
      const task = this.deps.begin(pending.binding, fresh, owner);
      this.complete(pending, {
        kind: "guideRequest",
        status: "shared",
        taskId: task.id,
        permission: "read",
        technique: "foreground",
        application: computerApplicationLabel(fresh),
        title: fresh.title,
        reused: false,
      });
    } catch (error) {
      this.fail(pending, error, true);
    }
  }
  private fail(pending: Pending, error: unknown, starting = false): void {
    if (this.pending !== pending) return;
    const code = error instanceof Error ? error.message : "";
    const reasons: Record<string, ComputerGuideRequestReason> = {
      COMPUTER_DISABLED: "disabled",
      COMPUTER_VISION: "vision",
      COMPUTER_ACCESS_UNRESOLVED: "access",
      COMPUTER_PERMISSION: "access",
      COMPUTER_ACCESS: "access",
      COMPUTER_TOOLS: "tools",
      COMPUTER_AUTHORITY: "authority",
      COMPUTER_UNAVAILABLE: "authority",
    };
    this.finish(pending, starting ? "failed" : "unavailable", reasons[code] ?? "helper");
  }
  private complete(pending: Pending, result: ComputerGuideRequestResult): void {
    if (this.pending !== pending) return;
    const attempt = this.attempts.get(pending.binding.sessionId);
    if (attempt?.binding === pending.binding && pending.approvedChoice)
      attempt.approved = {
        requestId: pending.snapshot.requestId,
        choiceId: pending.approvedChoice,
      };
    pending.snapshot.state = "shared";
    this.cleanup(pending);
    this.emit(pending);
    pending.resolve(result);
  }
  private finish(
    pending: Pending,
    state: "cancelled" | "timedOut" | "unavailable" | "busy" | "invalidated" | "failed",
    reason: ComputerGuideRequestReason,
    resultStatus?: "notFound" | "cancelled",
  ): void {
    if (this.pending !== pending) return;
    pending.snapshot.state = state;
    pending.snapshot.reason = reason;
    this.cleanup(pending);
    this.emit(pending);
    // Releasing is synchronous with this generation's settlement; late work never stops a new helper.
    this.deps.release();
    pending.resolve({
      kind: "guideRequest",
      status: resultStatus ?? (state === "invalidated" ? "unavailable" : state),
      reason,
    });
  }
  private cleanup(pending: Pending): void {
    this.pending = undefined;
    clearTimeout(pending.timer);
    pending.releaseWait();
    pending.abort.abort();
    pending.search?.abort();
    pending.choices.clear();
    pending.snapshot.choices = [];
  }
  cancelInput(sessionId: string, token: object, inputId: string): void {
    const pending = this.pending;
    if (
      pending &&
      pending.binding.sessionId === sessionId &&
      pending.binding.token === token &&
      pending.binding.inputId === inputId
    )
      this.finish(pending, "cancelled", "cancelled");
  }
  activity(event: SessionActivity): void {
    const attempt = this.attempts.get(event.sessionId);
    if (
      attempt &&
      event.kind !== "access" &&
      event.token === attempt.binding.token &&
      (event.kind === "input" ||
        ["abort", "settled", "reload", "exit", "model"].includes(event.kind))
    )
      this.attempts.delete(event.sessionId);
    const pending = this.pending;
    if (!pending || pending.binding.sessionId !== event.sessionId) return;
    if (event.kind === "access") {
      this.invalidate();
      return;
    }
    if (pending.binding.token !== event.token) return;
    if (
      event.kind === "accepted" &&
      event.inputId === pending.binding.inputId &&
      event.disposition === "started"
    )
      return;
    this.invalidate();
  }
  stop(sessionId: string): void {
    if (this.holds(sessionId)) this.invalidate();
  }
  viewing(sessionId: string | null): void {
    if (this.pending && !this.holds(sessionId ?? "")) this.invalidate();
  }
  invalidate(): void {
    if (this.pending) this.finish(this.pending, "invalidated", "authority");
  }
}
