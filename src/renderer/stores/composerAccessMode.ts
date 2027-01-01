import { t } from "../../shared/i18n";
import { activateContribution, catalogService } from "../services/contributionService";
import type { ComposerAccessModeChoice, ComposerDraftHandle } from "./composerDrafts";
import { beginModeTransition } from "./modeTransitionBarrier";

/** 发送前将草稿意向应用到已启动的目标会话；确认失败时保留意向供重试。 */
export async function applyComposerAccessMode(
  draft: ComposerDraftHandle,
  choice: ComposerAccessModeChoice,
  sessionId: string,
  cwd: string | null,
  isCancelled: () => boolean,
): Promise<boolean> {
  const obsolete = () => isCancelled() || draft.getAccessMode() !== choice;
  if (obsolete()) return false;
  const release = beginModeTransition(sessionId);
  try {
    const full = choice.contributionKey === null;
    // 冷历史可能恢复任一已保存模式；完全访问须逐项确认，不能把缺少 live 上报当作已关闭。
    const keys =
      choice.contributionKey === null
        ? (await catalogService.list(cwd)).entries
            .filter((entry) => entry.placement === "access-mode")
            .map((entry) => entry.key)
        : [choice.contributionKey];
    for (const contributionKey of keys) {
      if (obsolete()) return false;
      const result = await activateContribution({
        contributionKey,
        actionId: full ? "mode:deactivate" : "mode:activate",
        sessionId,
        cwd: cwd ?? undefined,
      });
      if (obsolete()) return false;
      if (
        result.sessionId !== sessionId ||
        result.contributionKey !== contributionKey ||
        result.state !== (full ? "inactive" : "active")
      ) {
        throw new Error(t("session.access.notConfirmed"));
      }
    }
    if (obsolete()) return false;
    draft.setAccessMode(null);
    return true;
  } finally {
    release();
  }
}
