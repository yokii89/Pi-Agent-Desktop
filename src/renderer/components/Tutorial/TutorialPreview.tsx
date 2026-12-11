import {
  ArrowUUpLeft,
  ChatCircle,
  LinkSimple,
  MagnifyingGlass,
  Quotes,
} from "@phosphor-icons/react";
import { useT } from "../../hooks/useT";
import styles from "./FeatureTutorial.module.css";

export type TutorialStep = "open" | "search" | "locate" | "quote";

/** Illustrates each operation with translated sample content, including for users with no history. */
export function TutorialPreview({ step, shortcut }: { step: TutorialStep; shortcut: string }) {
  const t = useT();
  const sampleBody = (
    <>
      {t("tutorial.sample.before")}
      <mark>{t("tutorial.sample.keyword")}</mark>
      {t("tutorial.sample.after")}
    </>
  );

  return (
    <figure className={styles.preview}>
      <figcaption className={styles.previewCaption}>{t("tutorial.sample.label")}</figcaption>
      {step === "open" || step === "search" ? (
        <>
          <div className={styles.previewSearch}>
            <MagnifyingGlass size={20} weight="regular" />
            {step === "open" ? (
              <span className={styles.muted}>{t("palette.placeholder")}</span>
            ) : (
              <code>? {t("tutorial.sample.keyword")}</code>
            )}
          </div>
          <div className={styles.previewScopes}>
            {["all", "commands", "sessions", "files", "history"].map((scope) => (
              <span
                key={scope}
                className={
                  scope === (step === "open" ? "all" : "history") ? styles.previewScopeActive : ""
                }
              >
                {t(`palette.scope.${scope}`)}
              </span>
            ))}
          </div>
          {step === "open" ? (
            <div className={styles.previewHint}>
              <kbd className={styles.shortcut}>{shortcut}</kbd>
              <span>{t("tutorial.sample.scopeHint")}</span>
            </div>
          ) : (
            <>
              <div className={styles.previewFilter}>
                <span>{t("tutorial.sample.project")}</span>
                <span>{t("history.includeArchived")}</span>
              </div>
              <div className={styles.previewResult}>
                <ChatCircle size={16} weight="regular" />
                <div>
                  <strong>{t("tutorial.sample.session")}</strong>
                  <span className={styles.muted}>{t("history.assistant")}</span>
                  <p>{sampleBody}</p>
                </div>
                <Quotes size={16} weight="regular" aria-label={t("history.quote")} />
              </div>
            </>
          )}
        </>
      ) : step === "locate" ? (
        <>
          <div className={styles.previewFilter}>
            <strong>{t("history.windowTitle")}</strong>
            <span className={styles.previewAction}>
              <ArrowUUpLeft size={16} weight="regular" />
              {t("history.returnLatest")}
            </span>
          </div>
          <div className={styles.previewDocument}>
            <span className={styles.muted}>{t("tutorial.sample.context")}</span>
            <div className={styles.previewTarget}>
              <span className={styles.previewMessageMeta}>
                {t("history.assistant")}
                <span className={styles.previewAction}>
                  <Quotes size={16} weight="regular" />
                  {t("history.quote")}
                </span>
              </span>
              <p>{sampleBody}</p>
            </div>
            <span className={styles.muted}>{t("history.later")}</span>
          </div>
        </>
      ) : (
        <div className={styles.previewDocument}>
          <strong>{t("history.quoteTitle")}</strong>
          <blockquote className={styles.previewQuote}>{sampleBody}</blockquote>
          <div className={styles.previewFilter}>
            <span>{t("history.destination")}</span>
            <strong>{t("history.currentDraft")}</strong>
          </div>
          <span className={styles.muted}>{t("history.draftHint")}</span>
          <span className={styles.previewAction}>
            <LinkSimple size={16} weight="regular" />
            {t("history.sourceLink")}
          </span>
        </div>
      )}
    </figure>
  );
}
