import { useId } from "react";
import { useT } from "../../hooks/useT";
import paletteStyles from "../CommandPalette/CommandPalette.module.css";
import styles from "./HistorySearchPalette.module.css";
import type { HistoryPaletteResults } from "./useHistoryPalette";

/** Project scope and archived-history filter for the palette's saved-body search. */
export function HistorySearchControls({ search }: { search: HistoryPaletteResults }) {
  const t = useT();
  const scopeId = useId();
  return (
    <div className={styles.controls}>
      <span
        id={scopeId}
        className={styles.scope}
        title={search.cwd ?? undefined}
        data-selectable-text
      >
        {search.owner?.name ?? search.cwd ?? t("history.noProject")}
      </span>
      <label className={styles.archiveOption}>
        <input
          type="checkbox"
          checked={search.includeArchived}
          disabled={!search.cwd || search.busy}
          aria-describedby={scopeId}
          onChange={(event) => search.setIncludeArchived(event.target.checked)}
        />
        {t("history.includeArchived")}
      </label>
    </div>
  );
}

/** Search feedback stays in the palette's scroll area alongside partial results and retry actions. */
export function HistorySearchStatus({ search }: { search: HistoryPaletteResults }) {
  const t = useT();
  let status: string | null = null;
  if (!search.cwd) status = t("history.noProject");
  else if (!search.query.trim()) status = t("history.hint");
  else if (search.loading) status = t("history.searching");
  else if (search.searched && !search.hits.length && search.failedOffset === null)
    status = t("history.noResults");

  const canRetry = !search.busy && !search.loading && !search.loadingMore;
  return (
    <div role="status" aria-live="polite" aria-atomic="true">
      {status && <p className={paletteStyles.placeholderHint}>{status}</p>}
      {search.updated && <p className={styles.feedback}>{t("history.resultsUpdated")}</p>}
      {search.skippedFiles > 0 && (
        <div className={[styles.feedback, styles.warning].join(" ")}>
          <span>{t("history.partial", { count: search.skippedFiles })}</span>
          {search.failedOffset === null && (
            <button
              type="button"
              className={styles.retry}
              disabled={!canRetry}
              onClick={search.retry}
            >
              {t("history.retry")}
            </button>
          )}
        </div>
      )}
      {search.failedOffset !== null && (
        <div className={[styles.feedback, styles.error].join(" ")}>
          <span>{t("history.searchFailed")}</span>
          <button
            type="button"
            className={styles.retry}
            disabled={!canRetry}
            onClick={search.retry}
          >
            {t("history.retry")}
          </button>
        </div>
      )}
    </div>
  );
}
