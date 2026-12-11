import type { StylePatchDeclaration } from "../../shared/ipc";
import { formatStylePatchCss } from "../../shared/stylePatchCss";

export interface StyleNodePatch {
  selector: string;
  declarations: StylePatchDeclaration[];
}

/** CSS intent captured before preview writes can settle or remove old overrides. */
export interface StyleCssIntent extends StyleNodePatch {
  nodeId: number;
  removedNames: string[];
}

/** CSS custom properties preserve case; regular declaration names do not. */
export function normalizeDeclName(name: string): string {
  const trimmed = name.trim();
  return trimmed.startsWith("--") ? trimmed : trimmed.toLowerCase();
}

/** Capture removals separately so applying a deletion does not erase its review intent. */
export function captureStyleCssIntent(
  applied: ReadonlyMap<number, StyleNodePatch>,
  drafts: ReadonlyMap<number, StyleNodePatch>,
): StyleCssIntent[] {
  return [...new Map([...applied, ...drafts])].map(([nodeId, patch]) => ({
    nodeId,
    selector: patch.selector,
    declarations: patch.declarations.map((decl) => ({ ...decl })),
    removedNames: (applied.get(nodeId)?.declarations ?? [])
      .filter((previous) => previous.enabled)
      .filter(
        (previous) =>
          !patch.declarations.some(
            (decl) =>
              decl.enabled && normalizeDeclName(decl.name) === normalizeDeclName(previous.name),
          ),
      )
      .map((decl) => decl.name),
  }));
}

/** Format one complete intent; unresolved selectors reject the export instead of dropping rules. */
export function formatStyleCssIntent(
  intent: StyleCssIntent[],
  host: string,
  resolvedSelectors: ReadonlyMap<number, string> = new Map(),
): string {
  const entries = intent
    .filter((entry) => entry.removedNames.length || entry.declarations.some((decl) => decl.enabled))
    .map((entry) => ({
      ...entry,
      selector: resolvedSelectors.get(entry.nodeId) || entry.selector,
    }));
  if (entries.some((entry) => !entry.selector.trim())) return "";
  const css = formatStylePatchCss(entries, host);
  const removals = entries
    .filter((entry) => entry.removedNames.length)
    .map((entry) => `/* Remove from ${entry.selector}: ${entry.removedNames.join(", ")} */`);
  return [css, ...removals].filter(Boolean).join("\n\n");
}
