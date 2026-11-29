import { useMemo } from "react";
import { projectBashJobs } from "../components/SessionMonitor/bashJobs";
import { useExtensionViewStore } from "../stores/extensionViewStore";

/** Active-session Bash job summary from live extension View projections only. */
export function useBashJobs(activeSessionId: string | null) {
  const { visiblePanels } = useExtensionViewStore();
  return useMemo(
    () => projectBashJobs(visiblePanels, activeSessionId),
    [visiblePanels, activeSessionId],
  );
}
