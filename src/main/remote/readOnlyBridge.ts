import { createHash } from "node:crypto";
import {
  allowsProject,
  authorize,
  byteLength,
  ControlError,
  exact,
  fail,
  type Grant,
  type HistoryNotice,
  type HistoryProjection,
  type HistoryTail,
  id,
  type PromptImage,
  type RemoteInteraction as PublicInteraction,
  parseHistoryProjection,
  parseHistoryQuery,
  parseImageReferences,
  parseQuestionnaireReply,
  parseRemoteImageReadPayload,
  parseRemoteImageReadResult,
  QUESTIONNAIRE_VERSION,
  RELAY_TIMING,
  REMOTE_IMAGE_CAPABILITIES,
  type RemoteImage,
  type RemoteImageReadResult,
  type RemoteInteractionAnswer,
  type RemoteToolKind,
  type RoutingContext,
  record,
} from "../../shared/remote";
import {
  COMMANDS,
  MAX_FRAME_BYTES,
  MAX_PROMPT_LENGTH,
  PROJECT_FOLDERS_VERSION,
  PROJECT_PAGE_SIZE,
  type RemoteProjectFolder,
  type RemoteRunOutcome,
  type RemoteSessionConfiguration,
  type RequestFrame,
  RUN_OUTCOME_VERSION,
} from "../../shared/remote/business";
import { type HistoryView, historyPage, historyRevision, projectHistory } from "./historySync";
import { RemoteImageUploads } from "./imageUploads";
import { RemoteOperationLedger, type WriteCommand } from "./operationLedger";

export interface RemoteProject {
  id: string;
  name: string;
  description: { "zh-CN": string; "en-US": string };
}
export interface RemoteSession extends RemoteSessionConfiguration, RemoteRunOutcome {
  id: string;
  projectId: string;
  title: string;
  status: "running" | "waiting" | "idle";
  updatedAt: number;
  preview: string;
}
export interface RemoteMessage {
  id: string;
  role: "user" | "assistant" | "tool";
  text: string;
  images?: RemoteImage[];
  /** Finite presentation category; tool names and invocation arguments stay local. */
  toolKind?: RemoteToolKind;
  state?: "running" | "done";
  isError?: boolean;
  modelError?: true;
}
export interface RemoteInteraction extends PublicInteraction {
  projectId: string;
}
export interface ReadOnlySource {
  projects(): RemoteProject[];
  projectFolders?(): RemoteProjectFolder[];
  sessions(projects: string[]): Promise<RemoteSession[]>;
  messages(session: RemoteSession): Promise<RemoteMessage[]>;
  /** Metadata-only visible conversation revision; never exposed on the wire DTO. */
  conversationRevision?(session: RemoteSession): Promise<string>;
  history?(session: RemoteSession): Promise<{ view: HistoryView; tail: HistoryTail }>;
  interactions(projects: string[]): Promise<RemoteInteraction[]>;
  send(
    session: RemoteSession,
    message: string,
    images?: PromptImage[],
  ): Promise<{ disposition: string }>;
  image?(session: RemoteSession, imageId: string, offset: number): Promise<RemoteImageReadResult>;
  stop(session: RemoteSession): Promise<{ requested: boolean }>;
  create(projectId: string, title: string, creationKey: string): Promise<RemoteSession>;
  answer(
    session: RemoteSession,
    interactionId: string,
    value: RemoteInteractionAnswer,
  ): { settled: boolean } | Promise<{ settled: boolean }>;
}
interface Lease {
  context: RoutingContext;
  session: RemoteSession;
  expires: number;
  previous: string;
  projection?: HistoryProjection;
}
interface DeviceWatch {
  context: RoutingContext;
  expires: number;
  previous: string;
  projects: string;
  includeFolders: boolean;
  summary: string;
  summaryAt: number;
  conversationRevisions: Map<string, string>;
  projection?: HistoryProjection;
}
function projectionPayload(
  raw: unknown,
  keys: string[],
): {
  payload: Record<string, unknown>;
  projection: HistoryProjection | undefined;
} {
  const payload = record(raw);
  const projection = parseHistoryProjection(payload);
  exact(payload, [...keys, ...(projection ? ["contentMode", "projectionVersion"] : [])]);
  return { payload, projection };
}
function visibleMessages(
  messages: RemoteMessage[],
  projection?: HistoryProjection,
): RemoteMessage[] {
  return projection?.contentMode === "simplified"
    ? messages.filter((message) => message.role !== "tool" && message.state !== "running")
    : messages;
}
// Transcript scanners use plain errors while protocol adapters use ControlError.
function temporaryReadFailure(cause: unknown): boolean {
  return cause instanceof ControlError
    ? cause.code === "STATE_UNAVAILABLE"
    : cause instanceof Error && cause.message === "STATE_UNAVAILABLE";
}
function sameProjection(a?: HistoryProjection, b?: HistoryProjection): boolean {
  return a?.contentMode === b?.contentMode && a?.projectionVersion === b?.projectionVersion;
}
function offset(v: unknown): number {
  if (v === null) return 0;
  if (typeof v !== "string" || !/^(?:0|[1-9]\d{0,6})$/.test(v)) return fail("INVALID_CURSOR");
  return Number(v);
}
function limit(v: unknown): number {
  if (typeof v !== "number" || !Number.isInteger(v) || v < 1 || v > 50)
    return fail("INVALID_FRAME");
  return v;
}
function requestFrame(requestId: string, data: unknown): unknown {
  const response = { version: 1, type: "response", id: requestId, status: "completed", data };
  if (byteLength(JSON.stringify(response)) > MAX_FRAME_BYTES - 1024) fail("FRAME_TOO_LARGE");
  return response;
}
function failedFrame(requestId: string, code: string): unknown {
  return {
    version: 1,
    type: "response",
    id: requestId,
    status: "failed",
    error: { code, message: code },
  };
}
/** Desktop authorization and data boundary; phone payloads never supply file paths or local identities. */
export class ReadOnlyBridge {
  private leases = new Map<string, Lease>();
  private devices = new Map<string, DeviceWatch>();
  private generations = new Map<string, number>();
  private sequences = new Map<string, number>();
  private pendingTick: Promise<void> | null = null;
  private generation = 0;
  private readonly imageUploads: RemoteImageUploads;
  constructor(
    private readonly grant: () => Grant | null,
    private readonly source: ReadOnlySource,
    private readonly epoch: string,
    private readonly now = Date.now,
    private readonly operations = new RemoteOperationLedger({
      load: () => [],
      save: () => {},
    }),
  ) {
    this.imageUploads = new RemoteImageUploads(now);
  }
  clear(): void {
    this.imageUploads.clear();
    this.generation++;
    this.pendingTick = null;
    this.leases.clear();
    this.devices.clear();
    this.generations.clear();
    this.sequences.clear();
  }
  isViewing(sessionId: string): boolean {
    for (const lease of this.leases.values()) {
      if (lease.session.id === sessionId && this.now() < lease.expires) {
        try {
          this.check(lease.context, "sessions.subscribe", lease.session.projectId);
          return true;
        } catch {
          return false;
        }
      }
    }
    return false;
  }
  private check(context: RoutingContext, command: string, projectId?: string): void {
    const generation = this.generations.get(context.deviceId) ?? 0;
    if (context.connectionGeneration < generation) fail("AUTH_EXPIRED");
    authorize(
      this.grant(),
      context,
      command,
      this.source.projects().map((project) => project.id),
      this.now(),
      projectId,
    );
    if (context.connectionGeneration > generation) {
      this.devices.delete(context.deviceId);
      this.leases.delete(context.deviceId);
    }
    this.generations.set(context.deviceId, context.connectionGeneration);
  }
  private observe(context: RoutingContext, projection?: HistoryProjection): void {
    const previous = this.devices.get(context.deviceId);
    const selected = projection ?? previous?.projection;
    const changed = !sameProjection(selected, previous?.projection);
    this.devices.set(context.deviceId, {
      context,
      expires: Math.min(
        this.now() + RELAY_TIMING.overviewLeaseMs,
        Date.parse(context.accessExpiresAt),
      ),
      previous: changed ? "" : (previous?.previous ?? ""),
      projects: previous?.projects ?? "",
      includeFolders: previous?.includeFolders ?? false,
      summary: changed ? "" : (previous?.summary ?? ""),
      summaryAt: changed ? 0 : (previous?.summaryAt ?? 0),
      conversationRevisions: changed ? new Map() : (previous?.conversationRevisions ?? new Map()),
      projection: selected,
    });
  }
  private visibleProjects(): RemoteProject[] {
    const grant = this.grant();
    return grant
      ? this.source.projects().filter((project) => allowsProject(grant.projectIds, project.id))
      : [];
  }
  private allowedProjects(): string[] {
    return this.visibleProjects().map((project) => project.id);
  }
  private visibleProjectFolders(projects: RemoteProject[]): RemoteProjectFolder[] {
    const grant = this.grant();
    if (!grant?.scopes.includes("projects.read") || !this.source.projectFolders) return [];
    const visible = new Set(projects.map((project) => project.id));
    return this.source
      .projectFolders()
      .map((folder) => ({
        ...folder,
        projectIds: folder.projectIds.filter((projectId) => visible.has(projectId)),
      }))
      .filter((folder) => grant.projectIds === "all" || folder.projectIds.length > 0);
  }
  private async session(
    context: RoutingContext,
    command: string,
    sessionId: unknown,
  ): Promise<RemoteSession> {
    const key = id(sessionId);
    const projects = this.allowedProjects();
    const session =
      (await this.source.sessions(projects)).find((candidate) => candidate.id === key) ??
      fail("RESOURCE_UNAVAILABLE");
    this.check(context, command, session.projectId);
    return session;
  }
  private nextSequence(deviceId: string): number {
    const next = (this.sequences.get(deviceId) ?? 0) + 1;
    this.sequences.set(deviceId, next);
    return next;
  }
  private emit(
    context: RoutingContext,
    sessionId: string,
    send: (context: RoutingContext, frame: unknown) => void,
    payload: HistoryNotice,
  ): void {
    this.check(context, "sessions.subscribe");
    send(context, {
      version: 1,
      type: "event",
      sessionId,
      epoch: this.epoch,
      sequence: this.nextSequence(context.deviceId),
      payload,
    });
  }
  async request(context: RoutingContext, raw: unknown): Promise<unknown> {
    const input = record(raw);
    this.check(context, String(input.command));
    this.observe(context);
    const r = exact(raw, ["version", "type", "id", "command", "payload"]);
    if (
      r.version !== 1 ||
      r.type !== "request" ||
      !(COMMANDS as readonly string[]).includes(String(r.command))
    )
      fail("INVALID_FRAME");
    if (byteLength(JSON.stringify(raw)) > MAX_FRAME_BYTES) fail("FRAME_TOO_LARGE");
    const requestId = id(r.id);
    const command = r.command as RequestFrame["command"];
    const requestGeneration = this.generation;
    if (command === "requests.lookup") {
      const p = exact(r.payload, ["operationId"]);
      this.check(context, command);
      const operation = this.operations.lookup(context.deviceId, id(p.operationId));
      return requestFrame(requestId, {
        state: operation?.state ?? "not_found",
        command: operation?.command ?? null,
        result: operation?.state === "completed" ? operation.result : null,
        errorCode: operation?.errorCode ?? null,
      });
    }
    if (command === "projects.list") {
      const all = this.grant()?.projectIds === "all";
      const includeFolders = Object.hasOwn(record(r.payload), "projectFoldersVersion");
      const payload = exact(r.payload, [
        ...(all ? ["cursor"] : []),
        ...(includeFolders ? ["projectFoldersVersion"] : []),
      ]);
      if (includeFolders && payload.projectFoldersVersion !== PROJECT_FOLDERS_VERSION)
        fail("VERSION_MISMATCH");
      const projects = this.visibleProjects();
      const start = all ? offset(payload.cursor) : 0;
      const end = start + PROJECT_PAGE_SIZE;
      const watch = this.devices.get(context.deviceId);
      // Keep the first page's opt-in across subsequent pages and session lease renewals.
      if (watch && start === 0) watch.includeFolders = includeFolders;
      return requestFrame(requestId, {
        projects: all ? projects.slice(start, end) : projects,
        ...(all ? { nextCursor: end < projects.length ? String(end) : null } : {}),
        ...(includeFolders && start === 0
          ? { projectFolders: this.visibleProjectFolders(projects) }
          : {}),
      });
    }
    if (command === "sessions.list") {
      const includeOutcome = Object.hasOwn(record(r.payload), "runOutcomeVersion");
      const { payload: p, projection } = projectionPayload(r.payload, [
        "projectId",
        "cursor",
        "limit",
        ...(includeOutcome ? ["runOutcomeVersion"] : []),
      ]);
      if (includeOutcome && p.runOutcomeVersion !== RUN_OUTCOME_VERSION) fail("VERSION_MISMATCH");
      this.observe(context, projection);
      const projectId = p.projectId === null ? null : id(p.projectId);
      if (projectId) this.check(context, command, projectId);
      const projects = this.allowedProjects().filter(
        (allowed) => !projectId || allowed === projectId,
      );
      const allowed = new Set(projects);
      const sessions = (await this.source.sessions(projects))
        .filter((session) => allowed.has(session.projectId))
        .sort((a, b) => b.updatedAt - a.updatedAt || a.id.localeCompare(b.id));
      const start = offset(p.cursor);
      const end = start + limit(p.limit);
      this.check(context, command);
      return requestFrame(requestId, {
        sessions: sessions
          .slice(start, end)
          .map(({ lastRunFailed, ...session }) =>
            includeOutcome && lastRunFailed && session.status === "idle"
              ? { ...session, lastRunFailed }
              : session,
          ),
        ...projection,
        nextCursor: end < sessions.length ? String(end) : null,
      });
    }
    if (command === "sessions.images.capabilities") {
      const p = exact(r.payload, ["sessionId"]);
      const target = await this.session(context, command, p.sessionId);
      if (requestGeneration !== this.generation) fail("AUTH_EXPIRED");
      this.check(context, command, target.projectId);
      return requestFrame(requestId, { ...REMOTE_IMAGE_CAPABILITIES });
    }
    if (command === "sessions.images.upload") {
      const p = record(r.payload);
      const target = await this.session(context, command, p.sessionId);
      if (requestGeneration !== this.generation) fail("AUTH_EXPIRED");
      this.check(context, command, target.projectId);
      const result = this.imageUploads.put(context, target.projectId, p);
      this.check(context, command, target.projectId);
      return requestFrame(requestId, result);
    }
    if (command === "sessions.images.read") {
      const p = parseRemoteImageReadPayload(r.payload);
      const target = await this.session(context, command, p.sessionId);
      if (requestGeneration !== this.generation) fail("AUTH_EXPIRED");
      this.check(context, command, target.projectId);
      if (!this.source.image) return fail("INVALID_COMMAND");
      const result = await this.source.image(target, p.imageId, p.offset);
      if (requestGeneration !== this.generation) fail("AUTH_EXPIRED");
      this.check(context, command, target.projectId);
      const validated = parseRemoteImageReadResult(result);
      if (validated.image.id !== p.imageId || validated.offset !== p.offset) fail("INVALID_IMAGE");
      return requestFrame(requestId, validated);
    }
    if (command === "sessions.history.sync") {
      const query = parseHistoryQuery(r.payload);
      this.observe(context, parseHistoryProjection(record(r.payload)));
      const target = await this.session(context, command, query.sessionId);
      if (!this.source.history) return fail("INVALID_COMMAND");
      const { view, tail } = await this.source.history(target);
      this.check(context, command, target.projectId);
      return requestFrame(requestId, historyPage(view, context, query, tail));
    }
    if (command === "sessions.history") {
      const { payload: p, projection } = projectionPayload(r.payload, [
        "sessionId",
        "cursor",
        "limit",
      ]);
      this.observe(context, projection);
      const target = await this.session(context, command, p.sessionId);
      const history = this.source.history
        ? projectHistory((await this.source.history(target)).view, projection?.contentMode)
        : null;
      const messages =
        history?.messages ?? visibleMessages(await this.source.messages(target), projection);
      const cursorFor = (position: number): string => {
        if (!projection) return String(position);
        const prefix = history ? history.prefixes[position - 1] : messages.slice(0, position);
        const fingerprint = createHash("sha256")
          .update(
            JSON.stringify([
              context.relayInstanceId,
              context.desktopId,
              context.deviceId,
              context.grantId,
              context.grantVersion,
              target.id,
              projection,
              history?.identity ?? target.id,
              position,
              prefix,
            ]),
          )
          .digest("hex");
        return `p1.${position}.${fingerprint}`;
      };
      let start = 0;
      if (!projection) start = offset(p.cursor);
      else if (p.cursor !== null) {
        const match =
          typeof p.cursor === "string" && /^p1\.([1-9]\d{0,8})\.[a-f0-9]{64}$/.exec(p.cursor);
        if (!match) return fail("INVALID_CURSOR");
        start = Number(match[1]);
        if (start > messages.length || cursorFor(start) !== p.cursor) return fail("INVALID_CURSOR");
      }
      const end = start + limit(p.limit);
      const items: RemoteMessage[] = [];
      let position = start;
      while (position < Math.min(end, messages.length)) {
        const candidate = [...items, messages[position]];
        if (byteLength(JSON.stringify(candidate)) > MAX_FRAME_BYTES - 2_048) break;
        items.push(messages[position++]);
      }
      if (position === start && position < messages.length) fail("FRAME_TOO_LARGE");
      this.check(context, command, target.projectId);
      return requestFrame(requestId, {
        messages: items,
        ...projection,
        nextCursor: position < messages.length ? cursorFor(position) : null,
      });
    }
    if (command === "interactions.list") {
      const payload = record(r.payload);
      const extended = Object.hasOwn(payload, "questionnaireVersion");
      exact(payload, extended ? ["questionnaireVersion"] : []);
      if (extended && payload.questionnaireVersion !== QUESTIONNAIRE_VERSION)
        fail("VERSION_MISMATCH");
      const interactions = await this.source.interactions(this.allowedProjects());
      const allowed = new Set(this.allowedProjects());
      const visible: PublicInteraction[] = [];
      // Reserve room for every remaining desktop-only reminder and the transport envelope.
      let remaining = MAX_FRAME_BYTES - 2048;
      const authorized = interactions.filter((item) => allowed.has(item.projectId)).slice(0, 100);
      for (const [index, { projectId: _projectId, ...interaction }] of authorized.entries()) {
        if (!extended && (interaction.kind === "questionnaire" || interaction.kind === "desktop"))
          continue;
        const size = byteLength(JSON.stringify(interaction)) + 1;
        if (size <= remaining - (extended ? 384 * (authorized.length - index - 1) : 0)) {
          visible.push(interaction);
          remaining -= size;
        } else if (extended) {
          const reminder = {
            id: interaction.id,
            sessionId: interaction.sessionId,
            kind: "desktop" as const,
            title: "",
            description: "",
          };
          visible.push(reminder);
          remaining -= byteLength(JSON.stringify(reminder)) + 1;
        }
      }
      this.check(context, command);
      return requestFrame(requestId, { interactions: visible });
    }
    if (command === "sessions.subscribe") {
      const { payload: p, projection } = projectionPayload(r.payload, ["sessionId"]);
      this.observe(context, projection);
      const target = await this.session(context, command, p.sessionId);
      const previous = this.leases.get(context.deviceId);
      this.leases.set(context.deviceId, {
        context,
        session: target,
        expires: this.now() + 30_000,
        previous:
          previous?.session.id === target.id && sameProjection(previous.projection, projection)
            ? previous.previous
            : "",
        projection,
      });
      return requestFrame(requestId, {
        epoch: this.epoch,
        ...projection,
        sequence: this.sequences.get(context.deviceId) ?? 0,
        expiresAt: new Date(this.now() + 30_000).toISOString(),
      });
    }
    if (
      command === "sessions.send" ||
      command === "sessions.stop" ||
      command === "sessions.create" ||
      command === "interactions.answer"
    ) {
      return this.writeRequest(context, requestId, command, r.payload);
    }
    return fail("FORBIDDEN");
  }
  private async writeRequest(
    context: RoutingContext,
    requestId: string,
    command: WriteCommand,
    rawPayload: unknown,
  ): Promise<unknown> {
    let projectId: string | undefined;
    const payload = record(rawPayload);
    const operationId = id(payload.operationId);
    let action: () => Promise<unknown>;
    if (command === "sessions.send") {
      const hasImages = Object.hasOwn(payload, "images");
      const p = exact(rawPayload, [
        "operationId",
        "sessionId",
        "text",
        ...(hasImages ? ["images"] : []),
      ]);
      const refs = hasImages ? parseImageReferences(p.images) : undefined;
      if (
        typeof p.text !== "string" ||
        (!p.text.trim() && !refs?.length) ||
        p.text.length > MAX_PROMPT_LENGTH
      )
        fail("INVALID_FRAME");
      const target = await this.session(context, command, p.sessionId);
      projectId = target.projectId;
      action = async () => {
        this.check(context, command, target.projectId);
        const images = refs
          ? this.imageUploads.resolve(context, target.id, target.projectId, refs)
          : undefined;
        this.check(context, command, target.projectId);
        return images
          ? this.source.send(target, p.text as string, images)
          : this.source.send(target, p.text as string);
      };
    } else if (command === "sessions.stop") {
      const p = exact(rawPayload, ["operationId", "sessionId"]);
      const target = await this.session(context, command, p.sessionId);
      projectId = target.projectId;
      action = () => this.source.stop(target);
    } else if (command === "sessions.create") {
      const p = exact(rawPayload, ["operationId", "projectId", "title"]);
      projectId = id(p.projectId);
      this.check(context, command, projectId);
      if (typeof p.title !== "string" || !p.title.trim() || p.title.length > 120)
        fail("INVALID_FRAME");
      // Operation ids are device-local; session identities must also isolate devices and projects.
      const creationKey = JSON.stringify([context.deviceId, projectId, operationId]);
      action = async () => ({
        id: (await this.source.create(projectId as string, p.title as string, creationKey)).id,
      });
    } else {
      const p = exact(rawPayload, ["operationId", "sessionId", "interactionId", "value"]);
      const target = await this.session(context, command, p.sessionId);
      projectId = target.projectId;
      const interactionId = id(p.interactionId);
      const value =
        typeof p.value === "string" || typeof p.value === "boolean"
          ? p.value
          : parseQuestionnaireReply(p.value);
      action = async () => {
        this.check(context, command, target.projectId);
        const result = await this.source.answer(target, interactionId, value);
        if (!result.settled) fail("INTERACTION_SETTLED");
        return result;
      };
    }
    this.check(context, command, projectId);
    const result = await this.operations.execute(
      context.deviceId,
      operationId,
      command,
      payload,
      action,
    );
    // Record the actual outcome even if access was revoked while the operation was running.
    this.check(context, command, projectId);
    if (result.state === "completed") return requestFrame(requestId, result.result);
    return failedFrame(requestId, result.errorCode ?? "RESULT_UNCERTAIN");
  }
  /** Events tell clients to check their cursor against the authoritative history. */
  tick(send: (context: RoutingContext, frame: unknown) => void): Promise<void> {
    if (this.pendingTick) return this.pendingTick;
    // Event notifications and periodic reconciliation can arrive during the same disk read.
    const pending = this.sync(send, this.generation).finally(() => {
      if (this.pendingTick === pending) this.pendingTick = null;
    });
    this.pendingTick = pending;
    return pending;
  }
  private async sync(
    send: (context: RoutingContext, frame: unknown) => void,
    generation: number,
  ): Promise<void> {
    const watches = [...this.devices];
    const leases = [...this.leases];
    for (const [deviceId, watch] of watches) {
      if (this.devices.get(deviceId) !== watch) continue;
      if (this.now() >= watch.expires) {
        this.devices.delete(deviceId);
        continue;
      }
      try {
        this.check(watch.context, "sessions.list");
        const projects = this.allowedProjects();
        const [sessions, interactions] = await Promise.all([
          this.source.sessions(projects),
          this.grant()?.scopes.includes("interactions.read")
            ? this.source.interactions(projects)
            : Promise.resolve([]),
        ]);
        if (generation !== this.generation) return;
        if (this.devices.get(deviceId) !== watch) continue;
        const simple = watch.projection?.contentMode === "simplified";
        const revisions = simple
          ? new Map(
              await Promise.all(
                sessions.map(async (session): Promise<[string, string]> => {
                  const revision = this.source.conversationRevision
                    ? await this.source.conversationRevision(session)
                    : this.source.history
                      ? historyRevision(
                          projectHistory((await this.source.history(session)).view, "simplified"),
                        )
                      : (watch.conversationRevisions.get(session.id) ?? "");
                  return [session.id, revision];
                }),
              ),
            )
          : new Map<string, string>();
        if (generation !== this.generation) return;
        if (this.devices.get(deviceId) !== watch) continue;
        watch.conversationRevisions = revisions;
        const visibleProjects = this.visibleProjects();
        const projectFingerprint = JSON.stringify([
          visibleProjects,
          watch.includeFolders ? this.visibleProjectFolders(visibleProjects) : [],
        ]);
        const visibleSessions = sessions.map(({ updatedAt: _updatedAt, ...session }) => session);
        if (simple) visibleSessions.sort((a, b) => a.id.localeCompare(b.id));
        const fingerprint = JSON.stringify([
          projectFingerprint,
          visibleSessions,
          interactions,
          [...revisions].sort(([a], [b]) => a.localeCompare(b)),
        ]);
        const summary = JSON.stringify(sessions.map(({ id, updatedAt }) => [id, updatedAt]));
        if (
          watch.previous !== fingerprint ||
          (watch.projection?.contentMode !== "simplified" &&
            summary !== watch.summary &&
            this.now() - watch.summaryAt >= 5_000)
        ) {
          const projectsChanged = watch.projects !== projectFingerprint;
          watch.summary = summary;
          watch.summaryAt = this.now();
          watch.previous = fingerprint;
          watch.projects = projectFingerprint;
          this.check(watch.context, "sessions.list");
          this.emit(watch.context, "overview", send, {
            kind: "status_changed",
            changes: projectsChanged ? ["projects", "sessions"] : ["sessions"],
          });
        }
      } catch (cause) {
        if (generation !== this.generation) return;
        // Concurrent JSONL appends are retryable; they must not cancel the viewing lease.
        if (this.devices.get(deviceId) === watch && !temporaryReadFailure(cause)) {
          this.devices.delete(deviceId);
          this.leases.delete(deviceId);
        }
      }
    }
    for (const [deviceId, lease] of leases) {
      if (this.leases.get(deviceId) !== lease) continue;
      if (this.now() >= lease.expires) {
        this.leases.delete(deviceId);
        continue;
      }
      try {
        this.check(lease.context, "sessions.subscribe", lease.session.projectId);
        const fingerprint = this.source.history
          ? await this.source
              .history(lease.session)
              .then(({ view }) =>
                historyRevision(projectHistory(view, lease.projection?.contentMode)),
              )
          : createHash("sha256")
              .update(
                JSON.stringify(
                  visibleMessages(await this.source.messages(lease.session), lease.projection),
                ),
              )
              .digest("hex");
        if (generation !== this.generation) return;
        if (this.leases.get(deviceId) !== lease) continue;
        if (lease.previous !== fingerprint) {
          lease.previous = fingerprint;
          this.check(lease.context, "sessions.subscribe", lease.session.projectId);
          this.emit(lease.context, lease.session.id, send, {
            kind: "history_committed",
            revision: fingerprint,
            ...lease.projection,
          });
        }
      } catch (cause) {
        if (generation !== this.generation) return;
        if (this.leases.get(deviceId) === lease && !temporaryReadFailure(cause))
          this.leases.delete(deviceId);
      }
    }
  }
}

export type { WriteCommand };
