import type {
  ComputerCompletionReport,
  ComputerCompletionStage,
} from "../../shared/computer/completion";
import {
  COMPUTER_TASK_LIMITS,
  type ComputerTaskProgress,
  type ComputerTaskStage,
} from "../../shared/computer/tasks";

/** Display facts only. All execution and verification decisions remain in the broker. */
export class ComputerTaskProgressTracker {
  private stages = new Map<string, ComputerTaskStage>();
  private activity: ComputerTaskProgress["activity"] = "thinking";
  private description?: string;
  private verification?: ComputerCompletionReport;

  doing(activity: ComputerTaskProgress["activity"], description?: string): void {
    this.activity = activity;
    this.description = description?.slice(0, COMPUTER_TASK_LIMITS.description);
  }
  action(windowId: string, title: string, description: string): void {
    this.stages.delete(windowId);
    this.stages.set(windowId, {
      windowId,
      title,
      summary: description.slice(0, COMPUTER_TASK_LIMITS.description),
      status: "pending",
    });
    this.verification = undefined;
  }
  invalidate(): void {
    for (const stage of this.stages.values()) stage.status = "pending";
    this.verification = undefined;
  }
  checked(stages: ComputerCompletionStage[]): void {
    for (const stage of stages) {
      this.stages.delete(stage.windowId);
      this.stages.set(stage.windowId, {
        windowId: stage.windowId,
        title: stage.title,
        summary: stage.summary.slice(0, COMPUTER_TASK_LIMITS.description),
        status: "verified",
      });
    }
    this.verification = undefined;
  }
  result(report: ComputerCompletionReport): void {
    this.verification = { method: report.method, reason: report.reason };
    this.doing("thinking");
    if (report.reason !== "conditions_met") {
      for (const stage of this.stages.values()) stage.status = "unverified";
    }
  }
  snapshot(): ComputerTaskProgress {
    const stages = [...this.stages.values()];
    return {
      activity: this.activity,
      description: this.description,
      stages: structuredClone(stages.slice(-COMPUTER_TASK_LIMITS.recentStages)),
      totalStages: stages.length,
      verifiedStages: stages.filter((stage) => stage.status === "verified").length,
      verification: this.verification && structuredClone(this.verification),
    };
  }
}
