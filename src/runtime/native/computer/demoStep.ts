import type { ComputerDemoStep } from "../../../shared/computer/tasks";

/** Annotation mode has its own complete targets; legacy text-only hints do not apply. */
export function computerDemoStepForHost(step: ComputerDemoStep): ComputerDemoStep {
  if (!step.annotations) return step;
  return {
    observationId: step.observationId,
    description: step.description,
    annotations: step.annotations,
  };
}
