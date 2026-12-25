import type { WebContents } from "electron";
import { isNestedBrowserNode, NESTED_NODE_BASE } from "../../shared/browserLimits";
import { getBrowserDocumentVersion } from "./browserDocument";

// 各 debugger 的 NodeId 独立计数。子文档只暴露本次拾取和结构面板实际返回的
// 节点，不从渲染层传来的数字反推 WebContents，也不允许旧句柄回落到主页面。
interface NestedTarget {
  owner: WebContents;
  source: WebContents;
  version: number;
  handles: Map<number, number>;
  nodes: Map<number, number>;
}

let nextHandle = NESTED_NODE_BASE;
let nested: NestedTarget | null = null;

function expose(target: NestedTarget, nodeId: number | null): number | null {
  if (nodeId === null) return null;
  const existing = target.handles.get(nodeId);
  if (existing !== undefined) return existing;
  const handle = nextHandle++;
  target.handles.set(nodeId, handle);
  target.nodes.set(handle, nodeId);
  return handle;
}

/** 仅在采集完成且页面仍属当前会话时交接选中目标。 */
export function publishPickedNode(
  owner: WebContents,
  source: WebContents,
  nodeId: number | null,
  inFrame: boolean,
): number | null {
  nested = null;
  if (nodeId === null || (source === owner && !inFrame)) return nodeId;
  nested = {
    owner,
    source,
    version: getBrowserDocumentVersion(source),
    handles: new Map(),
    nodes: new Map(),
  };
  return expose(nested, nodeId);
}

/** 子窗关闭仅废止它自己的选中项，不能把主页面的试调样式一起清空。 */
export function forgetNestedPick(wc: WebContents): boolean {
  if (nested?.owner !== wc && nested?.source !== wc) return false;
  nested = null;
  return true;
}

/** 只读检查以实际命中的文档为准；结构树返回的子节点沿用同一作用域。 */
export function resolveInspectorNode(owner: WebContents, handle: number) {
  if (!isNestedBrowserNode(handle)) {
    return { wc: owner, nodeId: handle, expose: (id: number | null) => id };
  }
  const target = nested;
  const nodeId = target?.nodes.get(handle);
  if (
    !target ||
    !nodeId ||
    target.owner !== owner ||
    target.source.isDestroyed() ||
    getBrowserDocumentVersion(target.source) !== target.version
  ) {
    throw new Error("节点已失效，请重新拾取");
  }
  return {
    wc: target.source,
    nodeId,
    expose: (id: number | null) => expose(target, id),
  };
}
