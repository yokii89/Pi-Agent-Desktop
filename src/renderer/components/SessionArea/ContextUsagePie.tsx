import type { CSSProperties } from "react";
import styles from "./ContextUsagePie.module.css";

const DANGER_PERCENT = 90;
const WARNING_PERCENT = 70;

export type ContextUsageTone = "normal" | "warning" | "danger";

/** 阈值沿用 pi footer：>90 danger、>70 warning。 */
export function getContextUsageTone(percent: number | null): ContextUsageTone {
  if (percent === null) return "normal";
  if (percent > DANGER_PERCENT) return "danger";
  if (percent > WARNING_PERCENT) return "warning";
  return "normal";
}

interface ContextUsagePieProps {
  /** 已用上下文百分比；null 时显示空饼。 */
  percent: number | null;
  /** 饼图边长，默认 20px。 */
  size?: number;
}

/** 上下文用量饼图：着色扇区表示已用量，浅色区域表示剩余量。 */
export function ContextUsagePie({ percent, size = 20 }: ContextUsagePieProps) {
  const used = Math.min(100, Math.max(0, percent ?? 0));
  const tone = getContextUsageTone(percent);

  return (
    <span
      className={`${styles.pie} ${tone === "normal" ? "" : styles[tone]}`}
      aria-hidden="true"
      style={
        {
          "--context-used": `${used}%`,
          "--context-pie-size": `${size}px`,
        } as CSSProperties
      }
    />
  );
}
