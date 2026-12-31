import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { TelegramService } from "./telegramService";

const mock = vi.hoisted(() => ({
  dir: "",
  enabled: true,
  project: "one",
  header: "original",
  child: {},
  ready: vi.fn(),
  deliver: vi.fn(),
  poll: vi.fn(),
  identity: vi.fn(),
}));
vi.mock("electron", () => ({ app: { getPath: () => mock.dir } }));
vi.mock("../session/piInfo", () => ({ getPiAgentDir: () => mock.dir }));
vi.mock("../session/piSession", () => ({
  getLiveSessionFile: () => "saved.jsonl",
  getSessionProcessToken: () => mock.child,
  liveSessionIdForFile: () => null,
  deliverTelegram: mock.deliver,
}));
vi.mock("../session/sessionHistory", () => ({
  resolveSessionFile: (file: string) => file,
  getSessionMeta: async () => ({ header: { id: mock.header, cwd: mock.dir } }),
  listAllSessions: async () => [],
}));
vi.mock("../session/runtimeCoordinator", () => ({ ensureSessionReady: mock.ready }));
vi.mock("../settings/settings", () => ({
  getSettings: () => ({
    nativeFeatures: { telegram: mock.enabled },
    projects: [{ id: mock.project, dir: mock.dir }],
  }),
}));
vi.mock("../../runtime/native/telegram/lib/telegram-api", () => ({
  createDefaultTelegramBridgeApiRuntime: () => ({
    deleteWebhook: async () => true,
    getUpdates: mock.poll,
  }),
  fetchTelegramBotIdentity: mock.identity,
}));
const account = {
  action: "connect",
  file: "saved.jsonl",
  userId: 42,
  token: "123:fake_token",
} as const;
const bot = { ok: true, result: { id: 123, username: "sample", is_bot: true } };
const update = (user: number) => ({
  update_id: user,
  message: {
    from: { id: user, is_bot: false },
    chat: { id: user, type: "private" },
    message_id: 1,
    text: "hello",
  },
});
let service: TelegramService;
beforeEach(() => {
  mock.dir = mkdtempSync(join(tmpdir(), "pidesk-telegram-"));
  mock.enabled = true;
  mock.project = "one";
  mock.header = "original";
  vi.resetAllMocks();
  mock.identity.mockResolvedValue(bot);
  mock.ready.mockResolvedValue({ sessionId: "runtime" });
  mock.deliver.mockResolvedValue(null);
  mock.poll.mockImplementation((body: { offset: number }, signal: AbortSignal) =>
    body.offset === -1
      ? Promise.resolve([])
      : new Promise((_, reject) =>
          signal.addEventListener("abort", () => reject(signal.reason), { once: true }),
        ),
  );
  service = new TelegramService();
});
afterEach(() => {
  service.dispose();
  rmSync(mock.dir, { recursive: true, force: true });
});
it("keeps a bot online across application restarts without eagerly starting a session", async () => {
  const status = await service.request(account);
  expect(JSON.stringify(status)).not.toContain(account.token);
  expect(readFileSync(join(mock.dir, "telegram-binding.json"), "utf8")).not.toContain(
    account.token,
  );
  await vi.waitFor(() => expect(mock.poll).toHaveBeenCalledTimes(2));
  service.dispose();
  expect(mock.poll.mock.calls[1][1].aborted).toBe(true);
  service = new TelegramService();
  mock.poll.mockResolvedValueOnce([]).mockResolvedValueOnce([update(41), update(42)]);
  await service.restore();
  expect(mock.ready).not.toHaveBeenCalled();
  await vi.waitFor(() => expect(mock.deliver).toHaveBeenCalledTimes(1));
  expect(mock.ready).toHaveBeenCalledWith(
    expect.objectContaining({ sessionFile: account.file, cwd: mock.dir }),
  );
  expect(mock.deliver).toHaveBeenCalledWith(
    "runtime",
    expect.objectContaining({ update: update(42), batch: [update(42)] }),
  );
  expect(
    JSON.parse(readFileSync(join(mock.dir, "telegram.json"), "utf8")).profiles.default.lastUpdateId,
  ).toBe(42);
  await service.request({ action: "stop" });
  service.dispose();
  service = new TelegramService();
  await service.restore();
  expect((await service.request({ action: "status" })).state).toBe("off");
});
it("does not start a target for other senders or follow a replaced project", async () => {
  mock.poll.mockResolvedValueOnce([]).mockResolvedValueOnce([update(40)]);
  await service.request(account);
  await vi.waitFor(() => expect(mock.poll).toHaveBeenCalledTimes(3));
  expect(mock.ready).not.toHaveBeenCalled();
  mock.project = "two";
  service.reconcile();
  expect(mock.poll.mock.calls[2][1].aborted).toBe(true);
  expect((await service.request({ action: "status" })).state).toBe("off");
});
it("invalidates pending bot validation on disable", async () => {
  let finish = (_result: typeof bot) => {};
  mock.identity.mockReturnValueOnce(
    new Promise((resolve) => {
      finish = resolve;
    }),
  );
  const pending = service.request(account);
  await vi.waitFor(() => expect(mock.identity).toHaveBeenCalled());
  mock.enabled = false;
  service.reconcile();
  finish(bot);
  await expect(pending).rejects.toThrow();
  expect(mock.poll).not.toHaveBeenCalled();
});
