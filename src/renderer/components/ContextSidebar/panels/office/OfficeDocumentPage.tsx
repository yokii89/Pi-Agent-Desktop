import { useEffect, useLayoutEffect, useRef, useState } from "react";
import {
  OFFICE_PARSE_TIMEOUT_MS,
  type OfficePreviewIssue,
} from "../../../../../shared/officePreview";
import { useT } from "../../../../hooks/useT";
import { officePreviewIssue } from "../../../../office/officeArchive";
import type { OfficePageSource } from "../../../../office/renderOfficePages";
import type { PreviewBlock } from "../../../../utils/previewScroll";

interface Props {
  source: OfficePageSource;
  index: number;
  block?: PreviewBlock;
  zoom: number;
  current: boolean;
  onMeasure: (index: number, width: number, height: number) => void;
  onCurrent: (page: HTMLElement | null) => void;
  onMatchPage?: (page: HTMLElement | null) => void;
  onFailure: (issue: OfficePreviewIssue) => void;
}

/** 只在沙箱内挂载页源生成的原节点；位置和缩放变化不重新请求或搬动已选中的正文。 */
export function OfficeDocumentPage({
  source,
  index,
  block,
  zoom,
  current,
  onMeasure,
  onCurrent,
  onMatchPage,
  onFailure,
}: Props) {
  const t = useT();
  const host = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<HTMLElement | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    const timeout = window.setTimeout(() => {
      controller.abort();
      onFailure("tooLarge");
    }, OFFICE_PARSE_TIMEOUT_MS);
    void source
      .getPage(index, controller.signal)
      .then((element) => {
        if (!controller.signal.aborted) setPage(element);
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) onFailure(officePreviewIssue(error));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [index, source, onFailure]);

  useLayoutEffect(() => {
    if (!page || !host.current) return;
    host.current.append(page);
    const measure = () => {
      // offset 尺寸不含外层 zoom；迟到的图片可能撑高 Word 阅读页。
      if (page.offsetWidth && page.offsetHeight)
        onMeasure(index, page.offsetWidth, page.offsetHeight);
    };
    const observer = new ResizeObserver(measure);
    observer.observe(page);
    measure();
    return () => {
      observer.disconnect();
      page.remove();
    };
  }, [index, page, onMeasure]);

  useLayoutEffect(() => {
    if (!current || !page) return;
    page.setAttribute("aria-current", "page");
    onCurrent(page);
    return () => {
      page.removeAttribute("aria-current");
      onCurrent(null);
    };
  }, [current, page, onCurrent]);

  useLayoutEffect(() => {
    if (!page || !onMatchPage) return;
    onMatchPage(page);
    return () => onMatchPage(null);
  }, [page, onMatchPage]);

  return (
    <div className="office-slot" style={{ top: block?.top ?? 0, height: block?.height }}>
      {current && !page && <span role="status">{t("panels.files.office.loading")}</span>}
      <div ref={host} style={{ zoom }} />
    </div>
  );
}
