import { useCallback, useEffect, useId, useRef } from "react";
import { browserService } from "../services/browserService";
import { useBrowserStore } from "../stores/browserStore";
import { prepareOverlayFreeze, releaseOverlayFreeze } from "../utils/overlayFreeze";

/** 让 Popover / Menu 盖在原生网页上，退场动画结束或侧栏卸载时才交还视图。 */
export function useBrowserMenuOverlay(name: string, enabled = true) {
  const { setOverlayFreeze } = useBrowserStore();
  // 快速切走并重新挂载时，旧实例在途的截帧不能接管新菜单。
  const reason = `${name}:${useId()}`;
  const active = useRef(false);

  const release = useCallback(() => {
    if (!active.current) return;
    active.current = false;
    void releaseOverlayFreeze(reason, setOverlayFreeze);
  }, [reason, setOverlayFreeze]);
  useEffect(() => release, [release]);

  const beforeOpen = async (): Promise<void> => {
    if (!enabled || active.current) return;
    active.current = true;
    try {
      await prepareOverlayFreeze(reason, setOverlayFreeze);
    } catch {
      // 即使截帧失败也要让出原生层，否则菜单无法点击。
      if (active.current) await browserService.setOverlaySuppressed(true, reason);
    }
  };

  return {
    beforeOpen,
    onOpenChange(open: boolean) {
      if (!open) release();
    },
  };
}
