import { stat } from "node:fs/promises";
import { join } from "node:path";
import { app } from "electron";
import {
  createTelegramConfigStore,
  isValidTelegramProfileName,
  type TelegramConfigStore,
} from "../../runtime/native/telegram/lib/config";
import { fetchTelegramBotIdentity } from "../../runtime/native/telegram/lib/telegram-api";
import type { SessionId } from "../../shared/contribution";
import type { TelegramRequest, TelegramSnapshot } from "../../shared/nativeServices";
import { getPiAgentDir } from "../session/piInfo";
import {
  deliverTelegram,
  getLiveSessionFile,
  getSessionProcessToken,
  liveSessionIdForFile,
} from "../session/piSession";
import { ensureSessionReady } from "../session/runtimeCoordinator";
import { getSessionMeta, listAllSessions, resolveSessionFile } from "../session/sessionHistory";
import { readProfileObject, writeProfileObject } from "../settings/profileFile";
import { getSettings } from "../settings/settings";
import { TelegramTransport } from "./telegramTransport";

interface Destination {
  file: string;
  id: string;
  cwd: string;
  projectId: string;
  label: string;
}
interface Link {
  transport: TelegramTransport;
  destination?: Destination;
  owner?: SessionId;
  token?: object;
  store: TelegramConfigStore;
  persistent: boolean;
}
function bindingFile() {
  return join(app.getPath("userData"), "telegram-binding.json");
}
async function load(profile?: string) {
  const agentDir = getPiAgentDir();
  const store = createTelegramConfigStore({
    agentDir,
    configPath: join(agentDir, "telegram.json"),
  });
  await store.load();
  if (store.get().enabled === false || !store.activateProfile(profile))
    throw new Error("Telegram disabled or missing profile");
  return store;
}
function current(target: Destination) {
  return getSettings().projects.some((p) => p.id === target.projectId && p.dir === target.cwd);
}
async function destination(file: string): Promise<Destination> {
  const resolved = resolveSessionFile(file);
  const meta = await getSessionMeta(resolved);
  const project = getSettings().projects.find((p) => p.dir === meta.header?.cwd);
  if (!project || !meta.header?.id || meta.viewOwner || !(await stat(project.dir)).isDirectory())
    throw new Error("Telegram target unavailable");
  return {
    file: resolved,
    id: meta.header.id,
    cwd: project.dir,
    projectId: project.id,
    label:
      project.dir +
      " · " +
      (meta.sessionName || meta.firstUserMessage?.slice(0, 64) || meta.header.id),
  };
}
async function verify(target: Destination) {
  const actual = await destination(target.file);
  if (!current(target) || actual.id !== target.id || actual.cwd !== target.cwd)
    throw new Error("Telegram target changed");
  return actual;
}
export class TelegramService {
  private links = new Map<string | undefined, Link>();
  private generation = 0;
  private closed = false;
  private check(generation: number) {
    if (this.closed || generation !== this.generation || !getSettings().nativeFeatures.telegram)
      throw new Error("Telegram disabled");
  }
  async restore() {
    const generation = this.generation;
    if (!getSettings().nativeFeatures.telegram) return;
    const saved = readProfileObject(bindingFile());
    if (!saved?.destination) return;
    const target = await verify(saved.destination as Destination);
    const store = await load();
    const config = store.get();
    this.check(generation);
    if (
      !config.botToken ||
      !config.botId ||
      !config.allowedUserId ||
      saved.botId !== config.botId ||
      saved.userId !== config.allowedUserId ||
      this.links.has(undefined)
    )
      return;
    this.start(store, { destination: target, persistent: true });
  }
  private start(store: TelegramConfigStore, info: Omit<Link, "transport" | "store">) {
    const profile = store.getActiveProfileName();
    const transport = new TelegramTransport(store, async (update, batch, signal) => {
      const link = this.links.get(profile);
      if (!link || link.transport !== transport) throw new Error("Telegram disconnected");
      let id = link.owner;
      if (link.destination) {
        const target = await verify(link.destination);
        signal.throwIfAborted();
        const config = (await load(profile)).get();
        if (
          config.botToken !== store.getBotToken() ||
          config.allowedUserId !== store.getAllowedUserId()
        )
          throw new Error("Telegram identity changed");
        signal.throwIfAborted();
        id =
          liveSessionIdForFile(target.file) ??
          (
            await ensureSessionReady({
              cwd: target.cwd,
              sessionFile: target.file,
              reason: "manual",
            })
          ).sessionId;
        if (!current(target) || getLiveSessionFile(id) !== target.file)
          throw new Error("Telegram target changed");
        link.owner = id;
        link.token = getSessionProcessToken(id) ?? undefined;
      } else if (!id || getSessionProcessToken(id) !== link.token) {
        this.remove(profile);
        return;
      }
      signal.throwIfAborted();
      await deliverTelegram(id, { op: "telegram", action: "update", profile, update, batch });
    });
    this.links.set(profile, { ...info, transport, store });
    transport.start();
  }
  async session(id: SessionId, token: object, action: "attach" | "disconnect", profile?: string) {
    if (
      profile !== undefined &&
      (typeof profile !== "string" || !isValidTelegramProfileName(profile))
    )
      throw new Error("Invalid profile");
    const generation = this.generation;
    this.check(generation);
    const old = this.links.get(profile);
    if (action === "disconnect") {
      if (old?.token === token) {
        if (old.persistent) writeProfileObject(bindingFile(), {});
        this.remove(profile);
      }
      return;
    }
    if (action !== "attach") throw new Error("Unknown Telegram action");
    const file = getLiveSessionFile(id);
    const store = await load(profile);
    const target =
      file && store.getAllowedUserId() ? await destination(file).catch(() => undefined) : undefined;
    this.check(generation);
    if (
      !store.hasBotToken() ||
      getSessionProcessToken(id) !== token ||
      old !== this.links.get(profile)
    )
      throw new Error("Telegram session changed");
    if (old?.persistent && old.destination?.file !== file)
      throw new Error("Telegram already bound");
    if (
      old &&
      old.store.getBotToken() === store.getBotToken() &&
      old.store.getAllowedUserId() === store.getAllowedUserId()
    ) {
      old.owner = id;
      old.token = token;
      if (!old.persistent) old.destination = target;
      return;
    }
    if (old?.persistent) throw new Error("Telegram identity changed");
    old?.transport.stop();
    this.start(store, { destination: target, owner: id, token, persistent: false });
  }
  private remove(profile?: string) {
    const link = this.links.get(profile);
    this.links.delete(profile);
    link?.transport.stop();
    if (link?.owner && link.token === getSessionProcessToken(link.owner))
      void deliverTelegram(link.owner, { op: "telegram", action: "stop", profile }).catch(() => {});
  }
  reconcile() {
    if (!getSettings().nativeFeatures.telegram) {
      this.stopAll();
      return;
    }
    for (const [profile, link] of this.links)
      if (link.destination && !current(link.destination)) {
        this.remove(profile);
        if (link.persistent) writeProfileObject(bindingFile(), {});
      }
  }
  private stopAll() {
    this.generation++;
    for (const profile of this.links.keys()) this.remove(profile);
  }
  dispose() {
    this.closed = true;
    this.stopAll();
  }
  async request(req: TelegramRequest): Promise<TelegramSnapshot> {
    if (req.action === "stop") {
      this.generation++;
      this.remove();
      writeProfileObject(bindingFile(), {});
      return { state: "off", configured: false };
    }
    const generation = req.action === "connect" ? ++this.generation : this.generation;
    this.check(generation);
    const store = await load();
    if (req.action === "connect") {
      const target = await destination(req.file);
      const token = req.token || store.getBotToken();
      if (
        !token ||
        !/^\d+:[a-zA-Z0-9_-]+$/.test(token) ||
        !Number.isSafeInteger(req.userId) ||
        req.userId <= 0
      )
        throw new Error("Invalid Telegram configuration");
      const identity = await fetchTelegramBotIdentity(token);
      if (!identity.ok || !identity.result?.is_bot) throw new Error("Invalid Telegram bot");
      await verify(target);
      this.check(generation);
      this.remove();
      store.setProfile("default", {
        botToken: token,
        botUsername: identity.result.username,
        botId: identity.result.id,
        allowedUserId: req.userId,
        lastUpdateId: store.getBotToken() === token ? store.get().lastUpdateId : undefined,
      });
      await store.persist();
      this.check(generation);
      if (!current(target)) throw new Error("Project removed");
      writeProfileObject(bindingFile(), {
        destination: target,
        botId: identity.result.id,
        userId: req.userId,
      });
      this.start(store, { destination: target, persistent: true });
    }
    const link = this.links.get(undefined);
    const config = store.get();
    const result: TelegramSnapshot = {
      state: link?.transport.state ?? "off",
      bot: config.botUsername,
      userId: config.allowedUserId,
      configured: !!config.botToken,
      target: link?.destination?.label,
    };
    if (req.action === "targets") {
      const projects = getSettings().projects;
      result.targets = (await listAllSessions())
        .filter((s) => projects.some((p) => p.dir === s.cwd))
        .map((s) => ({
          file: s.file,
          label: s.cwd + " · " + (s.sessionName || s.firstUserMessage?.slice(0, 64) || s.id),
        }));
    }
    return result;
  }
}
export const telegramService = new TelegramService();
