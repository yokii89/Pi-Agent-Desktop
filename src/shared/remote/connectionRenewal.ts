import { fail, type Principal, sameBinding, timestamp } from "./contract";
import { RELAY_TIMING } from "./features";
import { relayPrincipal } from "./v2";

interface RenewalOptions {
  accountId: string;
  newId(): string;
  now(): number;
  credentials(): Promise<{ accessToken: string; accountToken: string }>;
  send(frame: Record<string, unknown>): void;
  close(): void;
  renewed(principal: Principal & { accountId: string }): void;
}

/** Renews one live socket without changing its subject or connection generation. */
export class ConnectionRenewal {
  private timer: ReturnType<typeof setTimeout> | null = null;
  private expiry: ReturnType<typeof setTimeout> | null = null;
  private stopped = false;
  private pending: string | null = null;
  private acquiring = false;
  private accessDeadline = 0;
  private accountDeadline = 0;
  constructor(
    private readonly options: RenewalOptions,
    private principal: Principal,
  ) {}
  private get deadline(): number {
    return Math.min(this.accessDeadline, this.accountDeadline);
  }
  private get renewAt(): number {
    return Math.min(
      this.accessDeadline - RELAY_TIMING.renewBeforeMs,
      this.accountDeadline - RELAY_TIMING.accountRenewBeforeMs,
    );
  }
  /** Timers can be suspended on mobile, so check the negotiated deadline on resume. */
  get valid(): boolean {
    return !this.stopped && this.options.now() < this.deadline;
  }
  /** A suspended timer may not have fired yet when Android resumes the socket. */
  get renewalDue(): boolean {
    return (
      !this.stopped &&
      (this.acquiring || this.pending !== null || this.options.now() >= this.renewAt)
    );
  }
  start(accountExpiresAt: unknown): void {
    if (this.stopped) return;
    this.accessDeadline = Date.parse(timestamp(this.principal.accessExpiresAt));
    this.accountDeadline = Date.parse(timestamp(accountExpiresAt));
    if (this.expiry) clearTimeout(this.expiry);
    this.expiry = setTimeout(
      () => this.options.close(),
      Math.max(1, this.deadline - this.options.now()),
    );
    this.schedule(Math.max(1, this.renewAt - this.options.now()));
  }
  private schedule(delay: number): void {
    if (this.timer) clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.renew(), delay);
  }
  /** On older relays an in-band renewal is also a bounded liveness check. */
  checkNow(): void {
    if (this.stopped || this.pending || this.acquiring) return;
    if (this.timer) clearTimeout(this.timer);
    void this.renew();
  }
  private async renew(): Promise<void> {
    if (this.stopped || this.pending || this.acquiring) return;
    this.acquiring = true;
    try {
      const credentials = await this.options.credentials();
      if (this.stopped) return;
      this.pending = this.options.newId();
      this.timer = setTimeout(() => this.options.close(), RELAY_TIMING.renewAckMs);
      this.options.send({
        controlVersion: 2,
        type: "reauthenticate",
        renewalId: this.pending,
        ...credentials,
      });
    } catch {
      this.pending = null;
      const now = this.options.now();
      if (!this.stopped && now + RELAY_TIMING.renewRetryMs < this.deadline)
        this.schedule(RELAY_TIMING.renewRetryMs);
      else if (!this.stopped && now >= this.deadline) this.options.close();
    } finally {
      this.acquiring = false;
    }
  }
  accept(frame: Record<string, unknown>): void {
    if (this.stopped || !this.pending || frame.renewalId !== this.pending) fail("AUTH_REQUIRED");
    const principal = relayPrincipal(frame.principal, this.options.accountId);
    if (
      !sameBinding(this.principal, principal) ||
      principal.role !== this.principal.role ||
      principal.connectionGeneration !== this.principal.connectionGeneration
    )
      fail("AUTH_REQUIRED");
    this.pending = null;
    this.principal = principal;
    this.options.renewed(principal);
    this.start(frame.accountExpiresAt);
  }
  dispose(): void {
    this.stopped = true;
    if (this.timer) clearTimeout(this.timer);
    if (this.expiry) clearTimeout(this.expiry);
  }
}
