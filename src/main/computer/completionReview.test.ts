import type { ExtensionToolContext } from "@earendil-works/pi-coding-agent";
import { afterEach, expect, it, vi } from "vitest";
import { verifyComputerCompletion } from "../../runtime/native/computer/completion";
import {
  createBusyRetryStreamFn,
  type ProviderStreamSimple,
} from "../../runtime/native/retry/retryStream";
import { ComputerTaskService } from "../../runtime/taskServices/computer";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionReview,
  type ComputerCompletionVerdict,
} from "../../shared/computer/completion";
import type { ComputerObservation } from "../../shared/computer/protocol";

const transport = vi.hoisted(() => vi.fn());
vi.mock("../../runtime/native/serviceClient", () => ({
  callNativeService: (...args: unknown[]) => transport(...args),
}));
afterEach(() => {
  vi.useRealTimers();
  transport.mockReset();
});

const frame = (id: string): ComputerObservation => ({
  observationId: id,
  target: { pid: 42, hwnd: "111", created: "222" },
  captureStartedAtMs: 1000,
  capturedAtMs: 1001,
  geometry: { bounds: [0, 0, 100, 100], dpi: 96, width: 100, height: 100 },
  image: { mimeType: "image/jpeg", base64: "/9j/" },
  elements: [],
});
const review = (visual = false): ComputerCompletionReview => ({
  id: "review-1",
  summary: "Check the final total",
  criteria: [
    {
      kind: visual ? "visual" : "semantic",
      condition: "The total equals the sum of the line items",
    },
  ],
  baseline: frame("before"),
  observation: frame("after"),
});
const verdict: ComputerCompletionVerdict = {
  goal: "met",
  criteria: [{ before: "not_met", after: "met", evidence: "The displayed total equals 35" }],
};
function context(answer = JSON.stringify(verdict)) {
  const stream = vi.fn(() => ({
    result: async () => ({ stopReason: "stop", content: [{ type: "text", text: answer }] }),
  }));
  return {
    stream,
    ctx: {
      model: { id: "current-model", input: ["text", "image"] },
      modelRegistry: { streamSimple: stream },
    } as unknown as Pick<ExtensionToolContext, "model" | "modelRegistry">,
  };
}

it.each([false, true])(
  "uses only the current authenticated model for a tool-free review (visual %s)",
  async (visual) => {
    const f = context();
    await expect(
      verifyComputerCompletion(
        f.ctx,
        review(visual),
        "Calculate the invoice total",
        new AbortController().signal,
      ),
    ).resolves.toEqual({ status: "reviewed", verdict });
    expect(f.stream).toHaveBeenCalledOnce();
    const [model, input, options] = f.stream.mock.calls[0] as unknown as [
      object,
      { messages: { content: { type: string }[] }[] },
      object,
    ];
    expect(model).toBe(f.ctx.model);
    expect(options).toMatchObject({
      toolChoice: "none",
      maxRetries: 0,
      disableContinuation: true,
      sessionId: "computer-review-review-1",
    });
    expect(JSON.stringify(input)).not.toContain("hwnd");
    expect(JSON.stringify(input)).not.toContain("created");
    expect(input.messages).toHaveLength(1);
    expect(input.messages[0].content.filter((c) => c.type === "image")).toHaveLength(
      visual ? 2 : 0,
    );
    expect(JSON.stringify(input)).toContain("Calculate the invoice total");
  },
);

it.each([
  "not JSON",
  JSON.stringify({ goal: "met", criteria: [] }),
  JSON.stringify({ ...verdict, approved: true }),
])("rejects malformed review output: %s", async (answer) => {
  const f = context(answer);
  await expect(
    verifyComputerCompletion(f.ctx, review(), "Calculate total", new AbortController().signal),
  ).resolves.toEqual({ status: "invalid" });
});

it("refuses visual review without images or model support and never falls back to other models", async () => {
  const f = context();
  const r = review(true);
  r.observation = { ...r.observation, source: "uia", image: undefined };
  await expect(
    verifyComputerCompletion(f.ctx, r, "Calculate total", new AbortController().signal),
  ).resolves.toEqual({ status: "unavailable" });
  const ctx = { ...f.ctx, model: { ...f.ctx.model, input: ["text"] } } as typeof f.ctx;
  await expect(
    verifyComputerCompletion(ctx, review(true), "Calculate total", new AbortController().signal),
  ).resolves.toEqual({ status: "unavailable" });
  expect(f.stream).not.toHaveBeenCalled();
});

it("bounds a stuck provider and discards late success", async () => {
  vi.useFakeTimers();
  const f = context();
  let release!: (value: { stopReason: string; content: { type: string; text: string }[] }) => void;
  f.stream.mockReturnValue({
    result: () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  } as ReturnType<typeof f.stream>);
  const pending = verifyComputerCompletion(
    f.ctx,
    review(),
    "Calculate total",
    new AbortController().signal,
  );
  await vi.advanceTimersByTimeAsync(COMPUTER_COMPLETION_LIMITS.inferenceMs);
  await expect(pending).resolves.toEqual({ status: "timeout" });
  release({ stopReason: "stop", content: [{ type: "text", text: JSON.stringify(verdict) }] });
  expect(f.stream).toHaveBeenCalledOnce();
});

it("cancels inference immediately even when the provider ignores abort", async () => {
  const f = context();
  f.stream.mockReturnValue({ result: () => new Promise(() => {}) } as ReturnType<typeof f.stream>);
  const abort = new AbortController();
  const pending = verifyComputerCompletion(f.ctx, review(), "Calculate total", abort.signal);
  const rejected = expect(pending).rejects.toThrow();
  abort.abort();
  await rejected;
});

it("does not let the shared busy-retry policy repeat an isolated completion request", () => {
  const direct = {} as ReturnType<ProviderStreamSimple>;
  const delegate = vi.fn<ProviderStreamSimple>(() => direct);
  const plan = vi.fn();
  const wait = vi.fn();
  const stream = createBusyRetryStreamFn({ delegate, plan, wait });
  const model = { id: "same-provider-model" } as Parameters<ProviderStreamSimple>[0];
  const context = { messages: [] } as unknown as Parameters<ProviderStreamSimple>[1];
  const options = { disableContinuation: true, maxRetries: 0 };
  expect(stream(model, context, options)).toBe(direct);
  expect(delegate).toHaveBeenCalledExactlyOnceWith(model, context, options);
  expect(plan).not.toHaveBeenCalled();
  expect(wait).not.toHaveBeenCalled();
});

async function serviceFixture(goal = "Calculate the original total") {
  const service = new ComputerTaskService();
  service.bindPermission(() => "write");
  service.acceptInput({ id: "local-input", source: "local" });
  await service.acceptSdkInput("rpc", goal);
  const r = review();
  transport
    .mockResolvedValue({ value: { kind: "finish", status: "verified" } })
    .mockResolvedValueOnce({ value: { kind: "finishReview", review: r } });
  const request = {
    action: "finish" as const,
    evidence: { observationId: "after", summary: r.summary, criteria: r.criteria },
  };
  return { service, request, r };
}
it("hides internal review evidence and binds completion to the original input across adapter reloads", async () => {
  const f = await serviceFixture();
  f.service.bindPermission(() => "write");
  const verify = vi.fn(async () => ({ status: "reviewed" as const, verdict }));
  await expect(f.service.run(f.request, undefined, verify)).resolves.toEqual({
    kind: "finish",
    status: "verified",
  });
  expect(verify).toHaveBeenCalledWith(f.r, "Calculate the original total", expect.any(AbortSignal));
  expect(transport).toHaveBeenLastCalledWith(
    {
      service: "computer",
      request: {
        action: "completeReview",
        inputId: "local-input",
        reviewId: f.r.id,
        decision: { status: "reviewed", verdict },
        callId: undefined,
      },
    },
    undefined,
    { timeoutMs: null },
  );
  expect(f.service.activeCount).toBe(0);
});
it("does not invent a goal when the original input is unavailable or too long", async () => {
  for (const goal of ["", "x".repeat(COMPUTER_COMPLETION_LIMITS.goal + 1)]) {
    const f = await serviceFixture(goal);
    const verify = vi.fn();
    await f.service.run(f.request, undefined, verify);
    expect(verify).not.toHaveBeenCalled();
    expect(transport).toHaveBeenLastCalledWith(
      {
        service: "computer",
        request: {
          action: "completeReview",
          inputId: "local-input",
          reviewId: f.r.id,
          decision: { status: "unavailable" },
          callId: undefined,
        },
      },
      undefined,
      { timeoutMs: null },
    );
  }
});
it("keeps a pending completion counted and refuses late verdicts after lifecycle settlement", async () => {
  const f = await serviceFixture();
  let release!: (value: unknown) => void;
  const verify = vi.fn(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = f.service.run(
    f.request,
    undefined,
    verify as Parameters<ComputerTaskService["run"]>[2],
  );
  await vi.waitFor(() => expect(verify).toHaveBeenCalledOnce());
  expect(f.service.activeCount).toBe(1);
  f.service.settle();
  const rejected = expect(pending).rejects.toThrow();
  release({ status: "reviewed", verdict });
  await rejected;
  expect(transport.mock.calls.some(([call]) => call.request.action === "completeReview")).toBe(
    false,
  );
  expect(f.service.activeCount).toBe(0);
});
