import type { PromptOrigin } from "../../shared/agent/inputOrigin";
import { COMPUTER_GUIDE_LIMITS } from "../../shared/computer/guide";
import { COMPUTER_GUIDE_REQUEST_LIMITS } from "../../shared/computer/guideRequest";
import type {
  ComputerPermission,
  ComputerServiceRequest,
  ComputerServiceResult,
} from "../../shared/computer/tasks";
import { COMPUTER_TASK_LIMITS } from "../../shared/computer/tasks";
import { getPlanBridge } from "../native/plan/bridge";
import { callNativeService } from "../native/serviceClient";

/** Kept across adapter reloads; authority always comes from the bound host and current input. */
export class ComputerTaskService {
  private origin?: PromptOrigin;
  private awaitingSdkInput = false;
  private closed = false;
  private pending = 0;
  private permission: () => ComputerPermission | null = () => null;
  bindPermission(resolve: () => ComputerPermission | null): void {
    this.permission = resolve;
  }
  get activeCount(): number {
    return this.pending;
  }

  acceptInput(origin?: PromptOrigin): void {
    this.origin = origin?.source === "local" ? origin : undefined;
    this.awaitingSdkInput = this.origin !== undefined;
  }
  async acceptSdkInput(source: string): Promise<void> {
    if (!this.origin) return;
    if (source === "rpc" && this.awaitingSdkInput) {
      this.awaitingSdkInput = false;
      return;
    }
    // SDK extension-generated follow-up/steer input also cannot inherit a local turn.
    const origin = this.origin;
    this.settle();
    await this.cancel(origin.id);
  }
  async run(
    request:
      | Omit<Extract<ComputerServiceRequest, { action: "requestGuide" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "observe" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "locate" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "demo" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "act" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "finish" }>, "inputId">,
    signal?: AbortSignal,
  ): Promise<ComputerServiceResult> {
    const origin = this.origin;
    if (this.closed || !origin || this.awaitingSdkInput) throw new Error("COMPUTER_AUTHORITY");
    const permission = this.permission();
    if (permission === null) throw new Error("COMPUTER_UNAVAILABLE");
    if (
      request.action === "act" &&
      (getPlanBridge()?.getMode() === "plan" || permission !== "write")
    )
      throw new Error("COMPUTER_PLAN");
    signal?.throwIfAborted();
    const cancel = () => {
      // The generic service client only cancels its local wait. Send a separate host revocation.
      void this.cancel(origin.id);
    };
    signal?.addEventListener("abort", cancel, { once: true });
    this.pending++;
    try {
      const result = await callNativeService(
        { service: "computer", request: { ...request, inputId: origin.id } },
        signal,
        request.action === "requestGuide"
          ? { timeoutMs: COMPUTER_GUIDE_REQUEST_LIMITS.transportMs }
          : request.action === "act"
            ? { timeoutMs: COMPUTER_TASK_LIMITS.confirmationMs + 20_000 }
            : request.action === "demo" && request.step.annotations
              ? { timeoutMs: COMPUTER_GUIDE_LIMITS.waitMs + 20_000 }
              : undefined,
      );
      signal?.throwIfAborted();
      if (this.closed || this.origin !== origin || this.permission() !== permission)
        throw new Error("COMPUTER_AUTHORITY");
      return result.value;
    } catch (error) {
      if (
        !(
          error instanceof Error &&
          [
            "COMPUTER_STALE_OBSERVATION",
            "COMPUTER_GUIDE_FOREGROUND",
            "COMPUTER_GUIDE_BOUNDS",
            "COMPUTER_PLAN",
            "COMPUTER_PERMISSION",
            "COMPUTER_MODE",
            "COMPUTER_BACKGROUND_ACTION",
            "COMPUTER_BUSY",
            "COMPUTER_DUPLICATE",
          ].includes(error.message)
        )
      )
        await this.cancel(origin.id);
      throw error;
    } finally {
      this.pending--;
      signal?.removeEventListener("abort", cancel);
    }
  }
  private async cancel(inputId: string): Promise<void> {
    await callNativeService({ service: "computer", request: { action: "cancel", inputId } }).catch(
      () => {},
    );
  }
  settle(): void {
    this.origin = undefined;
    this.awaitingSdkInput = false;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    const origin = this.origin;
    this.origin = undefined;
    if (origin) await this.cancel(origin.id);
  }
}
