import {
  deriveAvailableThinkingLevels,
  isThinkingLevelId,
  type PiModelOption,
  type ThinkingLevelId,
} from "../../shared/ipc";

/** `get_available_thinking_levels` 的 `{ levels }` → 已知档位（保持 pi 返回顺序）。 */
export function mapAvailableThinkingLevels(data: unknown): ThinkingLevelId[] {
  const raw = data && typeof data === "object" ? (data as { levels?: unknown }).levels : undefined;
  if (!Array.isArray(raw)) return [];
  const out: ThinkingLevelId[] = [];
  for (const item of raw) {
    if (isThinkingLevelId(item) && !out.includes(item)) out.push(item);
  }
  return out;
}

/** 只保留桌面识别的输入模态。 */
export function mapModelInput(raw: unknown): PiModelOption["input"] {
  if (!Array.isArray(raw)) return undefined;
  const out: NonNullable<PiModelOption["input"]> = [];
  for (const item of raw) {
    if (item === "text" || item === "image") out.push(item);
  }
  return out.length > 0 ? out : undefined;
}

/** 空目录提示与列表投影必须使用相同的条目判定。 */
export function isModelEntry(item: unknown): item is { provider: string; id: string } {
  return (
    !!item &&
    typeof item === "object" &&
    "provider" in item &&
    typeof item.provider === "string" &&
    "id" in item &&
    typeof item.id === "string"
  );
}

/** 目录与 set_model 共用同一投影，保留原始顺序供客户端稳定排序。 */
export function mapModels(data: unknown): PiModelOption[] {
  const raw =
    data && typeof data === "object" && Array.isArray((data as { models?: unknown }).models)
      ? (data as { models: unknown[] }).models
      : [];
  const out: PiModelOption[] = [];
  for (const item of raw) {
    if (!isModelEntry(item)) continue;
    const record = item as typeof item & {
      name?: unknown;
      label?: unknown;
      rank?: unknown;
      input?: unknown;
      contextWindow?: unknown;
      maxTokens?: unknown;
      reasoning?: unknown;
      thinkingLevelMap?: unknown;
    };
    const label =
      typeof record.name === "string" && record.name
        ? record.name
        : `${record.provider}/${record.id}`;
    const sourceLabel = typeof record.label === "string" ? record.label.trim() : "";
    const input = mapModelInput(record.input);
    const contextWindow =
      typeof record.contextWindow === "number" &&
      Number.isFinite(record.contextWindow) &&
      record.contextWindow > 0
        ? record.contextWindow
        : undefined;
    const maxTokens =
      typeof record.maxTokens === "number" &&
      Number.isFinite(record.maxTokens) &&
      record.maxTokens > 0
        ? record.maxTokens
        : undefined;
    // 可用档位来自 pi 组合后的模型（含 modelOverrides）；缺 reasoning 表示旧版 pi，未知
    const availableThinkingLevels =
      typeof record.reasoning === "boolean"
        ? deriveAvailableThinkingLevels(record.reasoning, record.thinkingLevelMap)
        : undefined;
    out.push({
      provider: record.provider,
      modelId: record.id,
      label,
      ...(sourceLabel ? { sourceLabel } : {}),
      ...(typeof record.rank === "number" && Number.isFinite(record.rank)
        ? { rank: record.rank }
        : {}),
      ...(input ? { input } : {}),
      ...(contextWindow !== undefined ? { contextWindow } : {}),
      ...(maxTokens !== undefined ? { maxTokens } : {}),
      ...(availableThinkingLevels ? { availableThinkingLevels } : {}),
    });
  }
  return out;
}
