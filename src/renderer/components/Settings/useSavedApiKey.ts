import { useCallback, useEffect, useRef, useState } from "react";
import type { PiAuthProviderStatus } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { authService } from "../../services/authService";
import { useUiStore } from "../../stores/uiStore";

interface VisibleKey {
  credential: PiAuthProviderStatus;
  value: string | null;
}

/** 明文只留在当前查看处；切换条目、隐藏或窗口失焦后，迟到的响应也不能重新显示。 */
export function useSavedApiKey() {
  const t = useT();
  const { showToast } = useUiStore();
  const [visible, setVisible] = useState<VisibleKey | null>(null);
  const sequence = useRef(0);
  const hide = useCallback(() => {
    sequence.current += 1;
    setVisible(null);
  }, []);

  useEffect(() => {
    window.addEventListener("blur", hide);
    return () => {
      sequence.current += 1;
      window.removeEventListener("blur", hide);
    };
  }, [hide]);

  const toggle = async (credential: PiAuthProviderStatus): Promise<void> => {
    if (visible?.credential === credential) {
      hide();
      return;
    }
    const request = ++sequence.current;
    setVisible({ credential, value: null });
    try {
      const value = await authService.revealApiKey(credential.id);
      if (sequence.current === request) setVisible({ credential, value });
    } catch {
      if (sequence.current !== request) return;
      hide();
      showToast(t("settings.models.credential.apiKeyUnavailable"));
    }
  };

  return { visible, toggle, hide };
}
