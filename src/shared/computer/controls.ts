import type { ComputerAction } from "./actions";
import { computerId } from "./actions";
import type { ComputerElement } from "./protocol";

/** Exact predicates within one current observation, never a global UIA query. */
export interface ComputerLocator {
  observationId: string;
  selector: { automationId?: string; name?: string; role?: number };
}
export type ComputerLocation =
  | { status: "matched"; matches: 1; element: ComputerElement }
  | { status: "missing" | "ambiguous"; matches: number; element?: never };

export function isComputerLocator(value: unknown): value is ComputerLocator {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const v = value as Record<string, unknown>;
  if (
    !computerId(v.observationId, 64) ||
    Object.keys(v).some((k) => k !== "observationId" && k !== "selector") ||
    !v.selector ||
    typeof v.selector !== "object" ||
    Array.isArray(v.selector)
  )
    return false;
  const s = v.selector as Record<string, unknown>;
  return (
    [s.automationId, s.name, s.role].some((v) => v !== undefined) &&
    Object.keys(s).every((k) => ["automationId", "name", "role"].includes(k)) &&
    (s.automationId === undefined || computerId(s.automationId, 256)) &&
    (s.name === undefined || computerId(s.name, 512)) &&
    (s.role === undefined ||
      (Number.isInteger(s.role) && Number(s.role) > 0 && Number(s.role) <= 100000))
  );
}

/** Ambiguity is explicit; refine or observe again instead of picking the first match. */
export function locateComputerElement(
  elements: ComputerElement[],
  selector: ComputerLocator["selector"],
): ComputerLocation {
  const found = elements.filter(
    (e) =>
      (selector.automationId === undefined || e.automationId === selector.automationId) &&
      (selector.name === undefined || e.name === selector.name) &&
      (selector.role === undefined || e.role === selector.role),
  );
  return found.length === 1
    ? { status: "matched", matches: 1, element: structuredClone(found[0]) }
    : { status: found.length ? "ambiguous" : "missing", matches: found.length };
}

/** Background authority has no pointer, focus, key or unsupported-pattern fallback. */
export function supportsBackgroundAction(
  action: ComputerAction,
  element?: ComputerElement,
): boolean {
  if (element?.enabled !== true || element.offscreen !== false) return false;
  if (action.kind === "click" && "elementId" in action) return element.patterns?.invoke === true;
  return action.kind === "type" && action.mode === "replace" && element.patterns?.setValue === true;
}
