export interface SessionTaskService {
  close(): void | Promise<void>;
}

/** Owned by the desktop session runtime, retained across extension reloads. */
export class SessionTaskScope {
  private readonly services = new Map<string, SessionTaskService>();
  private closing?: Promise<void>;

  get<T extends SessionTaskService>(key: string, create: () => T): T {
    if (this.closing) throw new Error("Session task services closed");
    let service = this.services.get(key);
    if (!service) {
      service = create();
      this.services.set(key, service);
    }
    return service as T;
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
