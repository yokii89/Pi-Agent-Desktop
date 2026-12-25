import type { WebContents } from "electron";
import type {
  StylePatchDeclaration,
  StylePatchExportResult,
  StylePatchResult,
} from "../../shared/ipc";
import { formatStylePatchCss as formatSharedStylePatchCss } from "../../shared/stylePatchCss";
import { getBrowserDocumentVersion } from "./browserDocument";
import { sendCommand } from "./cdp";
import { ensureDocumentRequested } from "./inspectorCdp";

/**
 * 样式热更改写路径（docs/design/22 §5.1）——把用户在「样式」tab 拧出来的调整
 * 写进 **PiDesk 调整样式表**（CDP `CSS.createStyleSheet` + 整表 `setStyleSheetText`），
 * 页面立刻热更，不落盘、不碰作者规则与 DOM。
 *
 * 分层：本文件只持有「selector → 声明」意图并整表重写；协议形状在 `inspectorCdp.ts`，
 * 只读三件套在 `inspector.ts`。导航时 reset，切实例时先 retire 并清理旧表。
 */

interface FrameTreeResult {
  frameTree: { frame: { id: string } };
}

interface CreateStyleSheetResult {
  styleSheetId: string;
}

interface ResolveNodeResult {
  object: { objectId: string };
}

interface CallFunctionOnResult {
  result: { type: string; value?: unknown };
}

interface PatchState {
  patches: Map<string, StylePatchDeclaration[]>;
  sheetId: string | null;
  owner: WebContents | null;
  documentVersion: number | null;
}

let generation = 0;
let state: PatchState = {
  patches: new Map(),
  sheetId: null,
  owner: null,
  documentVersion: null,
};
let writes: Promise<unknown> = Promise.resolve();
// 同步新建页签不能等待 CDP；保留旧表身份，清理失败后切回该页时仍可重试。
const retiredStates = new WeakMap<WebContents, Set<PatchState>>();

function enqueue<T>(operation: () => Promise<T>): Promise<T> {
  const result = writes.then(operation);
  writes = result.catch(() => {});
  return result;
}

function assertCurrent(expected: PatchState, epoch: number, wc: WebContents): void {
  if (
    epoch !== generation ||
    expected !== state ||
    expected.owner !== wc ||
    wc.isDestroyed() ||
    expected.documentVersion !== getBrowserDocumentVersion(wc)
  ) {
    throw new Error("页面已变更，请重新拾取元素");
  }
}

/** 是否仍有热更改挂着（退出拾取时决定要不要保住 CSS 域）。 */
export function hasStylePatches(): boolean {
  return state.patches.size > 0;
}

/** 仅用于文档销毁：旧表随文档消失；切页必须先 retireStylePatches。 */
export function resetStylePatches(): void {
  generation += 1;
  state = { patches: new Map(), sheetId: null, owner: null, documentVersion: null };
}

/** 同步废止旧写任务，排队清空旧页样式；失败保留表身份供下次重试。 */
export function retireStylePatches(wc: WebContents): Promise<void> {
  const previous = state;
  resetStylePatches();
  if (previous.owner === wc) {
    const pending = retiredStates.get(wc) ?? new Set<PatchState>();
    pending.add(previous);
    retiredStates.set(wc, pending);
  }
  return clearRetiredStylePatches(wc);
}

/** 切回页签前等待（或重试）同步新建页签遗留的清理。 */
export function clearRetiredStylePatches(wc: WebContents): Promise<void> {
  return enqueue(async () => {
    const pending = retiredStates.get(wc);
    if (!pending) return;
    for (const previous of pending) {
      const obsolete = (): boolean =>
        wc.isDestroyed() ||
        previous.owner !== wc ||
        previous.documentVersion !== getBrowserDocumentVersion(wc);
      try {
        if (previous.sheetId && !obsolete()) {
          await sendCommand(wc, "CSS.enable");
          if (!obsolete()) {
            await sendCommand(wc, "CSS.setStyleSheetText", {
              styleSheetId: previous.sheetId,
              text: "",
            });
          }
        }
      } catch (err) {
        // 文档已消失或 CDP 明确确认表不存在才算清理完成；传输/写入失败保留重试。
        const missing =
          err instanceof Error && /No style\s?sheet with given id found/i.test(err.message);
        if (!obsolete() && !missing) throw err;
      }
      pending.delete(previous);
    }
  });
}

function enabledDecls(decls: StylePatchDeclaration[]): StylePatchDeclaration[] {
  return decls.filter((decl) => decl.enabled && decl.name.trim() && decl.value.trim());
}

function formatDeclaration(decl: StylePatchDeclaration): string {
  return `${decl.name.trim()}: ${decl.value.trim()}${decl.important ? " !important" : ""};`;
}

function buildRuleText(selector: string, decls: StylePatchDeclaration[]): string | null {
  const body = enabledDecls(decls);
  if (body.length === 0) return null;
  const lines = body.map((decl) => `  ${formatDeclaration(decl)}`).join("\n");
  return `${selector} {\n${lines}\n}`;
}

function buildSheetText(patches: Map<string, StylePatchDeclaration[]>): string {
  const rules: string[] = [];
  for (const [selector, decls] of patches) {
    const text = buildRuleText(selector, decls);
    if (text) rules.push(text);
  }
  return rules.join("\n\n");
}

/**
 * 纯函数：把调整列表格式化为可读 CSS（与 UI「复制 CSS」一致）。
 * 导出供单测；`exportOverrideCss` 是它的模块状态包装。
 */
export function formatStylePatchCss(
  entries: Array<{ selector: string; declarations: StylePatchDeclaration[] }>,
  host: string,
): string {
  return formatSharedStylePatchCss(entries, host);
}

async function ensureOverrideSheet(
  wc: WebContents,
  expected: PatchState,
  epoch: number,
): Promise<string> {
  assertCurrent(expected, epoch, wc);
  if (expected.sheetId) return expected.sheetId;
  await sendCommand(wc, "CSS.enable");
  assertCurrent(expected, epoch, wc);
  await ensureDocumentRequested(wc);
  assertCurrent(expected, epoch, wc);
  const tree = await sendCommand<FrameTreeResult>(wc, "Page.getFrameTree");
  assertCurrent(expected, epoch, wc);
  const frameId = tree.frameTree?.frame?.id;
  if (!frameId) throw new Error("页面 frame 不可用");
  const created = await sendCommand<CreateStyleSheetResult>(wc, "CSS.createStyleSheet", {
    frameId,
  });
  // 先记在旧状态上：同步切页期间返回的空表也必须能由退休清理路径找到。
  expected.sheetId = created.styleSheetId || null;
  assertCurrent(expected, epoch, wc);
  if (!expected.sheetId) throw new Error("无法创建调整样式表");
  return expected.sheetId;
}

async function flushSheet(
  wc: WebContents,
  expected: PatchState,
  epoch: number,
  candidate: Map<string, StylePatchDeclaration[]>,
): Promise<void> {
  const styleSheetId = await ensureOverrideSheet(wc, expected, epoch);
  assertCurrent(expected, epoch, wc);
  await sendCommand(wc, "CSS.setStyleSheetText", {
    styleSheetId,
    text: buildSheetText(candidate),
  });
  assertCurrent(expected, epoch, wc);
  expected.patches = candidate;
}

/** 页面侧重算唯一 selector（与 browserPick.COLLECT_FN 同策略，供入参为空时回退）。 */
const SELECTOR_FN = `function (provided) {
  var el = this;
  if (!el || el.nodeType !== 1 || !el.isConnected || el.ownerDocument !== document || document.defaultView?.frameElement) return "";
  function verified(selector) {
    try {
      var matches = document.querySelectorAll(selector);
      return matches.length === 1 && matches[0] === el ? selector : "";
    }
    catch (e) { return ""; }
  }
  if (provided) return verified(provided);
  var parts = [];
  var current = el;
  var depth = 0;
  while (current && current.nodeType === 1 && depth < 8) {
    var tag = current.nodeName.toLowerCase();
    if (tag === "html") { parts.unshift(tag); break; }
    if (current.id) {
      var idSelector = "#" + CSS.escape(current.id);
      if (document.querySelectorAll(idSelector).length === 1) {
        parts.unshift(idSelector);
        break;
      }
    }
    var selector = tag;
    var classValue = typeof current.className === "string" ? current.className.trim() : "";
    if (classValue) {
      var classSelector = tag + "." + classValue.split(/\\s+/).map(function (c) { return CSS.escape(c); }).join(".");
      try {
        if (document.querySelectorAll(classSelector).length === 1) {
          parts.unshift(classSelector);
          break;
        }
      } catch (e) { /* 非法类名时回退 */ }
      selector += "." + classValue.split(/\\s+/).map(function (c) { return CSS.escape(c); }).join(".");
    }
    var parent = current.parentElement;
    if (parent) {
      var siblings = Array.prototype.filter.call(parent.children, function (c) {
        return c.nodeName === current.nodeName;
      });
      if (siblings.length > 1) {
        selector += ":nth-of-type(" + (Array.prototype.indexOf.call(siblings, current) + 1) + ")";
      }
    }
    parts.unshift(selector);
    current = parent;
    depth += 1;
  }
  return verified(parts.join(" > "));
}`;

async function resolveSelector(
  wc: WebContents,
  nodeId: number,
  fallback: string,
  expected: PatchState,
  epoch: number,
): Promise<string> {
  assertCurrent(expected, epoch, wc);
  await ensureDocumentRequested(wc);
  assertCurrent(expected, epoch, wc);
  const resolved = await sendCommand<ResolveNodeResult>(wc, "DOM.resolveNode", { nodeId });
  assertCurrent(expected, epoch, wc);
  const objectId = resolved.object?.objectId;
  if (!objectId) throw new Error("目标节点已脱离文档");
  const evaluated = await sendCommand<CallFunctionOnResult>(wc, "Runtime.callFunctionOn", {
    objectId,
    functionDeclaration: SELECTOR_FN,
    arguments: [{ value: fallback.trim() }],
    returnByValue: true,
  });
  assertCurrent(expected, epoch, wc);
  const value = typeof evaluated.result?.value === "string" ? evaluated.result.value : "";
  if (!value) throw new Error("节点已脱离文档或 selector 已不再指向该节点");
  return value;
}

function assertSafeDeclaration(decl: StylePatchDeclaration): void {
  const name = decl.name.trim();
  const value = decl.value.trim();
  if (!name || !value) throw new Error("属性名与值不能为空");
  // 声明写进规则体时用 `name: value;`，任一段带花括号/分号都会截断规则
  if (/[{};]/.test(name) || /[{};]/.test(value)) {
    throw new Error("属性名或值含有非法字符");
  }
}

/**
 * 全量替换某 selector 的调整声明并整表刷新（热更）。
 * 传入的 declarations 是 UI 权威列表（含未启用项）；写入规则时只保留 enabled。
 */
export async function applyStylePatch(
  wc: WebContents,
  nodeId: number,
  selector: string,
  declarations: StylePatchDeclaration[],
): Promise<StylePatchResult> {
  for (const decl of declarations) assertSafeDeclaration(decl);
  const expected = state;
  const epoch = generation;
  if (!expected.owner) {
    expected.owner = wc;
    expected.documentVersion = getBrowserDocumentVersion(wc);
  }
  return enqueue(async () => {
    assertCurrent(expected, epoch, wc);
    const resolved = await resolveSelector(wc, nodeId, selector, expected, epoch);
    assertCurrent(expected, epoch, wc);
    const next = declarations.map((decl) => ({
      name: decl.name.trim(),
      value: decl.value.trim(),
      important: Boolean(decl.important),
      enabled: decl.enabled !== false,
    }));
    const candidate = new Map(expected.patches);
    if (next.length === 0) candidate.delete(resolved);
    else candidate.set(resolved, next);
    await flushSheet(wc, expected, epoch, candidate);
    return { selector: resolved, applied: enabledDecls(next) };
  });
}

/** 删除某 selector 的整条调整；selector 为 null 时清空全部。 */
export async function clearStylePatch(wc: WebContents, selector: string | null): Promise<void> {
  const expected = state;
  const epoch = generation;
  if (!expected.owner) {
    expected.owner = wc;
    expected.documentVersion = getBrowserDocumentVersion(wc);
  }
  return enqueue(async () => {
    assertCurrent(expected, epoch, wc);
    const candidate = new Map(expected.patches);
    if (selector === null) candidate.clear();
    else candidate.delete(selector.trim());
    if (!expected.sheetId && candidate.size === 0) return;
    await flushSheet(wc, expected, epoch, candidate);
  });
}

/** 导出当前调整为可读 CSS（与 UI「复制 CSS」一致）。 */
export function exportOverrideCss(host: string): StylePatchExportResult {
  return {
    css: formatStylePatchCss(
      [...state.patches.entries()].map(([selector, declarations]) => ({ selector, declarations })),
      host,
    ),
  };
}
