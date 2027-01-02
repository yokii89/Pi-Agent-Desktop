import type { PromptOrigin } from "../../shared/agent/inputOrigin";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionDecision,
  type ComputerCompletionReview,
} from "../../shared/computer/completion";
import { isRecoverableComputerError } from "../../shared/computer/errors";
import type {
  ComputerPermission,
  ComputerServiceRequest,
  ComputerServiceResult,
} from "../../shared/computer/tasks";
import { getPlanBridge } from "../native/plan/bridge";
import { callNativeService } from "../native/serviceClient";

/** Kept across adapter reloads; authority always comes from the bound host and current input. */
export class ComputerTaskService {
  private origin?: PromptOrigin;
  private awaitingSdkInput = false;
  private closed = false;
  private pending = 0;
  private completionGoal?: string;
  private reviews = new Set<AbortController>();
  private permission: () => ComputerPermission | null = () => null;
  bindPermission(resolve: () => ComputerPermission | null): void {
    this.permission = resolve;
  }
  get activeCount(): number {
    return this.pending;
  }

  acceptInput(origin?: PromptOrigin): void {
    this.cancelReviews();
    this.completionGoal = undefined;
    this.origin = origin?.source === "local" ? origin : undefined;
    this.awaitingSdkInput = this.origin !== undefined;
  }
  async acceptSdkInput(source: string, text?: string): Promise<void> {
    if (!this.origin) return;
    if (source === "rpc" && this.awaitingSdkInput) {
      this.awaitingSdkInput = false;
      this.completionGoal =
        text && text.length <= COMPUTER_COMPLETION_LIMITS.goal ? text : undefined;
      return;
    }
    // SDK extension-generated follow-up/steer input also cannot inherit a local turn.
    const origin = this.origin;
    this.settle();
    await this.cancel(origin.id);
  }
  async run(
    request:
      | Omit<Extract<ComputerServiceRequest, { action: "windows" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "selectWindow" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "observe" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "locate" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "act" }>, "inputId">
      | Omit<Extract<ComputerServiceRequest, { action: "finish" }>, "inputId">,
    signal?: AbortSignal,
    verify?: (
      review: ComputerCompletionReview,
      goal: string,
      signal: AbortSignal,
    ) => Promise<ComputerCompletionDecision>,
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
    let reviewAbort: AbortController | undefined;
    const current = () => {
      signal?.throwIfAborted();
      if (this.closed || this.origin !== origin || this.permission() !== permission)
        throw new Error("COMPUTER_AUTHORITY");
    };
    try {
      let result = await callNativeService(
        {
          service: "computer",
          request: { ...request, inputId: origin.id, goal: this.completionGoal },
        },
        signal,
        // Local consent and pause waits have no task deadline; individual native calls remain bounded.
        { timeoutMs: null },
      );
      current();
      while (result.value.kind === "finishReview") {
        if (request.action !== "finish") throw new Error("COMPUTER_RESPONSE");
        if (reviewAbort) this.reviews.delete(reviewAbort);
        reviewAbort = new AbortController();
        this.reviews.add(reviewAbort);
        const reviewSignal = signal
          ? AbortSignal.any([signal, reviewAbort.signal])
          : reviewAbort.signal;
        const decision =
          verify && this.completionGoal
            ? await verify(result.value.review, this.completionGoal, reviewSignal)
            : { status: "unavailable" as const };
        reviewSignal.throwIfAborted();
        current();
        const completed = await callNativeService(
          {
            service: "computer",
            request: {
              action: "completeReview",
              inputId: origin.id,
              reviewId: result.value.review.id,
              decision,
              callId: request.callId,
            },
          },
          signal,
          { timeoutMs: null },
        );
        current();
        if (completed.value.kind !== "finish" && completed.value.kind !== "finishReview")
          throw new Error("COMPUTER_RESPONSE");
        result = completed;
      }
      return result.value;
    } catch (error) {
      if (!(error instanceof Error && isRecoverableComputerError(error.message)))
        await this.cancel(origin.id);
      throw error;
    } finally {
      if (reviewAbort) this.reviews.delete(reviewAbort);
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
    this.cancelReviews();
    this.completionGoal = undefined;
    this.origin = undefined;
    this.awaitingSdkInput = false;
  }
  async close(): Promise<void> {
    if (this.closed) return;
    this.closed = true;
    this.cancelReviews();
    this.completionGoal = undefined;
    const origin = this.origin;
    this.origin = undefined;
    if (origin) await this.cancel(origin.id);
  }
  private cancelReviews(): void {
    for (const review of this.reviews) review.abort();
    this.reviews.clear();
  }
}
