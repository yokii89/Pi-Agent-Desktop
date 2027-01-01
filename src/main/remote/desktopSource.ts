import { createHash } from "node:crypto";
import path from "node:path";
import type { SessionPushMessage } from "../../shared/ipc";
import {
  normalizeProjectFolders,
  PROJECT_FOLDER_NAME_MAX_LENGTH,
} from "../../shared/projectFolders";
import { fail, type PromptImage, type RemoteInteractionAnswer } from "../../shared/remote";
import {
  REMOTE_THINKING_LEVELS,
  type RemoteProjectFolder,
  type RemoteSessionConfiguration,
} from "../../shared/remote/business";
import {
  createSessionRunSignalTracker,
  type SessionRunSignalHandler,
} from "../../shared/sessionRunSignals";
import { pendingUiRequests } from "../session/extensionUi";
import { getPiAgentDir } from "../session/piInfo";
import {
  abortSession,
  fetchSessionState,
  getLiveSessionFile,
  hasSession,
  liveSessionIdForFile,
  promptSession,
  respondSessionUi,
  setSessionName,
} from "../session/piSession";
import { ensureSessionReady, listRuntimeSnapshots } from "../session/runtimeCoordinator";
import { encodeCwdToSessionDir, getSessionMeta, listSessions } from "../session/sessionHistory";
import { SESSION_PREVIEW_MAX_LENGTH } from "../session/sessionMeta";
import { getSettings } from "../settings/settings";
import { answerInteractionView, pendingInteractionViews } from "../view/interactionViews";
import {
  completedHistory,
  EMPTY_TAIL,
  type HistoryView,
  historyRevision,
  projectHistory,
  RemoteHistoryReader,
} from "./historySync";
import { remoteInteractionAnswer } from "./interactionAnswer";
import { remoteSessionFile } from "./readAdapter";
import type {
  ReadOnlySource,
  RemoteInteraction,
  RemoteMessage,
  RemoteProject,
  RemoteSession,
} from "./readOnlyBridge";
import { sanitizeRemoteText } from "./sanitize";

const publicId = (projectId: string, file: string) =>
  createHash("sha256").update(`${projectId}\0${file}`).digest("hex");
const idForCreate = (creationKey: string) =>
  `remote_${createHash("sha256").update(creationKey).digest("hex").slice(0, 48)}`;
const sessionRoot = () => path.join(getPiAgentDir(), "sessions");
const sessionDirectory = (cwd: string) => path.join(sessionRoot(), encodeCwdToSessionDir(cwd));
const CONFIGURATION_CACHE_LIMIT = 512;
const CONFIGURATION_TTL_MS = 30_000;

function outcomeKey(file: string): string {
  const resolved = path.resolve(file);
  return process.platform === "win32" ? resolved.toLowerCase() : resolved;
}

function awaitingReply(sessionId: string): boolean {
  return pendingUiRequests(sessionId).length > 0 || pendingInteractionViews(sessionId).length > 0;
}

type ConfigurationEntry = {
  runtimeId: string;
  file: string;
  configuration: RemoteSessionConfiguration;
  expiresAt: number;
  failures: number;
  pending?: Promise<RemoteSessionConfiguration>;
};

function remoteConfiguration(configuration: {
  modelLabel?: unknown;
  thinkingLevel?: unknown;
}): RemoteSessionConfiguration {
  const result: RemoteSessionConfiguration = {};
  if (typeof configuration.modelLabel === "string" && configuration.modelLabel.trim())
    result.modelLabel = sanitizeRemoteText(configuration.modelLabel).slice(0, 256);
  const level = REMOTE_THINKING_LEVELS.find((value) => value === configuration.thinkingLevel);
  if (level !== undefined) result.thinkingLevel = level;
  return result;
}

function stateConfiguration(state: unknown): RemoteSessionConfiguration {
  if (!state || typeof state !== "object" || Array.isArray(state)) return {};
  const current = state as { model?: unknown; thinkingLevel?: unknown };
  const model =
    current.model && typeof current.model === "object"
      ? (current.model as { name?: unknown; id?: unknown })
      : null;
  return remoteConfiguration({
    modelLabel: typeof model?.name === "string" && model.name.trim() ? model.name : model?.id,
    thinkingLevel: current.thinkingLevel,
  });
}

/** Only sanitized public DTOs leave the desktop main process. */
export class DesktopReadOnlySource implements ReadOnlySource {
  private refs = new Map<string, { file: string; projectId: string; root: string }>();
  private readonly runtimeSessions = new Map<
    string,
    { id: string; title: string; projectId: string; root: string }
  >();
  private readonly pendingSessions = new Map<string, Promise<RemoteSession[]>>();
  private readonly createdSessions = new Map<
    string,
    { runtimeId: string; file: string; root: string; session: RemoteSession }
  >();
  private readonly historyReader = new RemoteHistoryReader();
  private readonly configurations = new Map<string, ConfigurationEntry>();
  private readonly branchedConversations = new Map<
    string,
    { activity: string; revision: string }
  >();
  private configurationVersion = 0;
  // An exit is delivered after the runtime registry has dropped the process.
  private readonly runningFiles = new Map<string, string>();
  private readonly failedFiles = new Set<string>();
  constructor(private readonly onRunSignal?: SessionRunSignalHandler) {}

  private readonly observeRun = createSessionRunSignalTracker((runtimeId, signal) => {
    const liveFile = signal.kind === "crashed" ? null : getLiveSessionFile(runtimeId);
    const file = liveFile ?? this.runningFiles.get(runtimeId);
    this.runningFiles.delete(runtimeId);
    // The catalog and phone notifications must agree, including for short runs between ticks.
    if (signal.kind !== "crashed" || file) this.onRunSignal?.(runtimeId, signal);
    if (!file) return;
    const key = outcomeKey(file);
    this.failedFiles.delete(key);
    if (signal.kind === "started") this.runningFiles.set(runtimeId, key);
    if (signal.kind === "failed" || signal.kind === "crashed") {
      this.failedFiles.add(key);
      if (this.failedFiles.size > 512)
        this.failedFiles.delete(this.failedFiles.keys().next().value as string);
    }
  }, "agent_settled");

  private activity(
    file: string,
    runtimeId: string | null,
    busy: boolean,
  ): Pick<RemoteSession, "status" | "lastRunFailed"> {
    if (runtimeId && awaitingReply(runtimeId)) return { status: "waiting" };
    if (busy) return { status: "running" };
    if (this.failedFiles.has(outcomeKey(file))) return { status: "idle", lastRunFailed: true };
    return { status: "idle" };
  }

  private configurationKey(
    runtimeId: string,
    file: string,
    saved: RemoteSessionConfiguration,
  ): string {
    return JSON.stringify([runtimeId, file, saved.modelLabel ?? null, saved.thinkingLevel ?? null]);
  }
  private cacheConfiguration(key: string, entry: ConfigurationEntry): void {
    for (const [existingKey, existing] of this.configurations)
      if (existing.runtimeId === entry.runtimeId && existing.file === entry.file)
        this.configurations.delete(existingKey);
    this.configurations.set(key, entry);
    if (this.configurations.size > CONFIGURATION_CACHE_LIMIT)
      this.configurations.delete(this.configurations.keys().next().value as string);
  }
  private invalidateConfiguration(runtimeId: string): void {
    this.configurationVersion++;
    for (const [key, entry] of this.configurations)
      if (entry.runtimeId === runtimeId) this.configurations.delete(key);
  }
  private async liveConfiguration(
    runtimeId: string,
    file: string,
    saved: RemoteSessionConfiguration,
  ): Promise<RemoteSessionConfiguration> {
    const key = this.configurationKey(runtimeId, file, saved);
    const cached = this.configurations.get(key);
    if (cached?.pending) return cached.pending;
    if (cached && cached.expiresAt > Date.now()) {
      this.configurations.delete(key);
      this.configurations.set(key, cached);
      return cached.configuration;
    }
    const entry: ConfigurationEntry = {
      runtimeId,
      file,
      configuration: saved,
      expiresAt: 0,
      failures: cached?.failures ?? 0,
    };
    this.cacheConfiguration(key, entry);
    entry.pending = (async () => {
      let configuration = saved;
      try {
        configuration = { ...saved, ...stateConfiguration(await fetchSessionState(runtimeId)) };
        entry.failures = 0;
        entry.expiresAt = Date.now() + CONFIGURATION_TTL_MS;
      } catch {
        // Failed RPCs fall back to disk and back off independently of catalog ticks.
        entry.failures = Math.min(entry.failures + 1, 6);
        entry.expiresAt =
          Date.now() + Math.min(1_000 * 2 ** (entry.failures - 1), CONFIGURATION_TTL_MS);
      }
      // An invalidated or replaced read cannot repopulate the cache or expose old state.
      if (this.configurations.get(key) !== entry || liveSessionIdForFile(file) !== runtimeId) {
        if (this.configurations.get(key) === entry) this.configurations.delete(key);
        return saved;
      }
      entry.configuration = configuration;
      entry.pending = undefined;
      return configuration;
    })();
    return entry.pending;
  }

  observe(event: SessionPushMessage): boolean {
    // A normal process shutdown is not a failed run.
    if (event.type === "exit" && event.payload === 0) this.runningFiles.delete(event.sessionId);
    this.observeRun(event);
    if (event.type === "exit" || event.type === "error") {
      this.invalidateConfiguration(event.sessionId);
      return true;
    }
    const updates =
      event.type === "eventBatch" ? event.payload : event.type === "event" ? [event.payload] : [];
    if (
      updates.some((update) =>
        ["thinking_level_changed", "session_info_changed", "agent_start"].includes(update.type),
      )
    )
      this.invalidateConfiguration(event.sessionId);
    return updates.some((update) =>
      [
        "agent_start",
        "agent_end",
        "agent_settled",
        "message_end",
        "tool_execution_start",
        "tool_execution_end",
        "session_name_changed",
        "session_info_changed",
        "thinking_level_changed",
      ].includes(update.type),
    );
  }

  async conversationRevision(session: RemoteSession): Promise<string> {
    const ref = this.ref(session);
    try {
      await remoteSessionFile(ref.file, sessionDirectory(ref.root), sessionRoot());
    } catch (cause) {
      const created = this.createdSessions.get(session.id);
      const missing = cause instanceof Error && "code" in cause && cause.code === "ENOENT";
      if (!missing || !created || !this.createdSessionLive(created)) throw cause;
    }
    this.ref(session);
    const meta = await getSessionMeta(ref.file);
    this.ref(session);
    if (meta.branchActivity) {
      const activity = JSON.stringify([meta.conversationActivity, meta.branchActivity]);
      const cached = this.branchedConversations.get(ref.file);
      if (cached?.activity === activity) return cached.revision;
      // A metadata-only branch can remove visible ancestors without appending any text.
      const { view } = await this.history(session);
      const revision = historyRevision(projectHistory(view, "simplified"));
      this.ref(session);
      this.branchedConversations.delete(ref.file);
      this.branchedConversations.set(ref.file, { activity, revision });
      if (this.branchedConversations.size > CONFIGURATION_CACHE_LIMIT)
        this.branchedConversations.delete(this.branchedConversations.keys().next().value as string);
      return revision;
    }
    return createHash("sha256")
      .update(JSON.stringify([ref.file, meta.conversationActivity ?? null]))
      .digest("hex");
  }

  async history(session: RemoteSession) {
    const ref = this.ref(session);
    let view: HistoryView;
    try {
      view = await this.historyReader.read(ref.file, sessionDirectory(ref.root), sessionRoot());
    } catch (cause) {
      const created = this.createdSessions.get(session.id);
      // pi keeps setup-only sessions in memory until the first conversation message.
      const missing = cause instanceof Error && "code" in cause && cause.code === "ENOENT";
      if (!missing || !created || !this.createdSessionLive(created)) throw cause;
      view = { identity: `pending:${session.id}`, messages: [], prefixes: [] };
    }
    this.ref(session);
    const busy = listRuntimeSnapshots().some(
      (runtime) => runtime.sessionFile === ref.file && runtime.state === "busy",
    );
    return { view: completedHistory(view, !busy), tail: EMPTY_TAIL };
  }
  private createdSessionLive(created: {
    runtimeId: string;
    file: string;
    root: string;
    session: RemoteSession;
  }): boolean {
    return (
      hasSession(created.runtimeId) &&
      liveSessionIdForFile(created.file) === created.runtimeId &&
      getSettings().projects.some(
        (project) => project.id === created.session.projectId && project.dir === created.root,
      )
    );
  }
  projects(): RemoteProject[] {
    return getSettings().projects.map((p) => ({
      id: p.id,
      name: sanitizeRemoteText(p.name).slice(0, 256),
      description: { "zh-CN": "", "en-US": "" },
    }));
  }
  projectFolders(): RemoteProjectFolder[] {
    const settings = getSettings();
    return normalizeProjectFolders(settings.projectFolders, settings.projects).map((folder) => ({
      ...folder,
      name: sanitizeRemoteText(folder.name).slice(0, PROJECT_FOLDER_NAME_MAX_LENGTH),
    }));
  }
  sessions(projectIds: string[]): Promise<RemoteSession[]> {
    const selected = new Set(projectIds);
    const projects = getSettings().projects.filter((project) => selected.has(project.id));
    // Share only work in flight; completed scans must not hide disk or configuration changes.
    const key = JSON.stringify(projects.map(({ id, dir }) => [id, dir]));
    const active = this.pendingSessions.get(key);
    if (active) return active;
    const pending = this.scanSessions(projects).finally(() => this.pendingSessions.delete(key));
    this.pendingSessions.set(key, pending);
    return pending;
  }
  private async scanSessions(
    projects: readonly { id: string; dir: string }[],
  ): Promise<RemoteSession[]> {
    const result: RemoteSession[] = [];
    const refs = new Map<string, { file: string; projectId: string; root: string }>();
    const runtime = listRuntimeSnapshots();
    for (const project of projects) {
      for (const s of await listSessions(project.dir)) {
        const normalize = (value: string) =>
          process.platform === "win32" ? path.resolve(value).toLowerCase() : path.resolve(value);
        if (!s.cwd || normalize(s.cwd) !== normalize(project.dir)) continue;
        try {
          await remoteSessionFile(s.file, sessionDirectory(project.dir), sessionRoot());
        } catch {
          continue;
        }
        if (!getSettings().projects.some((p) => p.id === project.id && p.dir === project.dir))
          continue;
        const id = publicId(project.id, s.file);
        let liveId = liveSessionIdForFile(s.file);
        const saved = remoteConfiguration((await getSessionMeta(s.file)).configuration);
        let configuration = liveId ? await this.liveConfiguration(liveId, s.file, saved) : saved;
        if (liveId && liveSessionIdForFile(s.file) !== liveId) {
          liveId = null;
          configuration = saved;
        }
        const live = runtime.find((r) => r.sessionId === liveId && r.sessionFile === s.file);
        if (!getSettings().projects.some((p) => p.id === project.id && p.dir === project.dir))
          continue;
        refs.set(id, { file: s.file, projectId: project.id, root: project.dir });
        const title = sanitizeRemoteText(s.sessionName || s.firstUserMessage || "PiDesk").slice(
          0,
          256,
        );
        if (liveId) {
          this.runtimeSessions.set(liveId, { id, title, projectId: project.id, root: project.dir });
          if (this.runtimeSessions.size > 512)
            this.runtimeSessions.delete(this.runtimeSessions.keys().next().value as string);
        }
        result.push({
          ...remoteConfiguration(configuration),
          id,
          projectId: project.id,
          title,
          ...this.activity(s.file, liveId, live?.state === "busy"),
          updatedAt: s.updatedAt,
          preview: sanitizeRemoteText(s.latestUserMessage ?? "").slice(
            0,
            SESSION_PREVIEW_MAX_LENGTH,
          ),
        });
      }
    }
    for (const [id, created] of this.createdSessions) {
      if (refs.has(id) || !this.createdSessionLive(created)) {
        this.createdSessions.delete(id);
        continue;
      }
      if (
        !projects.some(
          (project) => project.id === created.session.projectId && project.dir === created.root,
        )
      )
        continue;
      const saved = remoteConfiguration((await getSessionMeta(created.file)).configuration);
      const configuration = await this.liveConfiguration(created.runtimeId, created.file, saved);
      if (!this.createdSessionLive(created)) {
        this.createdSessions.delete(id);
        continue;
      }
      refs.set(id, {
        file: created.file,
        projectId: created.session.projectId,
        root: created.root,
      });
      const live = runtime.find((item) => item.sessionId === created.runtimeId);
      const { modelLabel: _model, thinkingLevel: _thinking, ...session } = created.session;
      result.push({
        ...session,
        ...configuration,
        ...this.activity(created.file, created.runtimeId, live?.state === "busy"),
      });
    }
    const scanned = new Map(projects.map((project) => [project.id, project.dir]));
    for (const [id, ref] of this.refs)
      if (scanned.get(ref.projectId) === ref.root) this.refs.delete(id);
    for (const [id, ref] of refs) this.refs.set(id, ref);
    for (const [id, ref] of this.refs)
      if (!getSettings().projects.some((p) => p.id === ref.projectId && p.dir === ref.root))
        this.refs.delete(id);
    return result.filter((session) => this.refs.has(session.id));
  }
  async notificationSession(
    runtimeSessionId: string,
    projectIds: string[],
  ): Promise<{ id: string; title: string; projectId: string } | null> {
    let session = this.runtimeSessions.get(runtimeSessionId);
    if (!session) {
      await this.sessions(projectIds);
      session = this.runtimeSessions.get(runtimeSessionId);
    }
    if (
      !session ||
      !projectIds.includes(session.projectId) ||
      !getSettings().projects.some(
        (project) => project.id === session.projectId && project.dir === session.root,
      )
    )
      return null;
    return { id: session.id, title: session.title, projectId: session.projectId };
  }
  private ref(session: RemoteSession): { file: string; projectId: string; root: string } {
    const ref = this.refs.get(session.id);
    if (
      !ref ||
      ref.projectId !== session.projectId ||
      !getSettings().projects.some((p) => p.id === ref.projectId && p.dir === ref.root)
    )
      throw new Error("RESOURCE_UNAVAILABLE");
    return ref;
  }
  async messages(session: RemoteSession): Promise<RemoteMessage[]> {
    return (await this.history(session)).view.messages;
  }
  async interactions(projectIds: string[]): Promise<RemoteInteraction[]> {
    const sessions = await this.sessions(projectIds);
    const result: RemoteInteraction[] = [];
    for (const session of sessions) {
      const ref = this.refs.get(session.id);
      const liveId = ref ? liveSessionIdForFile(ref.file) : null;
      if (!liveId) continue;
      for (const view of pendingInteractionViews(liveId)) {
        result.push({ ...view, sessionId: session.id, projectId: session.projectId });
      }
      for (const pending of pendingUiRequests(liveId)) {
        result.push({
          id: pending.remoteId,
          sessionId: session.id,
          projectId: session.projectId,
          kind: pending.request.method,
          title: sanitizeRemoteText(pending.request.title),
          description: sanitizeRemoteText(pending.request.message ?? ""),
          ...(pending.request.options
            ? { options: pending.request.options.map(sanitizeRemoteText) }
            : {}),
          ...(pending.request.prefill !== undefined
            ? { initialValue: sanitizeRemoteText(pending.request.prefill) }
            : {}),
          ...(pending.request.placeholder !== undefined
            ? { placeholder: sanitizeRemoteText(pending.request.placeholder) }
            : {}),
        });
      }
      if (result.length >= 100) return result.slice(0, 100);
    }
    return result;
  }
  async image(session: RemoteSession, imageId: string, offset: number) {
    const ref = this.ref(session);
    const result = await this.historyReader.readImage(
      ref.file,
      sessionDirectory(ref.root),
      sessionRoot(),
      imageId,
      offset,
    );
    this.ref(session);
    return result;
  }
  async send(
    session: RemoteSession,
    message: string,
    images?: PromptImage[],
  ): Promise<{ disposition: string }> {
    const ref = this.ref(session);
    const created = this.createdSessions.get(session.id);
    const { sessionId } = await ensureSessionReady({
      ...(created && this.createdSessionLive(created) ? { sessionId: created.runtimeId } : {}),
      sessionFile: ref.file,
      cwd: ref.root,
      reason: "send",
    });
    this.ref(session);
    const disposition = await promptSession(sessionId, message, {
      source: "remote",
      streamingBehavior: "followUp",
      ...(images?.length ? { images } : {}),
    });
    return { disposition };
  }
  async stop(session: RemoteSession): Promise<{ requested: boolean }> {
    const ref = this.ref(session);
    const liveId = liveSessionIdForFile(ref.file);
    if (!liveId || !hasSession(liveId)) throw new Error("RESOURCE_UNAVAILABLE");
    await abortSession(liveId);
    return { requested: true };
  }
  async create(projectId: string, title: string, creationKey: string): Promise<RemoteSession> {
    const project = getSettings().projects.find((p) => p.id === projectId);
    if (!project) throw new Error("RESOURCE_UNAVAILABLE");
    const sessionId = idForCreate(creationKey);
    const started = await ensureSessionReady({ sessionId, cwd: project.dir, reason: "manual" });
    await setSessionName(started.sessionId, title);
    const configurationVersion = this.configurationVersion;
    const state = await fetchSessionState(started.sessionId);
    const file =
      state && typeof state === "object" ? (state as { sessionFile?: unknown }).sessionFile : null;
    if (typeof file !== "string" || !file) throw new Error("STATE_UNAVAILABLE");
    const id = publicId(projectId, file);
    const sessions = await listSessions(project.dir);
    const summary = sessions.find((item) => item.file === file);
    const saved = remoteConfiguration((await getSessionMeta(file)).configuration);
    const configuration = { ...saved, ...stateConfiguration(state) };
    if (!getSettings().projects.some((p) => p.id === projectId && p.dir === project.dir))
      throw new Error("RESOURCE_UNAVAILABLE");
    if (configurationVersion === this.configurationVersion)
      this.cacheConfiguration(this.configurationKey(started.sessionId, file, saved), {
        runtimeId: started.sessionId,
        file,
        configuration,
        expiresAt: Date.now() + CONFIGURATION_TTL_MS,
        failures: 0,
      });
    this.refs.set(id, { file, projectId, root: project.dir });
    const sessionTitle = sanitizeRemoteText(summary?.sessionName || title).slice(0, 256);
    this.runtimeSessions.set(started.sessionId, {
      id,
      title: sessionTitle,
      projectId,
      root: project.dir,
    });
    const created: RemoteSession = {
      ...configuration,
      id,
      projectId,
      title: sessionTitle,
      status: "idle",
      updatedAt: summary?.updatedAt ?? Date.now(),
      preview: sanitizeRemoteText(summary?.latestUserMessage ?? "").slice(
        0,
        SESSION_PREVIEW_MAX_LENGTH,
      ),
    };
    if (!summary)
      this.createdSessions.set(id, {
        runtimeId: started.sessionId,
        file,
        root: project.dir,
        session: created,
      });
    return created;
  }
  async answer(
    session: RemoteSession,
    interactionId: string,
    value: RemoteInteractionAnswer,
  ): Promise<{ settled: boolean }> {
    const ref = this.ref(session);
    const liveId = liveSessionIdForFile(ref.file);
    if (!liveId) return { settled: false };
    if (interactionId.startsWith("view_")) {
      if (typeof value !== "object") return fail("INVALID_FRAME");
      return { settled: await answerInteractionView(liveId, interactionId, value) };
    }
    const pending = pendingUiRequests(liveId).find((entry) => entry.remoteId === interactionId);
    if (!pending) return { settled: false };
    if (typeof value === "object") return fail("INVALID_FRAME");
    const answer = remoteInteractionAnswer(pending.request, value);
    return { settled: respondSessionUi(liveId, pending.id, answer) };
  }
  isViewingLive(sessionId: string, viewing: (publicId: string) => boolean): boolean {
    for (const [id, ref] of this.refs)
      if (liveSessionIdForFile(ref.file) === sessionId && viewing(id)) return true;
    return false;
  }
}
