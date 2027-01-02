import { randomUUID } from "node:crypto";
import {
  COMPUTER_CONSENT_VERSION,
  type ComputerConsentDecision,
  type ComputerConsentSnapshot,
} from "../../shared/computer/access";

/** Only the local first-use dialog can persist consent; model calls may only wait for it. */
export class ComputerConsentBroker {
  private pending?: { id: string; local: boolean; listeners: Set<(accepted: boolean) => void> };
  constructor(
    private deps: {
      read: () => { enabled: boolean; version?: number };
      save: (enabled: boolean, version?: number) => void;
      changed: (snapshot: ComputerConsentSnapshot) => void;
    },
  ) {}
  snapshot(): ComputerConsentSnapshot {
    const value = this.deps.read();
    return {
      enabled: value.enabled,
      accepted: value.version === COMPUTER_CONSENT_VERSION,
      requestId: this.pending?.id,
    };
  }
  get allowed(): boolean {
    const value = this.snapshot();
    return value.enabled && value.accepted;
  }
  request(local = true): ComputerConsentSnapshot {
    const value = this.snapshot();
    if (value.accepted) {
      if (!value.enabled && local) this.deps.save(true, COMPUTER_CONSENT_VERSION);
    } else {
      this.pending ??= { id: randomUUID(), local, listeners: new Set() };
      this.pending.local ||= local;
    }
    return this.publish();
  }
  async ensure(signal: AbortSignal): Promise<void> {
    signal.throwIfAborted();
    if (this.allowed) return;
    this.request(false);
    if (this.allowed) return;
    const pending = this.pending;
    if (!pending) throw new Error("COMPUTER_CONSENT");
    await new Promise<void>((resolve, reject) => {
      const complete = (accepted: boolean) => {
        signal.removeEventListener("abort", cancel);
        pending.listeners.delete(complete);
        if (accepted) resolve();
        else reject(new Error("COMPUTER_CONSENT"));
      };
      const cancel = () => {
        complete(false);
        if (this.pending === pending && !pending.local && pending.listeners.size === 0)
          this.cancel();
      };
      pending.listeners.add(complete);
      signal.addEventListener("abort", cancel, { once: true });
      if (signal.aborted) cancel();
    });
  }
  decide(decision: ComputerConsentDecision): ComputerConsentSnapshot {
    const pending = this.pending;
    if (!pending || pending.id !== decision.requestId) throw new Error("COMPUTER_CONSENT");
    // A failed atomic settings write leaves the dialog open and grants nothing.
    if (decision.accept) this.deps.save(true, COMPUTER_CONSENT_VERSION);
    this.pending = undefined;
    for (const complete of [...pending.listeners]) complete(decision.accept);
    return this.publish();
  }
  reset(): ComputerConsentSnapshot {
    this.cancel();
    this.deps.save(false);
    return this.publish();
  }
  cancel(): void {
    const pending = this.pending;
    this.pending = undefined;
    if (pending) for (const complete of [...pending.listeners]) complete(false);
    this.publish();
  }
  refresh(): void {
    if (!this.deps.read().enabled) this.cancel();
    else this.publish();
  }
  private publish(): ComputerConsentSnapshot {
    const value = this.snapshot();
    this.deps.changed(value);
    return value;
  }
}
