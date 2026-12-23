import { useEffect, useRef } from "react";
import { useT } from "../../hooks/useT";
import { type Gsap, loadGsap, prefersReducedMotion } from "../../utils/animation";
import { BRAND_WAVE_MOTION } from "../../utils/motionTokens";
import styles from "./SideNavBrand.module.css";

const LETTERS = ["P", "i", "D", "e", "s", "k"] as const;

/** 侧栏品牌：悬停、键盘聚焦或点击时逐字轻跳，折叠态沿用单字母反馈。 */
export function SideNavBrand({ collapsed = false }: { collapsed?: boolean }) {
  const t = useT();
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const button = buttonRef.current;
    if (!button) return;
    const name = button.querySelector<HTMLSpanElement>(`.${styles.name}`);
    if (!name) return;
    const letters = collapsed
      ? [name]
      : Array.from(name.querySelectorAll<HTMLSpanElement>(`.${styles.letter}`));
    const media = window.matchMedia("(prefers-reduced-motion: reduce)");
    let disposed = false;
    let generation = 0;
    let context: ReturnType<Gsap["context"]> | null = null;
    const stop = () => {
      generation++;
      context?.revert();
      context = null;
    };
    const play = () => {
      stop();
      if (prefersReducedMotion() || document.hidden) return;
      const current = generation;
      void loadGsap()
        .then((gsap) => {
          // 首次动态加载期间可能折叠、切走或再次触发，只兑现最后一次交互。
          if (disposed || current !== generation || media.matches || document.hidden) return;
          const lift =
            -Number.parseFloat(getComputedStyle(button).fontSize) * BRAND_WAVE_MOTION.lift;
          context = gsap.context(() => {
            const timeline = gsap.timeline({ onComplete: stop });
            letters.forEach((letter, index) => {
              const at = index * BRAND_WAVE_MOTION.stagger;
              timeline
                .to(
                  letter,
                  {
                    y: lift,
                    rotation: BRAND_WAVE_MOTION.rotation,
                    duration: BRAND_WAVE_MOTION.rise,
                    ease: BRAND_WAVE_MOTION.easeRise,
                  },
                  at,
                )
                .to(
                  letter,
                  {
                    y: 0,
                    rotation: 0,
                    duration: BRAND_WAVE_MOTION.fall,
                    ease: BRAND_WAVE_MOTION.easeFall,
                  },
                  at + BRAND_WAVE_MOTION.rise,
                );
            });
          }, button);
        })
        .catch(() => undefined);
    };
    const onPointerEnter = (event: PointerEvent) => {
      if (event.pointerType !== "touch") play();
    };
    const onFocus = () => {
      if (button.matches(":focus-visible")) play();
    };
    const onVisibilityChange = () => {
      if (document.hidden) stop();
    };
    const onPreferenceChange = () => {
      if (media.matches) stop();
    };
    button.addEventListener("pointerenter", onPointerEnter);
    button.addEventListener("click", play);
    button.addEventListener("focus", onFocus);
    button.addEventListener("pointercancel", stop);
    button.addEventListener("blur", stop);
    document.addEventListener("visibilitychange", onVisibilityChange);
    media.addEventListener("change", onPreferenceChange);
    return () => {
      disposed = true;
      stop();
      button.removeEventListener("pointerenter", onPointerEnter);
      button.removeEventListener("click", play);
      button.removeEventListener("focus", onFocus);
      button.removeEventListener("pointercancel", stop);
      button.removeEventListener("blur", stop);
      document.removeEventListener("visibilitychange", onVisibilityChange);
      media.removeEventListener("change", onPreferenceChange);
    };
  }, [collapsed]);

  return (
    <button
      ref={buttonRef}
      type="button"
      className={collapsed ? styles.mini : styles.brand}
      aria-label={t("sidenav.brand.replay")}
    >
      <span className={styles.name} aria-hidden="true">
        {(collapsed ? LETTERS.slice(0, 1) : LETTERS).map((letter) => (
          <span key={letter} className={styles.letter}>
            {letter}
          </span>
        ))}
      </span>
      {!collapsed && (
        <span className={styles.beta} aria-hidden="true">
          {t("common.beta")}
        </span>
      )}
    </button>
  );
}
