import { type Ref, useCallback, useEffect, useImperativeHandle, useRef, useState } from "react";
import type { InputBuddyKind } from "../../../../shared/inputBuddy";
import type { SessionId } from "../../../../shared/ipc";
import { useT } from "../../../hooks/useT";
import { BuddyArt } from "./BuddyArt";
import {
  BUDDY_FEEDBACK_MS,
  type BuddyFeedback,
  type BuddyRest,
  resolveBuddyFeedback,
} from "./buddyFeedback";
import { BUDDY_POSES, type BuddyPose } from "./buddyPose";
import styles from "./InputBuddy.module.css";
import { useBuddyMood } from "./useBuddyMood";

const POKE_POSES = BUDDY_POSES.filter((pose) => pose !== "idle");

export interface InputBuddyHandle {
  /** 一次性情绪（误触发送、点到被禁用的按钮）：不改业务状态，到点自动收回。 */
  nudge: (pose: BuddyPose) => void;
  /** 编辑器的真实聚焦/编辑动作；空闲时打招呼或开心，不替换运行反馈。 */
  interact: (kind: "focus" | "edit") => void;
}

interface InputBuddyProps {
  kind: InputBuddyKind;
  running: boolean;
  switching: boolean;
  alert: boolean;
  compacting: boolean;
  preparing: boolean;
  /** 当前会话运行时 id：伙伴只对当前会话做表情。 */
  sessionId: SessionId | null;
  ref?: Ref<InputBuddyHandle>;
}

interface BuddyInteraction {
  sessionId: SessionId | null;
  feedback: BuddyFeedback;
  poke: boolean;
}

/** 输入栏伙伴：运行反馈与空闲互动共享插画，优先级由 buddyFeedback 统一决定。 */
export function InputBuddy({
  kind,
  running,
  switching,
  alert,
  compacting,
  preparing,
  sessionId,
  ref,
}: InputBuddyProps) {
  const t = useT();
  const [interaction, setInteraction] = useState<BuddyInteraction | null>(null);
  const [rest, setRest] = useState<{ sessionId: SessionId | null; value: BuddyRest }>({
    sessionId,
    value: "awake",
  });
  const interactionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastGreeting = useRef<{ sessionId: SessionId | null; at: number } | null>(null);
  const mood = useBuddyMood(sessionId);
  const busy = running || switching || alert || compacting || preparing;

  const clearInteraction = useCallback((): void => {
    if (interactionTimer.current !== null) clearTimeout(interactionTimer.current);
    interactionTimer.current = null;
    setInteraction(null);
  }, []);

  const showInteraction = useCallback(
    (pose: BuddyPose, poke: boolean, ms: number): void => {
      if (interactionTimer.current !== null) clearTimeout(interactionTimer.current);
      // 连续输入只续期，不让同一表情随着每个按键重新渲染。
      setInteraction((previous) =>
        previous?.sessionId === sessionId &&
        previous.feedback.pose === pose &&
        previous.poke === poke
          ? previous
          : { sessionId, feedback: { pose, status: null }, poke },
      );
      interactionTimer.current = setTimeout(() => {
        interactionTimer.current = null;
        setInteraction(null);
      }, ms);
    },
    [sessionId],
  );

  const interact = useCallback(
    (action: "focus" | "edit"): void => {
      if (busy) return;
      if (action === "focus") {
        const now = Date.now();
        if (
          lastGreeting.current?.sessionId === sessionId &&
          now - lastGreeting.current.at < BUDDY_FEEDBACK_MS.greetingCooldown
        )
          return;
        lastGreeting.current = { sessionId, at: now };
        showInteraction("wave", false, BUDDY_FEEDBACK_MS.greeting);
      } else {
        showInteraction("happy", false, BUDDY_FEEDBACK_MS.drafting);
      }
    },
    [busy, sessionId, showInteraction],
  );

  useImperativeHandle(
    ref,
    () => ({
      nudge: (pose) => {
        if (!alert && !switching && !compacting) {
          showInteraction(pose, true, BUDDY_FEEDBACK_MS.poke);
        }
      },
      interact,
    }),
    [alert, switching, compacting, showInteraction, interact],
  );

  useEffect(() => {
    if (busy) clearInteraction();
  }, [busy, clearInteraction]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: sessionId 切换必须清掉互动和旧计时器
  useEffect(() => {
    clearInteraction();
    return clearInteraction;
  }, [sessionId, clearInteraction]);

  useEffect(() => {
    setRest({ sessionId, value: "awake" });
    if (busy || kind === "none") return;
    let resting = false;
    let lonelyTimer: ReturnType<typeof setTimeout>;
    let sleepTimer: ReturnType<typeof setTimeout>;
    const schedule = (): void => {
      lonelyTimer = setTimeout(() => {
        resting = true;
        setRest({ sessionId, value: "lonely" });
      }, BUDDY_FEEDBACK_MS.lonely);
      sleepTimer = setTimeout(() => {
        resting = true;
        setRest({ sessionId, value: "asleep" });
      }, BUDDY_FEEDBACK_MS.sleep);
    };
    const wake = (): void => {
      if (resting) interact("focus");
      resting = false;
      setRest((previous) =>
        previous.sessionId === sessionId && previous.value === "awake"
          ? previous
          : { sessionId, value: "awake" },
      );
      clearTimeout(lonelyTimer);
      clearTimeout(sleepTimer);
      schedule();
    };
    const onVisibility = (): void => {
      if (!document.hidden) wake();
    };
    schedule();
    window.addEventListener("pointerdown", wake, { passive: true });
    window.addEventListener("keydown", wake);
    window.addEventListener("focus", wake);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      clearTimeout(lonelyTimer);
      clearTimeout(sleepTimer);
      window.removeEventListener("pointerdown", wake);
      window.removeEventListener("keydown", wake);
      window.removeEventListener("focus", wake);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [busy, kind, sessionId, interact]);

  if (kind === "none") return null;

  const currentInteraction = interaction?.sessionId === sessionId ? interaction : null;
  const { pose, status } = resolveBuddyFeedback({
    running,
    switching,
    alert,
    compacting,
    preparing,
    mood,
    interaction: currentInteraction?.poke ? null : (currentInteraction?.feedback ?? null),
    poke: currentInteraction?.poke ? currentInteraction.feedback.pose : null,
    rest: rest.sessionId === sessionId ? rest.value : "awake",
  });
  const label = status
    ? t("session.input.buddy.greetWithStatus", {
        status: t(`session.input.buddy.status.${status}`),
      })
    : t("session.input.buddy.greet");

  const pokeBuddy = (): void => {
    if (alert || switching || compacting) return;
    const pool = POKE_POSES.filter((candidate) => candidate !== pose);
    const next = pool[Math.floor(Math.random() * pool.length)] ?? "happy";
    showInteraction(next, true, BUDDY_FEEDBACK_MS.poke);
  };

  return (
    <button
      type="button"
      className={styles.buddy}
      data-status={status ?? undefined}
      title={label}
      aria-label={label}
      // 按下不把焦点从输入框抢走：点完还能接着打字
      onMouseDown={(event) => event.preventDefault()}
      onClick={pokeBuddy}
    >
      <BuddyArt kind={kind} pose={pose} />
    </button>
  );
}
