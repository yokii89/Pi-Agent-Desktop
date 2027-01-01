import type { AgentSession } from "@earendil-works/pi-coding-agent";
import { beforeEach, expect, it, vi } from "vitest";
import {
  computerPermission,
  invalidateComputerAccess,
  subscribeComputerAccess,
} from "../../runtime/computerAccess";
import { setPlanBridge } from "../../runtime/native/plan/bridge";
import { ComputerTaskService } from "../../runtime/taskServices/computer";
import { SessionTaskScope } from "../../runtime/taskServices/scope";
import { COMPUTER_GUIDE_REQUEST_LIMITS } from "../../shared/computer/guideRequest";
import type { NativeServiceCall } from "../../shared/nativeServices";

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
