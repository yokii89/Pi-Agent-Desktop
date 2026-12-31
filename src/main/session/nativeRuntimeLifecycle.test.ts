import { beforeEach, expect, it, vi } from "vitest";
import type { ExtensionUiBridge } from "../../runtime/extensionUiBridge";
import { openRuntime } from "../../runtime/sessionRuntime";
import type { AgentTarget } from "../../shared/agent/protocol";

const fixture = vi.hoisted(() => ({
  scopes: [] as object[],
  order: [] as string[],
  closeTasks: vi.fn(),
  abort: vi.fn(),
  disposeSdk: vi.fn(),
  flush: vi.fn(),
  bind: vi.fn(),
  extensions: vi.fn(async (..._args: unknown[]) => []),
}));
vi.mock("../../runtime/taskServices/scope", () => ({
  SessionTaskScope: class {
    constructor() {
      fixture.scopes.push(this);
    }
    close() {
      return fixture.closeTasks();
    }
  },
}));
vi.mock("../../runtime/runtimeSettings", () => ({
  runtimeSettings: () => ({ getShellPath: () => undefined, flush: fixture.flush }),
}));
vi.mock("../../runtime/native/index.js", () => ({ nativeExtensions: fixture.extensions }));
vi.mock("@earendil-works/pi-coding-agent", () => {
  const session = {
    abort: fixture.abort,
    bindExtensions: fixture.bind,
    extensionRunner: { getUIContext: () => ({}) },
    subscribe: () => () => {},
  };
  return {
    getAgentDir: () => "fixture-agent",
    initTheme: vi.fn(),
    SettingsManager: { inMemory: () => ({ flush: fixture.flush }) },
    SessionManager: { create: () => ({}), inMemory: () => ({}) },
    createCodemodeExtension: vi.fn(),
    createToolSearchExtension: vi.fn(),
    createMcpExtension: vi.fn(),
    createAgentSessionServices: async (options: { settingsManager: object }) => ({
      settingsManager: options.settingsManager,
      diagnostics: [],
      resourceLoader: { getExtensions: () => ({ errors: [] }) },
      modelRuntime: { settleCredentialWrites: vi.fn() },
    }),
    createAgentSessionFromServices: async () => ({ session }),
    createAgentSessionRuntime: async (
      create: (options: object) => Promise<object>,
      options: object,
    ) => ({
      ...(await create(options)),
      dispose: fixture.disposeSdk,
    }),
  };
});

beforeEach(() => {
  vi.clearAllMocks();
  fixture.scopes.length = 0;
  fixture.order.length = 0;
  fixture.abort.mockImplementation(async () => {
    fixture.order.push("abort");
  });
  fixture.closeTasks.mockImplementation(async () => {
    fixture.order.push("tasks");
  });
  fixture.disposeSdk.mockImplementation(async () => {
    fixture.order.push("sdk");
  });
  fixture.flush.mockImplementation(async () => {
    fixture.order.push("settings");
  });
  fixture.bind.mockResolvedValue(undefined);
});

function open(target: AgentTarget = { kind: "create" }) {
  const ui = { close: vi.fn(), context: () => ({}) } as unknown as ExtensionUiBridge;
  return openRuntime(target, ui, vi.fn(), vi.fn());
}

it.each<AgentTarget>([{ kind: "models" }, { kind: "worker", extensionPaths: [] }])(
  "does not create session task ownership for $kind",
  async (target) => {
    const runtime = await open(target);
    expect(fixture.scopes).toHaveLength(0);
    if (target.kind === "models")
      expect(fixture.extensions).toHaveBeenCalledWith(
        expect.anything(),
        "models",
        undefined,
        undefined,
      );
    else expect(fixture.extensions).not.toHaveBeenCalled();
    await runtime.dispose();
    expect(fixture.closeTasks).not.toHaveBeenCalled();
  },
);

it("aborts the parent, drains tasks, and then releases SDK services only once", async () => {
  const runtime = await open();
  expect(fixture.scopes).toHaveLength(1);
  expect(fixture.extensions).toHaveBeenCalledWith(
    expect.anything(),
    "session",
    undefined,
    fixture.scopes[0],
  );
  let finish!: () => void;
  fixture.closeTasks.mockImplementationOnce(
    () =>
      new Promise<void>((resolve) => {
        fixture.order.push("tasks");
        finish = resolve;
      }),
  );
  const closing = runtime.dispose();
  expect(runtime.dispose()).toBe(closing);
  await vi.waitFor(() => expect(fixture.order).toEqual(["abort", "tasks"]));
  expect(fixture.disposeSdk).not.toHaveBeenCalled();
  finish();
  await closing;
  expect(fixture.order).toEqual(["abort", "tasks", "sdk", "settings"]);
});

it.each(["abort", "closeTasks", "disposeSdk"] as const)(
  "continues teardown when %s fails",
  async (operation) => {
    const runtime = await open();
    fixture[operation].mockRejectedValueOnce(new Error("shutdown failure"));
    await expect(runtime.dispose()).rejects.toThrow("shutdown failure");
    expect(fixture.abort).toHaveBeenCalledOnce();
    expect(fixture.closeTasks).toHaveBeenCalledOnce();
    expect(fixture.disposeSdk).toHaveBeenCalledOnce();
    expect(fixture.flush).toHaveBeenCalledOnce();
  },
);

it("drains tasks and SDK services if initial extension binding fails", async () => {
  fixture.bind.mockRejectedValueOnce(new Error("binding failure"));
  await expect(open()).rejects.toThrow("binding failure");
  expect(fixture.order).toEqual(["abort", "tasks", "sdk", "settings"]);
});
