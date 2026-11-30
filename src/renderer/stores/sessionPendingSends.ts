export interface PendingSend {
  readonly id: string;
  readonly sequence: number;
  /** Buckets may coexist when a remap target already owns another draft or transcript. */
  readonly rollbackSessionIds: Set<string>;
  sessionId: string;
  cancelled: boolean;
  submitted: boolean;
  waitingForStart: boolean;
}

/** Per-request identities survive start/remap; stop only invalidates unsubmitted prompts. */
export class SessionPendingSends {
  private nextId = 0;
  private readonly sends = new Set<PendingSend>();
  private readonly latest = new Map<string, PendingSend>();

  begin(sessionId: string, waitingForStart: boolean): PendingSend {
    const send: PendingSend = {
      id: `pending-send-${++this.nextId}`,
      sequence: this.nextId,
      rollbackSessionIds: new Set([sessionId]),
      sessionId,
      cancelled: false,
      submitted: false,
      waitingForStart,
    };
    this.sends.add(send);
    this.latest.set(sessionId, send);
    return send;
  }

  remap(from: string, to: string): void {
    if (from === to) return;
    const source = this.latest.get(from);
    const target = this.latest.get(to);
    if (source && (!target || source.sequence > target.sequence)) this.latest.set(to, source);
    // Keep the source owner until a later send replaces it: a colliding source bucket can survive.
    for (const send of this.sends) {
      if (send.sessionId === from) {
        send.rollbackSessionIds.add(to);
        send.sessionId = to;
      }
    }
  }

  /** A completed newer send still owns the session's running state. */
  isLatest(send: PendingSend, sessionId = send.sessionId): boolean {
    return this.latest.get(sessionId) === send;
  }

  cancelUnsubmitted(sessionId: string): PendingSend[] {
    const cancelled: PendingSend[] = [];
    for (const send of this.sends) {
      if (send.sessionId === sessionId && !send.submitted && !send.cancelled) {
        send.cancelled = true;
        cancelled.push(send);
      }
    }
    return cancelled;
  }

  /** Call synchronously at the prompt IPC boundary, after all awaits. */
  submit(send: PendingSend): boolean {
    if (!this.sends.has(send) || send.cancelled || send.submitted) return false;
    send.submitted = true;
    return true;
  }

  isCancelled(send: PendingSend): boolean {
    return !this.sends.has(send) || send.cancelled;
  }

  finishStart(send: PendingSend): void {
    send.waitingForStart = false;
  }

  hasStartPending(sessionId: string): boolean {
    return [...this.sends].some(
      (send) => send.sessionId === sessionId && !send.cancelled && send.waitingForStart,
    );
  }

  hasUncancelled(sessionId: string): boolean {
    return [...this.sends].some((send) => send.sessionId === sessionId && !send.cancelled);
  }

  finish(send: PendingSend): void {
    this.sends.delete(send);
  }
}
