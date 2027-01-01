export interface SessionTaskService {
  /** In-process work that prevents the owning session from being treated as idle. */
  readonly activeCount?: number;
  close(): void | Promise<void>;
}

/** Owned by the desktop session runtime, retained across extension reloads. */
export class SessionTaskScope {
  private readonly services = new Map<string, SessionTaskService>();
  private closing?: Promise<void>;

  get activeCount(): number {
    return [...this.services.values()].reduce(
      (count, service) => count + (service.activeCount ?? 0),
      0,
    );
  }

  get<T extends SessionTaskService>(key: string, create: () => T): T {
    if (this.closing) throw new Error("Session task services closed");
    let service = this.services.get(key);
    if (!service) {
      service = create();
      this.services.set(key, service);
    }
    return service as T;
  }

  /** Read an already-created service without enabling a capability for a new caller. */
  find<T extends SessionTaskService>(key: string): T | undefined {
    return this.services.get(key) as T | undefined;
  }

  close(): Promise<void> {
    if (!this.closing) {
      // Mark closed before invoking services, including synchronous close callbacks.
      this.closing = Promise.resolve().then(async () => {
        const results = await Promise.allSettled(
          [...this.services.values()].map((service) =>
            Promise.resolve().then(() => service.close()),
          ),
        );
        this.services.clear();
        const errors = results.flatMap((result) =>
          result.status === "rejected" ? [result.reason] : [],
        );
        if (errors.length) throw new AggregateError(errors, "Session task shutdown failed");
      });
    }
    return this.closing;
  }
}
