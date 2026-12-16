/**
 * 角色姿态：六个基础姿态来自 docs/动物形象，另外六个用于输入栏互动与运行反馈。
 * 自动姿态由 buddyFeedback 与 buddyActivity 派生；点击彩蛋可以预览全部非 idle 姿态。
 */
export const BUDDY_POSES = [
  "idle",
  "happy",
  "tilt",
  "wave",
  "sleep",
  "alert",
  "thinking",
  "angry",
  "eating",
  "sad",
  "celebration",
  "dizzy",
] as const;

export type BuddyPose = (typeof BUDDY_POSES)[number];

export type BuddyStatus =
  | "running"
  | "switching"
  | "alert"
  | "success"
  | "error"
  | "interrupted"
  | "feeding"
  | "reading"
  | "editing"
  | "working"
  | "retrying"
  | "compacting"
  | "preparing"
  | "toolError";
