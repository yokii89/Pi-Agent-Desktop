import { type ReactNode, useCallback, useMemo, useRef, useSyncExternalStore } from "react";
import { prepareBrowserImages } from "../utils/browserImages";
import { BrowserProvider, type BrowserReviewRequest } from "./browserStore";
import { composerDraftKey } from "./composerDrafts";
import { useComposerStore } from "./composerStore";
import { useExtensionViewStore } from "./extensionViewStore";
import { useProjectStore } from "./projectStore";
import { useSessionMeta } from "./sessionStore";
import { useComposerDraftHandle } from "./useComposerDraft";

/** 仅主窗接入会话草稿；检查器浮窗继续使用独立的 BrowserProvider。 */
export function SessionBrowserProvider({ children }: { children: ReactNode }) {
  const { activeSessionId, phase, send, switchingTo } = useSessionMeta();
  const { hasBlockingViewFor, modeTransitioning } = useExtensionViewStore();
  const { currentProject } = useProjectStore();
  const { drafts } = useComposerStore();
  const record = useComposerDraftHandle(
    composerDraftKey(activeSessionId, currentProject?.dir ?? null, phase),
  );
  const canSendRef = useRef(false);
  canSendRef.current =
    switchingTo === null && !modeTransitioning && !hasBlockingViewFor(activeSessionId);
  // 只订阅元素引用，正文逐字输入不广播给整个浏览器与应用子树。
  const getElements = useCallback(() => record.getSnapshot().chatElements, [record]);
  const elements = useSyncExternalStore(drafts.subscribe, getElements);
  const sendBrowserReview = useCallback(
    async ({ prompt, item, consoleErrors, isCurrent }: BrowserReviewRequest) => {
      if (!isCurrent() || !canSendRef.current) return false;
      const prepared = await prepareBrowserImages([item]);
      if (!prepared.ok || !isCurrent() || !canSendRef.current) return false;
      const result = await send(prompt, {
        items: prepared.items,
        consoleErrors,
        ...(prepared.images.length
          ? { images: prepared.images, displayImages: prepared.displayImages }
          : {}),
      });
      return result !== null;
    },
    [send],
  );
  const composerDraft = useMemo(
    () => ({
      record,
      elements,
      markStale: () => drafts.markChatElementsStale(),
      sendBrowserReview,
    }),
    [record, elements, drafts, sendBrowserReview],
  );
  return <BrowserProvider composerDraft={composerDraft}>{children}</BrowserProvider>;
}
