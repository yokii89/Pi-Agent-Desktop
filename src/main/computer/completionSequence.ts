import { createHash, randomUUID } from "node:crypto";
import type { ComputerFinish, ComputerFinishTarget } from "../../shared/computer/actions";
import {
  COMPUTER_COMPLETION_LIMITS,
  type ComputerCompletionDecision,
  type ComputerCompletionReport,
  type ComputerCompletionReview,
  type ComputerCompletionStage,
} from "../../shared/computer/completion";
import type { ComputerObservation } from "../../shared/computer/protocol";
import { checkComputerCompletion, computerCompletionContent } from "./completion";
import type { ComputerTaskEvidence } from "./taskEvidence";

const digest = (observation: ComputerObservation, visual: boolean) =>
  createHash("sha256").update(computerCompletionContent(observation, visual)).digest("hex");
function rebind(
  conditions: ComputerFinishTarget,
  previous: ComputerObservation,
  observation: ComputerObservation,
): ComputerFinishTarget {
  const checks = conditions.checks?.map((check) => {
    const old = previous.elements.find((element) => element.id === check.elementId);
    const fresh = observation.elements.filter(
      (element) =>
        old &&
        element.role === old.role &&
        element.automationId === old.automationId &&
        element.bounds.every((value, i) => value === old.bounds[i]) &&
        (old.automationId !== "" || element.name === old.name),
    );
    if (fresh.length !== 1) throw new Error("COMPUTER_EVIDENCE");
    return { ...check, elementId: fresh[0].id };
  });
  return { ...conditions, observationId: observation.observationId, checks };
}
type Result =
  | { kind: "review"; review: ComputerCompletionReview }
  | {
      kind: "done";
      report: ComputerCompletionReport;
      checkpoint: boolean;
      stages: ComputerCompletionStage[];
    };
interface Stage {
  conditions: ComputerFinishTarget;
  digest: string;
  visual: boolean;
  facts: ComputerCompletionStage;
}

/** Sequential evidence review keeps only one window's images in memory at a time. */
export class ComputerCompletionSequence {
  private queue: ComputerFinishTarget[];
  private stages: Stage[] = [];
  private pending?: {
    review: ComputerCompletionReview;
    conditions: ComputerFinishTarget;
    previous: ComputerObservation;
    expires: number;
    final: boolean;
  };
  constructor(
    private deps: {
      store: ComputerTaskEvidence;
      currentId: string;
      evidence: ComputerFinish;
      capture: (windowId: string) => Promise<ComputerObservation>;
      title: (windowId: string) => string;
      now: () => number;
      active: () => void;
    },
  ) {
    const { evidence, currentId, store } = deps;
    if (evidence.windowId && evidence.windowId !== currentId) throw new Error("COMPUTER_TARGET");
    const supplied: ComputerFinishTarget[] = [
      ...(evidence.targets ?? []),
      {
        windowId: currentId,
        observationId: evidence.observationId,
        summary: evidence.summary,
        checks: evidence.checks,
        criteria: evidence.criteria,
      },
    ];
    const byId = new Map<string, ComputerFinishTarget>();
    if (!evidence.checkpoint)
      for (const conditions of store.checkpoints()) byId.set(conditions.windowId, conditions);
    const seen = new Set<string>();
    for (const conditions of supplied) {
      if (seen.has(conditions.windowId)) throw new Error("COMPUTER_EVIDENCE");
      seen.add(conditions.windowId);
      if (store.read(conditions.windowId).latest.observationId !== conditions.observationId)
        throw new Error("COMPUTER_STALE_OBSERVATION");
      byId.set(conditions.windowId, conditions);
    }
    // Keep the selected window last, including the final independent capture.
    const current = byId.get(currentId);
    byId.delete(currentId);
    this.queue = [...byId.values(), ...(current ? [current] : [])];
  }
  async start(): Promise<Result> {
    const covered = new Set(this.queue.map((item) => item.windowId));
    if (!this.deps.evidence.checkpoint && this.deps.store.written().some((id) => !covered.has(id)))
      return this.done("targets_unverified");
    return this.next();
  }
  async decide(id: string, decision: ComputerCompletionDecision): Promise<Result> {
    this.deps.active();
    const pending = this.pending;
    this.pending = undefined;
    if (!pending || id !== pending.review.id) throw new Error("COMPUTER_STALE_OBSERVATION");
    if (this.deps.now() >= pending.expires) return this.done("review_expired");
    if (decision.status !== "reviewed")
      return this.done(
        decision.status === "timeout"
          ? "review_timeout"
          : decision.status === "invalid"
            ? "review_invalid"
            : "review_unavailable",
      );
    const verdict = decision.verdict;
    if (verdict.criteria.length !== pending.review.criteria.length)
      return this.done("review_invalid");
    if (verdict.goal !== "met" || verdict.criteria.some((item) => item.after !== "met"))
      return this.done("conditions_unmet");
    if (
      !pending.final &&
      this.deps.store.written().includes(pending.conditions.windowId) &&
      !verdict.criteria.some((item) => item.before === "not_met")
    )
      return this.done("no_progress");
    let fresh: ComputerObservation;
    try {
      fresh = await this.deps.capture(pending.conditions.windowId);
    } catch {
      this.deps.active();
      return this.done("target_unavailable");
    }
    this.deps.active();
    const visual = pending.review.criteria.some((item) => item.kind === "visual");
    if (this.deps.now() >= pending.expires) return this.done("review_expired");
    if (digest(fresh, visual) !== digest(pending.review.observation, visual))
      return this.done("evidence_changed");
    if (pending.final) return this.accept();
    this.record(
      pending.conditions,
      pending.previous,
      fresh,
      verdict.criteria.map((item) => item.evidence),
    );
    return this.next();
  }
  private async next(): Promise<Result> {
    this.deps.active();
    while (this.queue.length) {
      const conditions = this.queue.shift();
      if (!conditions) break;
      const stored = this.deps.store.read(conditions.windowId);
      const previous =
        stored.latest.observationId === conditions.observationId
          ? stored.latest
          : stored.checkpoint?.observationId === conditions.observationId
            ? stored.checkpoint
            : undefined;
      if (!previous) return this.done("evidence_changed");
      let observation: ComputerObservation;
      try {
        observation = await this.deps.capture(conditions.windowId);
      } catch {
        this.deps.active();
        return this.done("target_unavailable");
      }
      this.deps.active();
      if (
        !checkComputerCompletion(
          previous,
          observation,
          this.deps.store.written().includes(conditions.windowId) ? stored.baseline : undefined,
          conditions.checks,
        )
      )
        return this.done("checks_failed");
      const visual = conditions.criteria?.some((item) => item.kind === "visual") ?? false;
      if (visual && (!stored.baseline.image || !observation.image))
        return this.done("visual_unavailable");
      if (conditions.criteria?.length)
        return this.review(conditions, stored.baseline, previous, observation, false);
      this.record(conditions, previous, observation, []);
    }
    if (this.deps.evidence.checkpoint) return this.accept();
    const current = this.stages.find((stage) => stage.conditions.windowId === this.deps.currentId);
    if (!current) return this.done("targets_unverified");
    const stored = this.deps.store.read(this.deps.currentId);
    // The final isolated request sees checked facts from every stage and the full original goal.
    return this.review(
      {
        ...current.conditions,
        criteria: current.conditions.criteria?.length
          ? current.conditions.criteria
          : [
              {
                kind: "semantic",
                condition:
                  "The full original user goal is satisfied by all independently checked window outcomes.",
              },
            ],
      },
      stored.baseline,
      stored.latest,
      stored.latest,
      true,
    );
  }
  private review(
    conditions: ComputerFinishTarget,
    baseline: ComputerObservation,
    previous: ComputerObservation,
    observation: ComputerObservation,
    final: boolean,
  ): Result {
    const review: ComputerCompletionReview = {
      id: randomUUID(),
      summary: this.deps.evidence.summary,
      criteria: conditions.criteria ?? [],
      baseline,
      observation,
      scope: final ? "task" : "stage",
      stages: this.stages.map((stage) => stage.facts),
    };
    this.pending = {
      review,
      conditions,
      previous,
      final,
      expires: this.deps.now() + COMPUTER_COMPLETION_LIMITS.reviewMs,
    };
    return { kind: "review", review: structuredClone(review) };
  }
  private record(
    conditions: ComputerFinishTarget,
    previous: ComputerObservation,
    observation: ComputerObservation,
    evidence: string[],
  ): void {
    const bound = rebind(conditions, previous, observation);
    const facts: ComputerCompletionStage = {
      windowId: conditions.windowId,
      title: this.deps.title(conditions.windowId),
      summary: conditions.summary,
      conditions: [
        ...(conditions.criteria?.map((item) => item.condition) ?? []),
        ...(conditions.checks?.map((check) =>
          JSON.stringify({ property: check.property, equals: check.equals }),
        ) ?? []),
      ],
      evidence: [
        ...evidence,
        ...(bound.checks?.map((check) =>
          JSON.stringify(observation.elements.find((element) => element.id === check.elementId)),
        ) ?? []),
      ],
    };
    const visual = conditions.criteria?.some((item) => item.kind === "visual") ?? false;
    this.stages.push({ conditions: bound, facts, visual, digest: digest(observation, visual) });
    this.deps.store.save(bound, facts, observation);
  }
  private async accept(): Promise<Result> {
    const rebound = new Map<string, ComputerFinishTarget>();
    for (const stage of this.stages) {
      const reference = this.deps.store.read(stage.conditions.windowId).checkpoint;
      if (!reference) return this.done("evidence_changed");
      let observation: ComputerObservation;
      try {
        observation = await this.deps.capture(stage.conditions.windowId);
      } catch {
        this.deps.active();
        return this.done("target_unavailable");
      }
      this.deps.active();
      if (stage.digest !== digest(observation, stage.visual)) return this.done("evidence_changed");
      rebound.set(stage.conditions.windowId, rebind(stage.conditions, reference, observation));
    }
    for (const stage of this.stages) {
      const observation = this.deps.store.read(stage.conditions.windowId).latest;
      const conditions = rebound.get(stage.conditions.windowId);
      if (!conditions) return this.done("evidence_changed");
      this.deps.store.save(conditions, stage.facts, observation);
    }
    return this.done("conditions_met");
  }
  private done(reason: ComputerCompletionReport["reason"]): Result {
    return {
      kind: "done",
      report: { method: "model", reason },
      checkpoint: this.deps.evidence.checkpoint === true,
      stages: reason === "conditions_met" ? this.stages.map((stage) => stage.facts) : [],
    };
  }
}
