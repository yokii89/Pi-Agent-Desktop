import type { ComputerFinish } from "../../shared/computer/actions";
import type { ComputerObservation } from "../../shared/computer/protocol";

/** Compare observable content, excluding capture-local IDs and timestamps. */
export function computerCompletionContent(
  observation: ComputerObservation,
  visual: boolean,
): string {
  const elements = observation.elements
    .map((e) =>
      JSON.stringify({
        role: e.role,
        automationId: e.automationId,
        name: e.name,
        value: e.value,
        enabled: e.enabled,
        offscreen: e.offscreen,
        patterns: e.patterns,
        ...(visual ? { bounds: e.bounds } : {}),
      }),
    )
    .sort();
  return JSON.stringify({
    elements,
    ...(visual ? { geometry: observation.geometry, image: observation.image?.base64 } : {}),
  });
}

/** Exact checks retain their original identity, ambiguity and baseline-change requirements. */
export function checkComputerCompletion(
  previous: ComputerObservation,
  observation: ComputerObservation,
  baseline: ComputerObservation | undefined,
  checks: ComputerFinish["checks"],
): boolean {
  return (checks ?? []).every((check) => {
    const element = previous.elements.find((e) => e.id === check.elementId);
    if (!element || element[check.property] !== check.equals) return false;
    const sameControl = (e: ComputerObservation["elements"][number]) =>
      e.role === element.role &&
      e.automationId === element.automationId &&
      e.bounds.every((n, i) => n === element.bounds[i]);
    if (baseline?.elements.some((e) => sameControl(e) && e[check.property] === check.equals))
      return false;
    const matches = observation.elements.filter(
      (e) => sameControl(e) && (element.automationId !== "" || e.name === element.name),
    );
    return matches.length === 1 && matches[0][check.property] === check.equals;
  });
}
