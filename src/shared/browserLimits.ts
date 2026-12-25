/** 主进程强制限制与渲染层禁用/提示共用，避免两处上限不一致。 */
export const MAX_BROWSER_INSTANCES = 20;

/** CDP NodeId 为 32 位。子窗口和内嵌文档使用独立的只读句柄，不与主文档节点混用。 */
export const NESTED_NODE_BASE = 2 ** 32;

/** 样式预览表属于页签主文档，不能用子文档的选择器写入。 */
export function isNestedBrowserNode(id: number | null): boolean {
  return id !== null && id >= NESTED_NODE_BASE;
}
