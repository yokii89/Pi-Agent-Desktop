import { useCallback, useSyncExternalStore } from "react";
import { useReviewCommentTarget } from "../../hooks/useReviewComments";
import { reviewCommentEditors } from "../../stores/reviewCommentEditors";
import { DiffCommentEditor } from "./DiffCommentEditor";

/** 不依赖选中文件或审查面板的挂载，后台文件刷新不会打断尚未保存的输入。 */
export function ReviewCommentEditorHost() {
  const { scope } = useReviewCommentTarget();
  const getSnapshot = useCallback(() => reviewCommentEditors.get(scope), [scope]);
  const draft = useSyncExternalStore(reviewCommentEditors.subscribe, getSnapshot);
  if (!scope || !draft) return null;
  return (
    <DiffCommentEditor
      key={scope}
      scope={scope}
      draft={draft}
      onClose={() => reviewCommentEditors.close(scope)}
    />
  );
}
