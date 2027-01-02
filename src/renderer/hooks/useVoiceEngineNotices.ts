import { useEffect, useRef } from "react";
import { voiceService } from "../services/voiceService";
import { useUiStore } from "../stores/uiStore";
import { useT } from "./useT";

/** All microphone entrances share one notice per fallback worker, including continuous segments. */
export function useVoiceEngineNotices(): void {
  const t = useT();
  const { showToast } = useUiStore();
  const seen = useRef("");
  useEffect(
    () =>
      voiceService.onSnapshot(({ notice }) => {
        if (notice?.code !== "cpuFallback" || notice.id === seen.current) return;
        seen.current = notice.id;
        showToast(t("voice.notice.cpuFallback"));
      }),
    [showToast, t],
  );
}
