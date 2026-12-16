import type { BuddyPose, BuddyStatus } from "./buddyPose";

export interface BuddyFeedback {
  pose: BuddyPose;
  status: BuddyStatus | null;
}

/** 停留时长属于反馈状态，不改变插画本身的动画节奏。 */
export const BUDDY_FEEDBACK_MS = {
  poke: 1800,
  greeting: 1800,
  greetingCooldown: 30_000,
  drafting: 1200,
  feeding: 1500,
  celebration: 2400,
  error: 2600,
  interrupted: 2200,
  toolError: 1800,
  lonely: 240_000,
  sleep: 600_000,
} as const;

export type BuddyRest = "awake" | "lonely" | "asleep";

interface BuddyFeedbackContext {
  running: boolean;
  switching: boolean;
  alert: boolean;
  compacting: boolean;
  preparing: boolean;
  mood: BuddyFeedback | null;
  interaction: BuddyFeedback | null;
  poke: BuddyPose | null;
  rest: BuddyRest;
}

/** 业务状态先决定含义；空闲互动只在没有工作时出现，点击彩蛋仍可预览姿态。 */
export function resolveBuddyFeedback(context: BuddyFeedbackContext): BuddyFeedback {
  if (context.alert) return { pose: "alert", status: "alert" };
  if (context.switching) return { pose: "tilt", status: "switching" };
  if (context.compacting) return { pose: "eating", status: "compacting" };

  const feedback: BuddyFeedback = context.mood ??
    (context.running
      ? { pose: "thinking", status: "running" }
      : context.preparing
        ? { pose: "eating", status: "preparing" }
        : context.interaction) ?? {
      pose: context.rest === "asleep" ? "sleep" : context.rest === "lonely" ? "sad" : "idle",
      status: null,
    };
  return context.poke ? { ...feedback, pose: context.poke } : feedback;
}
