import { useEffect, useRef, useState } from "react";
import { OFFICE_PARSE_TIMEOUT_MS } from "../../../../../shared/officePreview";
import { useT } from "../../../../hooks/useT";
import type {
  OfficeSearchProvider,
  OfficeSearchScope,
  OfficeSearchUpdate,
} from "../../../../office/officeSearchTypes";
import { revealInNearestScroller } from "../../../../utils/revealInScroller";
import { PreviewFindBar } from "../PreviewFindBar";
import styles from "./OfficeSearchPanel.module.css";

const EMPTY: OfficeSearchUpdate = { hits: [], processed: 0, total: 0, limited: false };

/** File-scoped search UI; changing queries or closing always cancels the previous scan. */
export function OfficeSearchPanel({
  provider,
  focusTick,
  onClose,
}: {
  provider: OfficeSearchProvider | null;
  focusTick: number;
  onClose: () => void;
}) {
  const t = useT();
  const controller = useRef<AbortController | null>(null);
  const providerRef = useRef(provider);
  providerRef.current = provider;
  const [query, setQuery] = useState("");
  const [scope, setScope] = useState<OfficeSearchScope>("preview");
  const [result, setResult] = useState(EMPTY);
  const [state, setState] = useState<"idle" | "running" | "done" | "cancelled" | "error">("idle");
  const [selected, setSelected] = useState<string | null>(null);
  const selectedButton = useRef<HTMLButtonElement>(null);
  const [retry, setRetry] = useState(0);
  const search = provider?.search;
  const previewKey = scope === "preview" ? provider?.previewKey : undefined;

  // biome-ignore lint/correctness/useExhaustiveDependencies: previewKey and retry explicitly restart a file-scoped search.
  useEffect(() => {
    const abort = new AbortController();
    controller.current = abort;
    setResult(EMPTY);
    setSelected(null);
    providerRef.current?.clearTarget();
    const needle = query.trim();
    if (!search || !needle) {
      setState("idle");
      return () => abort.abort();
    }
    setState("running");
    let timeout = 0;
    const timer = window.setTimeout(() => {
      if (abort.signal.aborted) return;
      timeout = window.setTimeout(() => {
        abort.abort();
        setState("cancelled");
      }, OFFICE_PARSE_TIMEOUT_MS);
      void search(
        needle,
        scope,
        (value) => {
          if (!abort.signal.aborted) setResult(value);
        },
        abort.signal,
      )
        .then(() => {
          if (!abort.signal.aborted) setState("done");
        })
        .catch(() => {
          if (!abort.signal.aborted) setState("error");
        })
        .finally(() => window.clearTimeout(timeout));
    }, 250);
    return () => {
      abort.abort();
      window.clearTimeout(timer);
      window.clearTimeout(timeout);
    };
  }, [search, query, scope, previewKey, retry]);

  useEffect(() => {
    if (selected && selectedButton.current) revealInNearestScroller(selectedButton.current);
  }, [selected]);

  const cancel = (): void => {
    controller.current?.abort();
    setState("cancelled");
  };
  const select = (index: number): void => {
    const hit = result.hits[index];
    if (!hit) return;
    setSelected(hit.id);
    providerRef.current?.navigate(hit, query.trim());
  };
  const step = (delta: number): void => {
    if (!result.hits.length) return;
    const index = result.hits.findIndex((hit) => hit.id === selected);
    select(
      index < 0
        ? delta > 0
          ? 0
          : result.hits.length - 1
        : (index + delta + result.hits.length) % result.hits.length,
    );
  };
  const interrupted = state === "cancelled" || state === "error";
  let status: string | null = null;
  if (!provider) status = t("panels.files.office.loading");
  else if (state === "cancelled") status = t("panels.files.office.searchCancelled");
  else if (state === "error") status = t("panels.files.office.searchFailed");
  else if (state === "running" && result.total > 0)
    status = t("panels.files.office.searchProgress", {
      processed: result.processed,
      total: result.total,
    });
  else if (!query.trim() && provider.kind !== "spreadsheet")
    status = t("panels.files.office.searchDocumentScope");
  // 进度和中断信息已有专门的提示；只有完整搜索结束后才能断言无匹配。
  const showEmptyCount = (state === "done" && !result.limited) || (state === "running" && !status);
  return (
    <section
      className={styles.panel}
      aria-label={t("panels.files.office.searchTitle")}
      onKeyDown={(event) => {
        if (event.key === "Escape") {
          event.preventDefault();
          event.stopPropagation();
          onClose();
        }
      }}
    >
      <PreviewFindBar
        query={query}
        count={result.hits.length || (showEmptyCount ? 0 : null)}
        current={result.hits.findIndex((hit) => hit.id === selected) + 1}
        focusTick={focusTick}
        busy={state === "running"}
        onQuery={(value) => {
          setScope("preview");
          setQuery(value);
        }}
        onStep={step}
        onClose={onClose}
        onCancel={cancel}
      />
      {status && (
        <div className={styles.status} aria-live="polite">
          <span>{status}</span>
          {interrupted && (
            <button type="button" onClick={() => setRetry((value) => value + 1)}>
              {t("common.retry")}
            </button>
          )}
        </div>
      )}
      {provider?.kind === "spreadsheet" && (
        <div className={styles.scope}>
          <span>
            {t(
              scope === "file"
                ? "panels.files.office.searchWorkbookScope"
                : "panels.files.office.searchPreviewScope",
            )}
          </span>
          {scope === "preview" && (
            <button type="button" disabled={!query.trim()} onClick={() => setScope("file")}>
              {t("panels.files.office.searchWorkbook")}
            </button>
          )}
        </div>
      )}
      {result.limited && <p className={styles.status}>{t("panels.files.office.searchLimited")}</p>}
      {result.hits.length > 0 && (
        <ol className={styles.results}>
          {result.hits.map((hit, index) => (
            <li key={hit.id}>
              <button
                type="button"
                ref={selected === hit.id ? selectedButton : undefined}
                className={styles.result}
                aria-current={selected === hit.id || undefined}
                onClick={() => select(index)}
              >
                <span className={styles.location}>
                  {hit.location.kind === "cell"
                    ? `${hit.location.sheetName} · ${hit.location.address}`
                    : t(
                        provider?.kind === "pptx"
                          ? "panels.files.office.slideNumber"
                          : "panels.files.office.readingPageNumber",
                        { page: hit.location.page + 1 },
                      )}
                </span>
                {hit.location.kind === "page" && hit.location.headingPath.length > 0 && (
                  <span className={styles.heading}>{hit.location.headingPath.join(" › ")}</span>
                )}
                <span className={styles.snippet}>{hit.snippet}</span>
              </button>
            </li>
          ))}
        </ol>
      )}
    </section>
  );
}
