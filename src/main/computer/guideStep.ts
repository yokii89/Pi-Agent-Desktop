import {
  COMPUTER_GUIDE_LIMITS,
  type ComputerGuideInvalidation,
  type ComputerGuideReason,
  type ComputerNativeGuide,
} from "../../shared/computer/guide";

export interface ComputerGuideBackend {
  guide(
    request: ComputerNativeGuide,
    signal: AbortSignal,
  ): Promise<{
    guideId: string;
    observationId: string;
  }>;
  clearGuide(guideId: string): Promise<void>;
}

/** One observation's annotations. Input invalidates evidence without revoking read authority. */
export class ComputerGuideStep {
  private reason?: ComputerGuideReason;
  private resolve!: (reason: ComputerGuideReason) => void;
  private changed = new Promise<ComputerGuideReason>((resolve) => {
    this.resolve = resolve;
  });
  constructor(readonly request: ComputerNativeGuide) {}

  invalidate(event: ComputerGuideInvalidation): boolean {
    if (
      event.guideId !== this.request.guideId ||
      event.observationId !== this.request.observationId ||
      this.reason
    )
      return false;
    this.reason = event.reason;
    this.resolve(event.reason);
    return true;
  }

  async run(
    backend: ComputerGuideBackend,
    signal: AbortSignal,
    shown: () => void,
  ): Promise<ComputerGuideReason> {
    const end = (reason: ComputerGuideReason) => this.invalidate({ ...this.request, reason });
    const abort = () => end("stopped");
    const timer = setTimeout(() => end("expired"), COMPUTER_GUIDE_LIMITS.waitMs);
    signal.addEventListener("abort", abort, { once: true });
    try {
      signal.throwIfAborted();
      const result = await backend.guide(this.request, signal);
      signal.throwIfAborted();
      if (
        result.guideId !== this.request.guideId ||
        result.observationId !== this.request.observationId
      )
        throw new Error("COMPUTER_GUIDE_RESPONSE");
      if (!this.reason) shown();
      return await this.changed;
    } finally {
      clearTimeout(timer);
      signal.removeEventListener("abort", abort);
      // Matching identity makes a late clear harmless to a newer task's layer.
      await backend.clearGuide(this.request.guideId).catch((error: unknown) => {
        if (!signal.aborted) throw error;
      });
    }
  }
}

/** Let the application process the user's input before requesting the next independent frame. */
export function settleComputerGuide(signal: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const abort = () => {
      clearTimeout(timer);
      reject(new Error("COMPUTER_AUTHORITY"));
    };
    const timer = setTimeout(() => {
      signal.removeEventListener("abort", abort);
      resolve();
    }, COMPUTER_GUIDE_LIMITS.settleMs);
    signal.addEventListener("abort", abort, { once: true });
    if (signal.aborted) abort();
  });
}
