import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { beforeEach, expect, it, vi } from "vitest";
import {
  computerPermission,
  invalidateComputerAccess,
  subscribeComputerAccess,
} from "../../runtime/computerAccess";
import { setPlanBridge } from "../../runtime/native/plan/bridge";
import { runCommand } from "../../runtime/sessionCommands";
import { ComputerTaskService } from "../../runtime/taskServices/computer";
import { SessionTaskScope } from "../../runtime/taskServices/scope";
import { COMPUTER_GUIDE_REQUEST_LIMITS } from "../../shared/computer/guideRequest";
import type { NativeServiceCall } from "../../shared/nativeServices";
import { nativeServiceError } from "./nativeServiceError";

function serviceWithReadAccess() {
  const service = new ComputerTaskService();
  service.bindPermission(() => "read");
  return service;
}

const f = vi.hoisted(() => ({ call: vi.fn() }));
vi.mock("../../runtime/native/serviceClient", () => ({
  callNativeService: (...args: unknown[]) => f.call(...args),
}));
beforeEach(() => {
  setPlanBridge(undefined);
  f.call.mockReset().mockResolvedValue({ service: "computer", value: { kind: "cancelled" } });
});

it("missing and non-local Runtime input cannot call the host desktop service", async () => {
  const service = serviceWithReadAccess();
  for (const origin of [
    undefined,
    { id: "r", source: "remote" as const },
    { id: "u", source: "unknown" as const },
  ]) {
    service.acceptInput(origin);
    await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
  }
  expect(f.call).not.toHaveBeenCalled();
});
it("a trusted Guide steer preserves only its original read turn and never grants a general busy-input exemption", async () => {
  const scope = new SessionTaskScope();
  const service = scope.get("computer", () => serviceWithReadAccess());
  service.acceptInput({ id: "original", source: "local" });
  await service.acceptSdkInput("rpc");
  let finish!: (value: unknown) => void;
  f.call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        finish = resolve;
      }),
  );
  const demo = service.run({
    action: "demo",
    callId: "live-call",
    step: {
      observationId: "observation",
      description: "Wait",
      annotations: [{ kind: "box", elementId: "element", label: "Click" }],
    },
  });
  const deliver = vi.fn(async () => {
    await service.acceptSdkInput("rpc");
    return "queued";
  });
  for (const [inputId, callId, source] of [
    ["old", "live-call", "local"],
    ["original", "old", "local"],
    ["original", "live-call", "remote"],
    ["original", "live-call", "unknown"],
  ] as const) {
    await expect(
      service.feedback(inputId, callId, { id: "voice", source }, deliver),
    ).rejects.toThrow("VOICE_GUIDE_CHANGED");
  }
  expect(deliver).not.toHaveBeenCalled();
  const session = {
    isStreaming: true,
    isCompacting: false,
    pendingMessageCount: 0,
    steer: deliver,
  };
  const command = {
    op: "guideFeedback" as const,
    message: "I need help",
    inputId: "original",
    callId: "live-call",
    origin: { id: "voice", source: "local" as const },
  };
  await expect(
    runCommand(session as unknown as AgentSession, command, vi.fn(), scope),
  ).resolves.toEqual({ disposition: "queued" });
  expect(deliver).toHaveBeenCalledWith("I need help", undefined, { source: "rpc" });
  await expect(
    service.run({
      action: "act",
      callId: "write",
      step: {
        observationId: "observation",
        description: "No upgrade",
        action: { kind: "click", elementId: "element" },
      },
    }),
  ).rejects.toThrow("COMPUTER_PLAN");
  finish({ value: { kind: "demo", injected: false } });
  await demo;
  await expect(
    runCommand(session as unknown as AgentSession, command, vi.fn(), scope),
  ).rejects.toThrow("VOICE_GUIDE_CHANGED");
  await service.run({ action: "observe" });
  await service.acceptSdkInput("extension");
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
  await scope.close();
});
it.each([{ isStreaming: false }, { isCompacting: true }, { pendingMessageCount: 1 }])(
  "Guide feedback refuses non-waiting SDK state: %o",
  async (change) => {
    const scope = new SessionTaskScope();
    const feedback = vi.spyOn(
      scope.get("computer", () => serviceWithReadAccess()),
      "feedback",
    );
    const session = { isStreaming: true, isCompacting: false, pendingMessageCount: 0, ...change };
    await expect(
      runCommand(
        session as AgentSession,
        {
          op: "guideFeedback",
          message: "feedback",
          inputId: "local",
          callId: "call",
          origin: { id: "voice", source: "local" },
        },
        vi.fn(),
        scope,
      ),
    ).rejects.toThrow("VOICE_GUIDE_CHANGED");
    expect(feedback).not.toHaveBeenCalled();
    await scope.close();
  },
);
it("reserves the Guide transport budget only for the original waiting tool", async () => {
  const service = serviceWithReadAccess();
  service.acceptInput({ id: "original-local", source: "local" });
  await service.acceptSdkInput("rpc");
  const query = { applicationHint: "Excel", purpose: "Export PDF" };
  await service.run({ action: "requestGuide", callId: "guide-call", query });
  expect(f.call).toHaveBeenLastCalledWith(
    {
      service: "computer",
      request: { action: "requestGuide", callId: "guide-call", query, inputId: "original-local" },
    },
    undefined,
    { timeoutMs: COMPUTER_GUIDE_REQUEST_LIMITS.transportMs },
  );
  await service.run({ action: "observe" });
  expect(f.call).toHaveBeenLastCalledWith(
    { service: "computer", request: { action: "observe", inputId: "original-local" } },
    undefined,
    undefined,
  );
  await service.acceptSdkInput("extension");
  await expect(service.run({ action: "requestGuide", callId: "followup", query })).rejects.toThrow(
    "COMPUTER_AUTHORITY",
  );
});
it("can reobserve after a stale Guide result crosses the host bridge without cancelling its original share", async () => {
  const service = serviceWithReadAccess();
  service.acceptInput({ id: "local", source: "local" });
  await service.acceptSdkInput("rpc");
  f.call.mockImplementationOnce((call: NativeServiceCall) =>
    Promise.reject(new Error(nativeServiceError(call, new Error("COMPUTER_STALE_OBSERVATION")))),
  );
  await expect(
    service.run({
      action: "demo",
      step: {
        observationId: "old",
        description: "Guide",
        annotations: [{ kind: "box", elementId: "old-control", label: "Next" }],
      },
    }),
  ).rejects.toThrow("COMPUTER_STALE_OBSERVATION");
  expect(f.call).toHaveBeenCalledOnce();
  f.call.mockResolvedValueOnce({ service: "computer", value: { kind: "observation" } });
  await expect(service.run({ action: "observe" })).resolves.toMatchObject({ kind: "observation" });
});
it("propagates cancellation to the host independently of the local aborted wait", async () => {
  const service = serviceWithReadAccess();
  service.acceptInput({ id: "local-1", source: "local" });
  await service.acceptSdkInput("rpc");
  const abort = new AbortController();
  let finish!: () => void;
  f.call.mockImplementation((call: NativeServiceCall) =>
    call.service === "computer" && call.request.action === "observe"
      ? new Promise((resolve) => {
          finish = () => resolve({ service: "computer", value: { kind: "observation" } });
        })
      : Promise.resolve({ service: "computer", value: { kind: "cancelled" } }),
  );
  const request = service.run({ action: "observe" }, abort.signal);
  const rejected = expect(request).rejects.toThrow();
  expect(service.activeCount).toBe(1);
  abort.abort();
  expect(f.call).toHaveBeenCalledWith({
    service: "computer",
    request: { action: "cancel", inputId: "local-1" },
  });
  finish();
  await rejected;
  expect(service.activeCount).toBe(0);
});
it("keeps the service across adapter reloads and rejects late results after input changes or scope shutdown", async () => {
  const scope = new SessionTaskScope();
  const service = scope.get("computer", () => new ComputerTaskService());
  service.bindPermission(() => "read");
  expect(
    scope.get("computer", () => {
      throw new Error("recreated");
    }),
  ).toBe(service);
  expect(scope.find("computer")).toBe(service);
  service.acceptInput({ id: "one", source: "local" });
  await service.acceptSdkInput("rpc");
  let finish!: () => void;
  f.call.mockImplementation((call: NativeServiceCall) =>
    call.service === "computer" && call.request.action === "observe"
      ? new Promise((resolve) => {
          finish = () => resolve({ service: "computer", value: { kind: "observation" } });
        })
      : Promise.resolve({ service: "computer", value: { kind: "cancelled" } }),
  );
  const request = service.run({ action: "observe" });
  const rejected = expect(request).rejects.toThrow("COMPUTER_AUTHORITY");
  service.acceptInput({ id: "two", source: "local" });
  finish();
  await rejected;
  await scope.close();
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
});

it("SDK rpc alone cannot grant authority, and extension-generated follow-up revokes the host before it can run", async () => {
  const service = serviceWithReadAccess();
  await service.acceptSdkInput("rpc");
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
  service.acceptInput({ id: "local", source: "local" });
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
  await service.acceptSdkInput("rpc");
  await service.acceptSdkInput("extension");
  expect(f.call).toHaveBeenCalledWith({
    service: "computer",
    request: { action: "cancel", inputId: "local" },
  });
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_AUTHORITY");
});

it("uses actual Runtime tools and plan state, including retained services and extension restrictions", async () => {
  const scope = new SessionTaskScope();
  scope.get("computer", () => new ComputerTaskService());
  let tools = ["computer_observe", "computer_locate", "computer_act"];
  const session = { getActiveToolNames: () => tools } as AgentSession;
  expect(computerPermission(session, scope)).toBe("write");
  tools = tools.filter((name) => name !== "computer_act");
  expect(computerPermission(session, scope)).toBe("read");
  tools = ["computer_act"];
  expect(computerPermission(session, scope)).toBeNull();
  tools = ["computer_observe", "computer_locate", "computer_act"];
  setPlanBridge({
    isLoaded: () => true,
    getMode: () => "plan",
    toggleMode: async () => "plan",
    openModelUI: async () => {},
  });
  expect(computerPermission(session, scope)).toBe("read");
  setPlanBridge(undefined);
  await scope.close();
});

it("requires bound Runtime permissions even for local input and rejects write tools under read access", async () => {
  const service = new ComputerTaskService();
  service.acceptInput({ id: "local", source: "local" });
  await service.acceptSdkInput("rpc");
  await expect(service.run({ action: "observe" })).rejects.toThrow("COMPUTER_UNAVAILABLE");
  service.bindPermission(() => "read");
  await expect(
    service.run({
      action: "act",
      callId: "write",
      step: {
        observationId: "old",
        description: "Write",
        action: { kind: "click", elementId: "element" },
      },
    }),
  ).rejects.toThrow("COMPUTER_PLAN");
  expect(f.call).not.toHaveBeenCalled();
});

it("notifies invalidation before plan tool changes and discards a late Runtime result", async () => {
  const service = serviceWithReadAccess();
  service.acceptInput({ id: "local", source: "local" });
  await service.acceptSdkInput("rpc");
  let release!: (value: unknown) => void;
  f.call.mockImplementationOnce(
    () =>
      new Promise((resolve) => {
        release = resolve;
      }),
  );
  const pending = service.run({ action: "observe" });
  const rejected = expect(pending).rejects.toThrow("COMPUTER_AUTHORITY");
  const unlisten = subscribeComputerAccess(() => service.settle());
  try {
    invalidateComputerAccess();
  } finally {
    unlisten();
  }
  release({ value: { kind: "observation" } });
  await rejected;
});
