import type { PiModelOption } from "../../shared/ipc";

/** 现有覆盖行 / pi 默认模型设置键。 */
export function modelKey(provider: string | null, modelId: string | null): string | null {
  return provider && modelId ? `${provider}/${modelId}` : null;
}

export function modelIdentity(provider: string | null, modelId: string | null): string | null {
  return provider && modelId ? JSON.stringify([provider, modelId]) : null;
}

export function modelDisplayLabel(model: PiModelOption, primary = model.label): string {
  return model.sourceLabel ? `${primary} · ${model.sourceLabel}` : primary;
}

/** 同类匹配保持 pi 的原序，缺省 rank 与显式 0 等价。 */
export function compareModelRank(a: PiModelOption, b: PiModelOption): number {
  return (a.rank ?? 0) - (b.rank ?? 0);
}

/** 完整匹配优先于前缀、子串；排序只作用于传入的厂商范围。 */
export function searchModels<T extends PiModelOption>(
  models: readonly T[],
  query: string,
  rankTies = true,
): T[] {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...models].sort(compareModelRank);
  const matches: { model: T; score: number; index: number }[] = [];
  for (const [index, model] of models.entries()) {
    const fields = [model.label, model.modelId, model.sourceLabel ?? ""].map((field) =>
      field.toLowerCase(),
    );
    const score = fields.includes(needle)
      ? 0
      : fields.some((field) => field.startsWith(needle))
        ? 1
        : fields.some((field) => field.includes(needle))
          ? 2
          : -1;
    if (score >= 0) matches.push({ model, score, index });
  }
  matches.sort(
    (a, b) =>
      a.score - b.score || (rankTies ? compareModelRank(a.model, b.model) : 0) || a.index - b.index,
  );
  return matches.map(({ model }) => model);
}
