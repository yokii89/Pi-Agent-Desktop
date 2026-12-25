import { useEffect } from "react";
import { isNestedBrowserNode } from "../../../../../shared/browserLimits";
import { useT } from "../../../../hooks/useT";
import { useBrowserStore } from "../../../../stores/browserStore";
import { useInspectorStore } from "../../../../stores/inspectorStore";
import { useStyleEditStore } from "../../../../stores/styleEditStore";
import { useUiStore } from "../../../../stores/uiStore";
import styles from "./BrowserInspector.module.css";
import { AdjustPanel } from "./styleEdit/AdjustPanel";
import { DesignPanel } from "./styleEdit/designPanel/DesignPanel";
import { StyleReviewPanel } from "./styleEdit/StyleReviewPanel";
import { TargetBar } from "./styleEdit/TargetBar";

/** One style workspace: visual controls and editable CSS share the same draft. */
export function StylesTab({
  compact,
  floatHost = false,
}: {
  compact: boolean;
  floatHost?: boolean;
}) {
  const t = useT();
  const inspector = useInspectorStore();
  const edit = useStyleEditStore();
  const browser = useBrowserStore();
  const { showToast } = useUiStore();

  const setFocusNode = edit.setFocusNode;
  useEffect(() => {
    setFocusNode(inspector.nodeId);
  }, [setFocusNode, inspector.nodeId]);

  const pickedElement = browser.lastPicked?.kind === "element" ? browser.lastPicked : null;
  const currentSelector = edit.currentNodeId === inspector.nodeId ? edit.currentSelector : "";
  const targetSelector =
    currentSelector || (!inspector.isAncestorTarget ? (pickedElement?.selector ?? "") : "") || "";
  const target = inspector.label || pickedElement?.label || targetSelector;

  if (isNestedBrowserNode(inspector.nodeId)) {
    return (
      <div data-selectable-text>
        <code className={styles.targetLabel} title={targetSelector || target}>
          {target}
        </code>
        <p className={styles.modeHint}>{t("browser.styles.nestedReadOnly")}</p>
        <DesignPanel disabled />
      </div>
    );
  }

  const copyForAi = (): void => {
    let host = t("browser.styles.localPage");
    try {
      host = new URL(browser.url || "http://localhost").host || host;
    } catch {
      host = browser.url || host;
    }
    const css = edit.exportCss(host);
    if (css) browser.copyText(css, t("browser.styles.copyCssLabel"));
    else showToast(t("browser.review.exportFailed"));
  };

  return (
    <div>
      <TargetBar
        target={target}
        targetTitle={targetSelector || target}
        hasDrafts={edit.hasDrafts}
        hasApplied={edit.appliedByNode.size > 0}
        canCopy={edit.exportDeclarationCount > 0}
        applying={edit.applying || edit.reviewing}
        previewEnabled={edit.previewEnabled}
        onPreviewChange={edit.setPreviewEnabled}
        onApply={() => void edit.applyDrafts()}
        onCopyForAi={copyForAi}
        onDiscard={edit.discardDrafts}
        onClearAll={edit.clearAll}
      />
      {!floatHost && <StyleReviewPanel />}
      <DesignPanel
        disabled={
          edit.reviewing ||
          Boolean(inspector.stale) ||
          inspector.nodeId === null ||
          edit.currentNodeId !== inspector.nodeId
        }
      />
      {(inspector.nodeId !== null || edit.currentDeclarations.length > 0) && (
        <AdjustPanel compact={compact} />
      )}
    </div>
  );
}
