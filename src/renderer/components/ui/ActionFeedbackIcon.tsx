import { Check, CircleNotch } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { useEffect, useRef } from "react";
import type { ActionFeedbackState } from "../../hooks/useAsyncFeedback";
import { type Gsap, loadGsap, prefersReducedMotion } from "../../utils/animation";
import { ACTION_FEEDBACK_MOTION, NAV_MOTION } from "../../utils/motionTokens";
import styles from "./ActionFeedbackIcon.module.css";

/** 等待与成功共用固定图标槽，业务结果不依赖动效是否加载。 */
export function ActionFeedbackIcon({
  state,
  size,
  idleIcon,
  className,
}: {
  state: ActionFeedbackState;
  size: number;
  idleIcon?: ReactNode;
  className?: string;
}) {
  const iconRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const node = iconRef.current;
    if (!node || state === "idle") return;
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let generation = 0;
    let inViewport = false;
    let context: ReturnType<Gsap["context"]> | null = null;
    let tween: ReturnType<Gsap["to"]> | null = null;
    const stop = () => {
      generation++;
      context?.revert();
      context = null;
      tween = null;
    };
    const syncVisibility = () => {
      tween?.paused(document.hidden || !inViewport);
    };
    const syncPreference = () => {
      stop();
      if (media.matches || prefersReducedMotion()) return;
      const current = generation;
      void loadGsap()
        .then((gsap) => {
          if (disposed || current !== generation || media.matches || !node.isConnected) return;
          context = gsap.context(() => {
            tween =
              state === "loading"
                ? gsap.to(node, {
                    rotation: 360,
                    repeat: -1,
                    duration: ACTION_FEEDBACK_MOTION.loadingCycle,
                    ease: "none",
                    paused: true,
                  })
                : gsap.fromTo(
                    node,
                    {
                      scale: ACTION_FEEDBACK_MOTION.enterScale,
                      rotation: ACTION_FEEDBACK_MOTION.enterRotation,
                    },
                    {
                      scale: 1,
                      rotation: 0,
                      duration: ACTION_FEEDBACK_MOTION.iconPop,
                      ease: NAV_MOTION.easeBack,
                      clearProps: "transform",
                      paused: true,
                    },
                  );
          }, node);
          syncVisibility();
        })
        .catch(() => undefined);
    };
    const observer = new IntersectionObserver((entries) => {
      const entry = entries.find((candidate) => candidate.target === node);
      if (!entry) return;
      inViewport = entry.isIntersecting;
      syncVisibility();
    });
    observer.observe(node);
    document.addEventListener("visibilitychange", syncVisibility);
    media.addEventListener("change", syncPreference);
    syncPreference();
    return () => {
      disposed = true;
      stop();
      observer.disconnect();
      document.removeEventListener("visibilitychange", syncVisibility);
      media.removeEventListener("change", syncPreference);
    };
  }, [state]);

  return (
    <span
      ref={iconRef}
      className={[styles.icon, className ?? ""].filter(Boolean).join(" ")}
      data-state={state}
      aria-hidden="true"
    >
      {state === "loading" ? (
        <CircleNotch size={size} weight="regular" />
      ) : state === "success" ? (
        <Check size={size} weight="regular" />
      ) : (
        idleIcon
      )}
    </span>
  );
}
