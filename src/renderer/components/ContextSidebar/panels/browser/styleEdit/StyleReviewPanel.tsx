import {
  BookmarkSimple,
  Camera,
  Clock,
  Code,
  PaperPlaneRight,
  SealCheck,
} from "@phosphor-icons/react";
import { useState } from "react";
import { useT } from "../../../../../hooks/useT";
import {
  browserService,
  styleReviewItemFromElement,
  verificationItemFromElement,
} from "../../../../../services/browserService";
import { useBrowserStore } from "../../../../../stores/browserStore";
import { useStyleEditStore } from "../../../../../stores/styleEditStore";
import { useUiStore } from "../../../../../stores/uiStore";
import { selectStyleReviewSource } from "../../../../../utils/styleReviewContext";
import { Button } from "../../../../ui/Button";
import { IconButton } from "../../../../ui/IconButton";
import styles from "./StyleReviewPanel.module.css";

/** Keeps the exported tryout as the target while verification reloads the live document. */
export function StyleReviewPanel() {
  const t = useT();
  const browser = useBrowserStore();
  const edit = useStyleEditStore();
  const { showToast } = useUiStore();
  const [includeScreenshot, setIncludeScreenshot] = useState(false);
  const [busy, setBusy] = useState(false);
  const remembered =
    browser.styleReview?.pageId === browser.activePageId &&
    browser.styleReview.item.url === browser.url
      ? browser.styleReview.item
      : null;
  const hasAdjustments = edit.exportDeclarationCount > 0;
  const source = { picked: browser.lastPicked, remembered, hasAdjustments };
  const currentTarget = selectStyleReviewSource({ ...source, action: "implement" });
  const verificationTarget = selectStyleReviewSource({ ...source, action: "verify" });
  const working = busy || edit.reviewing;
  const cssBlocked = !currentTarget || edit.applying || working;
  const verifyBlocked = !verificationTarget || edit.applying || working;
  const unavailableHint = t(
    browser.lastPicked?.kind === "element" && !browser.lastPicked.stale
      ? "browser.review.adjustFirst"
      : "browser.review.pickFirst",
  );
  const savedTarget = !hasAdjustments ? remembered : null;

  const runReview = async (action: "draft" | "implement" | "verify"): Promise<void> => {
    const element = selectStyleReviewSource({ ...source, action });
    if (!element) return;
    const release = edit.beginReview();
    if (!release) return;
    setBusy(true);
    try {
      const target = browser.beginStyleReview(action === "verify");
      if (!target) return;
      if (action !== "verify" && includeScreenshot && edit.hasDrafts && !edit.previewEnabled) {
        showToast(t("browser.review.applyForScreenshot"));
        return;
      }
      let host = t("browser.styles.localPage");
      try {
        host = new URL(browser.url).host || host;
      } catch {
        host = browser.url || host;
      }
      const css = hasAdjustments
        ? await edit.prepareReviewCss(host, action !== "verify" && edit.previewEnabled)
        : (element.liveCss ?? "");
      if (!target.isCurrent()) {
        showToast(t("browser.review.pageChanged"));
        return;
      }
      if (!css.trim()) {
        showToast(t("browser.review.exportFailed"));
        return;
      }
      if (action === "verify") {
        const snapshot = styleReviewItemFromElement(element, css, false);
        // Cleanup and refresh may fail. Keep the complete target available for retry.
        target.remember(snapshot);
        if (!(await edit.clearAllAndWait())) {
          showToast(t("browser.review.clearFailed"));
          return;
        }
        if (!target.isCurrent()) {
          showToast(t("browser.review.pageChanged"));
          return;
        }
        const shot = await browser.reloadAndCapture(target.pageId);
        if (!target.isCurrent()) {
          showToast(t("browser.review.pageChanged"));
          return;
        }
        if (!shot) return;
        if (shot.url !== snapshot.url) {
          showToast(t("browser.review.pageChanged"));
          return;
        }
        const item = verificationItemFromElement(
          snapshot,
          shot,
          css,
          includeScreenshot,
          Date.now(),
        );
        const accepted = await target.send(t("browser.review.verifyPrompt"), item);
        showToast(t(accepted ? "browser.review.verifySent" : "browser.review.sendFailed"));
        return;
      }
      const shot = includeScreenshot ? await browser.captureReviewScreenshot() : null;
      const metadata = shot
        ? { url: shot.url, at: Date.now(), viewport: { width: shot.width, height: shot.height } }
        : includeScreenshot
          ? null
          : await browserService.pageMetadata();
      if (!target.isCurrent()) {
        showToast(t("browser.review.pageChanged"));
        return;
      }
      if (!metadata) {
        if (!includeScreenshot) showToast(t("browser.review.metadataFailed"));
        return;
      }
      if (metadata.url !== element.url) {
        showToast(t("browser.review.pageChanged"));
        return;
      }
      const item = {
        ...styleReviewItemFromElement(element, css, false),
        url: metadata.url,
        at: metadata.at,
        viewport: metadata.viewport,
        elementSnapshotAt: element.elementSnapshotAt ?? element.at,
        ...(shot
          ? {
              screenshot: { base64: shot.base64, path: shot.path },
              screenshotKind: "preview" as const,
            }
          : {}),
      };
      target.remember(item);
      if (action === "draft") {
        showToast(
          t(target.addToDraft(item) ? "browser.review.draftAdded" : "browser.review.sendFailed"),
        );
        return;
      }
      const accepted = await target.send(t("browser.review.implementPrompt"), item);
      showToast(t(accepted ? "browser.review.implementSent" : "browser.review.sendFailed"));
    } catch {
      showToast(t("browser.review.sendFailed"));
    } finally {
      release();
      setBusy(false);
    }
  };

  return (
    <section className={styles.panel} aria-label={t("browser.review.title")} aria-busy={working}>
      <div className={styles.actions}>
        <div className={styles.tools}>
          <IconButton
            title={`${t("browser.review.includeScreenshot")}\n${t("browser.review.screenshotHint")}`}
            aria-label={t("browser.review.includeScreenshot")}
            aria-pressed={includeScreenshot}
            active={includeScreenshot}
            disabled={working}
            onClick={() => setIncludeScreenshot((value) => !value)}
          >
            <Camera size={20} weight={includeScreenshot ? "fill" : "regular"} />
          </IconButton>
          <span className={styles.divider} aria-hidden="true" />
          <IconButton
            title={currentTarget ? t("browser.review.addDraft") : unavailableHint}
            aria-label={t("browser.review.addDraft")}
            disabled={cssBlocked}
            onClick={() => void runReview("draft")}
          >
            <Code size={20} weight="regular" />
          </IconButton>
          <IconButton
            title={verificationTarget ? t("browser.review.verifyHint") : unavailableHint}
            aria-label={t("browser.review.verify")}
            disabled={verifyBlocked}
            onClick={() => void runReview("verify")}
          >
            <SealCheck size={20} weight="regular" />
          </IconButton>
        </div>
        <Button
          variant="primary"
          className={styles.primary}
          title={currentTarget ? t("browser.review.implement") : unavailableHint}
          disabled={cssBlocked}
          onClick={() => void runReview("implement")}
        >
          {working ? (
            <Clock size={16} weight="regular" />
          ) : (
            <PaperPlaneRight size={16} weight="regular" />
          )}
          <span role="status">
            {t(working ? "browser.review.working" : "browser.review.implement")}
          </span>
        </Button>
      </div>
      {savedTarget && (
        <div
          className={styles.savedTarget}
          title={`${t("browser.review.savedTargetLabel", {
            target: savedTarget.label || savedTarget.selector,
          })}\n${t("browser.review.savedTarget")}`}
        >
          <BookmarkSimple size={16} weight="regular" />
          <code data-selectable-text>{savedTarget.label || savedTarget.selector}</code>
        </div>
      )}
    </section>
  );
}
