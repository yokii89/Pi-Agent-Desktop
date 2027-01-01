import type { PromptOrigin } from "../../shared/agent/inputOrigin";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionDecision,
  type ComputerCompletionReview,
} from "../../shared/computer/completion";
import { isRecoverableComputerError } from "../../shared/computer/errors";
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
  private completionGoal?: string;
  private reviews = new Set<AbortController>();
  private guideCall?: { inputId: string; callId: string };
  private feedbackInput?: PromptOrigin;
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
    if (source === "rpc" && this.feedbackInput) {
      this.feedbackInput = undefined;
      return;
    }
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
  /** Only a trusted host command for this still-running Guide may steer without replacing its turn. */
  async feedback(
    inputId: string,
    callId: string,
    origin: PromptOrigin,
    deliver: () => Promise<unknown>,
  ): Promise<unknown> {
    if (
      this.closed ||
      this.feedbackInput ||
      origin.source !== "local" ||
      !origin.id ||
      this.origin?.id !== inputId ||
      this.guideCall?.inputId !== inputId ||
      this.guideCall.callId !== callId ||
      this.permission() === null
    )
      throw new Error("VOICE_GUIDE_CHANGED");
    this.feedbackInput = origin;
    try {
      return await deliver();
    } finally {
      this.feedbackInput = undefined;
    }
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
    const guideCall =
      request.action === "demo" && request.step.annotations && request.callId
        ? { inputId: origin.id, callId: request.callId }
        : undefined;
    if (guideCall) this.guideCall = guideCall;
    let reviewAbort: AbortController | undefined;
    const current = () => {
      signal?.throwIfAborted();
      if (this.closed || this.origin !== origin || this.permission() !== permission)
        throw new Error("COMPUTER_AUTHORITY");
    };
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
      current();
      if (result.value.kind === "finishReview") {
        if (request.action !== "finish") throw new Error("COMPUTER_RESPONSE");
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
            },
          },
          signal,
        );
        current();
        if (completed.value.kind !== "finish") throw new Error("COMPUTER_RESPONSE");
        return completed.value;
      }
      return result.value;
    } catch (error) {
      if (!(error instanceof Error && isRecoverableComputerError(error.message)))
        await this.cancel(origin.id);
      throw error;
    } finally {
      if (reviewAbort) this.reviews.delete(reviewAbort);
      if (guideCall && this.guideCall === guideCall) this.guideCall = undefined;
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
    this.guideCall = undefined;
    this.feedbackInput = undefined;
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
