/** Pure registry/ring projection. Viewing never consumes the model's completion notice. */
import { NATIVE_PANEL_IDS } from "../../../../shared/nativeFeatures";
import {
  frameBudgetViolations,
  type ViewAction,
  type ViewBashJob,
  type ViewBashWorkspaceNode,
  type ViewBashWorkspaceValue,
  type ViewLimits,
  type ViewNode,
} from "../../desktop.js";
import type { Job } from "../core/jobs.js";
import { stripAnsi } from "../infra/ansi.js";
import { jobLogExists } from "../infra/paths.js";
import { tailWithinBytes } from "../infra/ring.js";

export const BASH_PANEL_ID = NATIVE_PANEL_IDS.jobs;
export const BASH_WORKSPACE_ID = "bash-jobs:workspace";
export const MAX_QUERY_BYTES = 512;
export const MAX_PAGE_JOBS = 40;
export const MAX_OUTPUT_LINES = 200;
const MAX_OUTPUT_BYTES = 16 * 1024;
const TAIL_NOTICE = "仅展示最近输出片段；复制/导出仅含当前已显示的日志。";

export interface BashPanelState extends ViewBashWorkspaceValue {
  visibleIds: Set<string>;
  pageCount: number;
  stoppingJobId?: string;
  notice?: string;
}

export interface BashPanelFrame {
  root: ViewNode;
  actions: ViewAction[];
}

export function newBashPanelState(): BashPanelState {
  return { query: "", filter: "all", page: 0, visibleIds: new Set(), pageCount: 1 };
}

/** A mode is intent; only a call that actually yielded belongs in the background workspace. */
export function isBashWorkspaceJob(job: Pick<Job, "detached">): boolean {
  return job.detached === true;
}

/** Prefix clipping for metadata; output uses suffix clipping. Both preserve UTF-8 code points. */
export function clipUtf8(value: string, maxBytes: number): string {
  const bytes = Buffer.from(value);
  let end = Math.max(0, Math.min(bytes.length, Math.floor(maxBytes)));
  while (end < bytes.length && (bytes[end] & 0xc0) === 0x80) end--;
  return bytes.subarray(0, end).toString("utf8");
}

/** A change is a complete, bounded value; ids come only from the last frame offered to this view. */
export function validateWorkspaceValue(
  value: unknown,
  state: BashPanelState,
  maxStringBytes: number,
): value is ViewBashWorkspaceValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const prototype = Object.getPrototypeOf(value);
  if (prototype !== Object.prototype && prototype !== null) return false;
  const record = value as Record<string, unknown>;
  if (Object.keys(record).some((key) => !["selectedId", "query", "filter", "page"].includes(key)))
    return false;
  if (!["query", "filter", "page"].every((key) => Object.hasOwn(record, key))) return false;
  if (
    typeof record.query !== "string" ||
    record.query.length > MAX_QUERY_BYTES ||
    Buffer.byteLength(record.query) > Math.min(MAX_QUERY_BYTES, maxStringBytes)
  )
    return false;
  if (
    typeof record.filter !== "string" ||
    !["all", "running", "ended", "orphaned"].includes(record.filter)
  )
    return false;
  if (
    typeof record.page !== "number" ||
    !Number.isSafeInteger(record.page) ||
    record.page < 0 ||
    record.page >= state.pageCount
  )
    return false;
  return (
    record.selectedId === undefined ||
    (typeof record.selectedId === "string" && state.visibleIds.has(record.selectedId))
  );
}

export function applyWorkspaceValue(value: ViewBashWorkspaceValue, state: BashPanelState): void {
  const searchChanged = state.query !== value.query || state.filter !== value.filter;
  const page = searchChanged ? 0 : value.page;
  const pageChanged = page !== state.page;
  state.selectedId = pageChanged ? undefined : (value.selectedId ?? state.selectedId);
  state.query = value.query;
  state.filter = value.filter;
  state.page = page;
  state.notice = undefined;
  // visibleIds stays tied to the last sent frame, including while rapid input is coalesced.
  // The controller separately invalidates its advertised stop action until the next frame.
}

export function stopActionId(id: string): string {
  return `bash-jobs:stop:${id}`;
}

function stringsFit(value: unknown, maxBytes: number): boolean {
  if (typeof value === "string") return Buffer.byteLength(value) <= maxBytes;
  if (value && typeof value === "object")
    return Object.values(value).every((item) => stringsFit(item, maxBytes));
  return true;
}

function budget(limits: ViewLimits) {
  // Leave space for the SDK's open/update envelope, routing, title and contribution key.
  const maxBytes = Math.max(
    0,
    limits.maxMessageBytes - Math.min(2048, Math.floor(limits.maxMessageBytes / 4)),
  );
  return {
    maxBytes,
    fits: (frame: BashPanelFrame, reserveBytes = 0) =>
      stringsFit(frame, limits.maxStringBytes) &&
      frameBudgetViolations({
        root: frame.root,
        line: JSON.stringify(frame),
        limits,
        maxMessageBytes: maxBytes - reserveBytes,
      }).length === 0,
  };
}

function diagnostic(state: BashPanelState, limits: ViewLimits, content: string): BashPanelFrame {
  state.selectedId = undefined;
  state.visibleIds.clear();
  state.page = 0;
  state.pageCount = 1;
  const root = { type: "text" as const, content: clipUtf8(content, limits.maxStringBytes) };
  const frame = { root, actions: [] };
  const { fits } = budget(limits);
  while (root.content && !fits(frame))
    root.content = clipUtf8(root.content, Math.floor(Buffer.byteLength(root.content) / 2));
  if (!fits(frame)) throw new RangeError("Host budget cannot fit a PiBash diagnostic frame");
  return frame;
}

/** Old Hosts get only instructions, never a stop control or an unknown critical node. */
export function renderBashUpgrade(state: BashPanelState, limits: ViewLimits): BashPanelFrame {
  return diagnostic(
    state,
    limits,
    "PiBash 工作区需要支持 view-bash-workspace 的 PiDesk。请升级 PiDesk 并重新打开会话。",
  );
}

interface OutputTail {
  text: string;
  cursor: string;
  totalLines: number;
  retainedLines: number;
  windowLines: number;
  truncated: boolean;
  partial: boolean;
}

function readOutput(job: Job): OutputTail {
  const ring = job.ring;
  const cursor = ring.cursor();
  const committed = Number(cursor);
  const pending = ring.pending().length > 0;
  // The cursor makes this a backward walk over at most 200 committed lines, not the whole ring.
  const snapshot = ring.since(String(Math.max(0, committed - MAX_OUTPUT_LINES)), MAX_OUTPUT_LINES);
  const stats = ring.stats();
  return {
    text: stripAnsi(snapshot.lines.join("\n")),
    cursor,
    totalLines: committed + Number(pending),
    retainedLines: stats.lines + Number(pending),
    windowLines: snapshot.lines.length,
    truncated: stats.truncated,
    partial: job.status === "running",
  };
}

function setOutput(root: ViewBashWorkspaceNode, tail: OutputTail, maxBytes: number): void {
  root.output = tailWithinBytes(tail.text, maxBytes);
  const sentLines = tail.windowLines > 0 && maxBytes > 0 ? root.output.split("\n").length : 0;
  root.cursor = tail.cursor;
  root.outputStartLine = Math.max(1, tail.totalLines - sentLines + 1);
  root.outputMore = tail.retainedLines > sentLines || root.output.length < tail.text.length;
  root.outputTruncated = tail.truncated;
  root.partial = tail.partial;
}

/** Admit background jobs before counting, searching or paging. Never pin selection from another page. */
export function renderBashWorkspace(
  jobs: readonly Job[],
  state: BashPanelState,
  limits: ViewLimits,
): BashPanelFrame {
  const { fits, maxBytes } = budget(limits);
  const fallback = () =>
    diagnostic(
      state,
      limits,
      "Host 协议预算不足，无法显示 PiBash 工作区；请提高节点、选项或消息预算。",
    );
  state.query = clipUtf8(state.query, Math.min(MAX_QUERY_BYTES, limits.maxStringBytes));
  const backgroundJobs = jobs.filter(isBashWorkspaceJob);
  const counts = {
    total: backgroundJobs.length,
    running: backgroundJobs.filter((job) => job.status === "running").length,
    ended: backgroundJobs.filter((job) => job.status === "exited" || job.status === "killed")
      .length,
    orphaned: backgroundJobs.filter((job) => job.status === "orphaned").length,
  };
  const query = state.query.trim().toLowerCase();
  const matched = backgroundJobs
    .filter((job) => {
      const inFilter =
        state.filter === "all" ||
        (state.filter === "ended"
          ? job.status === "exited" || job.status === "killed"
          : job.status === state.filter);
      return (
        inFilter &&
        (!query || `${job.id} ${job.label ?? ""} ${job.command}`.toLowerCase().includes(query))
      );
    })
    .sort(
      (a, b) =>
        Number(b.status === "running") - Number(a.status === "running") ||
        b.startedAt - a.startedAt ||
        b.id.localeCompare(a.id, undefined, { numeric: true }),
    );
  const metadataBytes = Math.max(
    0,
    Math.min(4096, limits.maxStringBytes, Math.floor(maxBytes / 8)),
  );
  let metadataClipped = false;
  const clip = (text: string, cap = metadataBytes) => {
    const bounded = clipUtf8(stripAnsi(text), Math.min(cap, limits.maxStringBytes));
    if (bounded !== stripAnsi(text)) metadataClipped = true;
    return bounded;
  };
  const records: ViewBashJob[] = matched.map((job) => {
    const record = job.snapshot();
    const retained = job.ring.stats();
    const pending = job.ring.pending();
    return {
      ...record,
      // Restored snapshots may describe a larger old ring; report what is available now.
      outputBytes: retained.bytes + Buffer.byteLength(pending),
      outputLines: retained.lines + Number(pending.length > 0),
      command: clip(record.command),
      label: record.label === undefined ? undefined : clip(record.label, 256),
      reason: clip(record.reason, 512),
      logAvailable: record.logAvailable === true && jobLogExists(record.logSessionId, record.id),
    };
  });
  const notice = clipUtf8(
    [
      TAIL_NOTICE,
      state.notice,
      counts.orphaned > 0
        ? "恢复作业仅含上次保存片段，退出及后续输出不可观测，不能在此停止。"
        : undefined,
      metadataClipped ? "部分命令/说明已按 Host 预算截短。" : undefined,
    ]
      .filter(Boolean)
      .join("\n"),
    Math.min(1200, limits.maxStringBytes),
  );
  const longestId = records.reduce(
    (id, job) => (Buffer.byteLength(id) >= Buffer.byteLength(job.id) ? id : job.id),
    "",
  );
  const activeId = records
    .filter((job) => job.status === "running")
    .reduce((id, job) => (Buffer.byteLength(id) >= Buffer.byteLength(job.id) ? id : job.id), "");
  const outputReserve = Math.min(MAX_OUTPUT_BYTES, limits.maxStringBytes, Math.floor(maxBytes / 4));
  const root: ViewBashWorkspaceNode = {
    type: "bash-workspace",
    id: BASH_WORKSPACE_ID,
    jobs: [],
    value: {
      selectedId: longestId || undefined,
      query: state.query,
      filter: state.filter,
      page: matched.length,
    },
    counts,
    matchedJobs: matched.length,
    pageCount: Math.max(1, matched.length),
    outputJobId: longestId || undefined,
    output: "",
    cursor: String(Number.MAX_SAFE_INTEGER),
    outputStartLine: Number.MAX_SAFE_INTEGER,
    outputTruncated: true,
    outputMore: true,
    partial: true,
    stopActionId: activeId ? stopActionId(activeId) : undefined,
    stoppingJobId: longestId || undefined,
    notice,
  };
  const action = (id: string, disabled = false): ViewAction => ({
    id: stopActionId(id),
    label: "停止作业",
    kind: "event",
    variant: "danger",
    disabled,
  });
  const frame: BashPanelFrame = { root, actions: activeId ? [action(activeId)] : [] };
  const pageSize = Math.min(
    MAX_PAGE_JOBS,
    Math.floor(limits.maxOptionItems),
    Math.floor(limits.maxNodes) - 1,
  );
  if ((records.length && pageSize < 1) || !fits(frame, outputReserve)) return fallback();
  const pages: ViewBashJob[][] = [[]];
  for (const record of records) {
    let page = pages[pages.length - 1];
    root.jobs = [...page, record];
    if (page.length >= pageSize || !fits(frame, outputReserve)) {
      if (page.length === 0) return fallback();
      page = [];
      pages.push(page);
      root.jobs = [record];
      if (!fits(frame, outputReserve)) return fallback();
    }
    page.push(record);
  }
  state.pageCount = pages.length;
  state.page = Math.max(0, Math.min(state.page, pages.length - 1));
  root.jobs = pages[state.page];
  const visibleIds = new Set(root.jobs.map((job) => job.id));
  if (!state.selectedId || !visibleIds.has(state.selectedId)) state.selectedId = root.jobs[0]?.id;
  root.value = {
    selectedId: state.selectedId,
    query: state.query,
    filter: state.filter,
    page: state.page,
  };
  root.pageCount = pages.length;
  const selected = matched.find((job) => job.id === state.selectedId);
  root.outputJobId = selected?.id;
  root.stopActionId = selected?.status === "running" ? stopActionId(selected.id) : undefined;
  root.stoppingJobId = state.stoppingJobId;
  frame.actions =
    root.stopActionId && selected ? [action(selected.id, state.stoppingJobId !== undefined)] : [];
  root.output = "";
  root.cursor = "0";
  root.outputStartLine = 1;
  root.outputMore = false;
  root.outputTruncated = false;
  root.partial = false;
  if (selected) {
    const tail = readOutput(selected);
    let outputBytes = Math.min(MAX_OUTPUT_BYTES, limits.maxStringBytes);
    setOutput(root, tail, outputBytes);
    while (outputBytes > 0 && !fits(frame)) {
      outputBytes = Math.floor(outputBytes / 2);
      setOutput(root, tail, outputBytes);
    }
  }
  if (!fits(frame)) return fallback();
  state.visibleIds = visibleIds;
  return frame;
}
