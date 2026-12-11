import { ArrowLeft, ArrowRight, BookOpen, X } from "@phosphor-icons/react";
import { useId, useRef, useState } from "react";
import { useT } from "../../hooks/useT";
import { useUiStore } from "../../stores/uiStore";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import { Segmented } from "../ui/Segmented";
import styles from "./FeatureTutorial.module.css";
import { TutorialPreview, type TutorialStep } from "./TutorialPreview";

const STEPS: readonly TutorialStep[] = ["open", "search", "locate", "quote"];

/** Reopening the guide starts a fresh walkthrough without persisting onboarding state. */
export function FeatureTutorial() {
  const { tutorialOpen } = useUiStore();
  return tutorialOpen ? <TutorialDialog /> : null;
}

function TutorialDialog() {
  const t = useT();
  const { closeTutorial, openCommandPalette, shortcuts } = useUiStore();
  const [step, setStep] = useState<TutorialStep>("open");
  const firstActionRef = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const headingId = useId();
  const index = STEPS.indexOf(step);
  const shortcut = shortcuts.openCommandPalette.replace(/\+/g, " + ");

  const startSearch = (): void => {
    closeTutorial();
    openCommandPalette("?");
  };

  return (
    <Modal
      open
      onClose={closeTutorial}
      ariaLabel={t("tutorial.title")}
      panelClassName={styles.dialog}
      initialFocusRef={firstActionRef}
    >
      <header className={styles.header}>
        <div>
          <p className={styles.eyebrow}>
            <BookOpen size={16} weight="regular" />
            {t("tutorial.eyebrow")}
          </p>
          <h2>{t("tutorial.title")}</h2>
          <p className={styles.intro}>{t("tutorial.intro")}</p>
        </div>
        <IconButton title={t("tutorial.close")} onClick={closeTutorial}>
          <X size={20} weight="regular" />
        </IconButton>
      </header>

      <div className={styles.navigation}>
        <Segmented
          semantics="tab"
          ariaLabel={t("tutorial.steps")}
          value={step}
          items={STEPS.map((value, stepIndex) => ({
            value,
            label: `${stepIndex + 1}. ${t(`tutorial.${value}.label`)}`,
            ariaControls: panelId,
          }))}
          onChange={setStep}
          stretch
          scrollable
          equal={false}
          size="sm"
        />
      </div>

      <section
        id={panelId}
        role="tabpanel"
        aria-labelledby={headingId}
        className={styles.body}
        data-selectable-text
      >
        <div className={styles.stepCopy} aria-live="polite" aria-atomic="true">
          <p className={styles.progress}>
            {t("tutorial.progress", { step: index + 1, total: STEPS.length })}
          </p>
          <h3 id={headingId}>{t(`tutorial.${step}.title`)}</h3>
          <p>{t(`tutorial.${step}.body`, { shortcut })}</p>
        </div>
        <TutorialPreview step={step} shortcut={shortcut} />
        <p className={styles.note}>{t(`tutorial.${step}.tip`)}</p>
      </section>

      <footer className={styles.footer}>
        <Button disabled={index === 0} onClick={() => setStep(STEPS[index - 1])}>
          <ArrowLeft size={16} weight="regular" />
          {t("tutorial.previous")}
        </Button>
        <Button
          ref={firstActionRef}
          variant="primary"
          onClick={index === STEPS.length - 1 ? startSearch : () => setStep(STEPS[index + 1])}
        >
          {t(index === STEPS.length - 1 ? "tutorial.tryNow" : "tutorial.next")}
          <ArrowRight size={16} weight="regular" />
        </Button>
      </footer>
    </Modal>
  );
}
