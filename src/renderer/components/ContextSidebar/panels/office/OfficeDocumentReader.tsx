import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import type { OfficePreviewIssue } from "../../../../../shared/officePreview";
import { useOfficeScroll } from "../../../../hooks/useOfficeScroll";
import { useOfficeSearchHighlight } from "../../../../hooks/useOfficeSearchHighlight";
import { useT } from "../../../../hooks/useT";
import type {
  OfficeSearchProvider,
  OfficeSearchTarget,
} from "../../../../office/officeSearchTypes";
import type { OfficePageSource } from "../../../../office/renderOfficePages";
import { searchOfficeDocument } from "../../../../office/searchOfficeDocument";
import { useUiStore } from "../../../../stores/uiStore";
import { copyTextToClipboard } from "../../../../utils/clipboard";
import { layoutOfficeBlocks } from "../../../../utils/officeLayout";
import { PREVIEW_CONTENT_EVENT, PREVIEW_SELECTION_EVENT } from "../../../../utils/previewDocument";
import { previewPageStep } from "../../../../utils/previewPageKeys";
import { PreviewPageControls } from "../PreviewPageControls";
import { OfficeDocumentPage } from "./OfficeDocumentPage";

interface Props {
  frame: HTMLIFrameElement;
  scroller: HTMLElement;
  source: OfficePageSource;
  format: "docx" | "pptx";
  onFailure: (issue: OfficePreviewIssue) => void;
  onSearchProvider: (provider: OfficeSearchProvider | null) => void;
  searchOpen: boolean;
}

/** 页源只给出页数，未访问页借用首页尺寸，不能为排滚动条提前解码整份文档。 */
export function OfficeDocumentReader({
  frame,
  scroller,
  source,
  format,
  onFailure,
  onSearchProvider,
  searchOpen,
}: Props) {
  const t = useT();
  const { showToast } = useUiStore();
  const [width, setWidth] = useState(0);
  const [sizes, setSizes] = useState<{ width: number; height: number }[]>([]);
  const [current, setCurrent] = useState<HTMLElement | null>(null);
  const [matchPage, setMatchPage] = useState<HTMLElement | null>(null);
  const [target, setTarget] = useState<OfficeSearchTarget | null>(null);
  const targetTick = useRef(0);

  useLayoutEffect(() => {
    const resize = () => {
      if (scroller.clientWidth) setWidth(scroller.clientWidth);
    };
    const observer = new ResizeObserver(resize);
    observer.observe(scroller);
    resize();
    return () => observer.disconnect();
  }, [scroller]);

  const measure = useCallback((index: number, width: number, height: number) => {
    setSizes((old) => {
      if (old[index]?.width === width && old[index].height === height) return old;
      const next = old.slice();
      next[index] = { width, height };
      return next;
    });
  }, []);
  const layout = useMemo(() => {
    if (!width || !sizes[0]) return null;
    const pages = Array.from({ length: source.length }, (_, index) => sizes[index] ?? sizes[0]);
    const zoom = pages.map((page) => Math.min(1, width / page.width));
    const heights = pages.map((page, i) => Math.ceil(page.height * zoom[i]));
    const gap = Number.parseFloat(getComputedStyle(frame).getPropertyValue("--spacing-sm"));
    return { ...layoutOfficeBlocks(heights, gap), zoom };
  }, [frame, sizes, source.length, width]);
  const { range, goToBlock } = useOfficeScroll(scroller, layout);
  const page = range.current;
  const ready = !!layout;

  useEffect(() => {
    if (!ready) return;
    onSearchProvider({
      kind: format,
      clearTarget: () => setTarget(null),
      search: (query, _scope, update, signal) =>
        searchOfficeDocument(source, query, update, signal),
      navigate(hit, query) {
        if (hit.location.kind !== "page") return;
        goToBlock(hit.location.page);
        setTarget({ hit, query, tick: ++targetTick.current });
      },
    });
    return () => onSearchProvider(null);
  }, [ready, source, format, goToBlock, onSearchProvider]);

  useEffect(() => {
    const doc = scroller.ownerDocument;
    const keydown = (event: KeyboardEvent) => {
      if (event.ctrlKey && event.key.toLowerCase() === "a" && current) {
        event.preventDefault();
        doc.getSelection()?.selectAllChildren(current);
        return;
      }
      // 上下键、Page Up/Down 和滚轮都交给同一原生滚动盒。
      if (searchOpen || scroller.scrollWidth > scroller.clientWidth) return;
      const step = previewPageStep(event);
      if (step === null) return;
      event.preventDefault();
      goToBlock(page + step);
    };
    doc.addEventListener("keydown", keydown);
    return () => doc.removeEventListener("keydown", keydown);
  }, [scroller, current, page, searchOpen, goToBlock]);

  useEffect(() => {
    if (!current) return;
    frame.dispatchEvent(new Event(PREVIEW_CONTENT_EVENT, { bubbles: true }));
    frame.dispatchEvent(new Event(PREVIEW_SELECTION_EVENT, { bubbles: true }));
  }, [frame, current]);
  const location = target?.hit.location;
  // 同屏的另一张幻灯片成为当前页时，仍然可见的搜索结果不应丢失高亮。
  const highlighted =
    searchOpen &&
    target &&
    location?.kind === "page" &&
    matchPage?.dataset.officePage === String(location.page + 1);
  useOfficeSearchHighlight(
    matchPage,
    highlighted ? target.query : "",
    highlighted ? location.occurrence : 0,
    target?.tick,
  );

  const copyPage = () => {
    if (!current) return;
    void copyTextToClipboard(current.innerText).then((ok) =>
      showToast(t(ok ? "toast.copied" : "toast.copyFailed")),
    );
  };
  return (
    <>
      <PreviewPageControls
        page={page}
        total={source.length}
        label={t(
          format === "pptx" ? "panels.files.office.slideLabel" : "panels.files.office.readingPage",
        )}
        onChange={ready ? goToBlock : null}
        onCopy={current ? copyPage : null}
      />
      {createPortal(
        <div className="office-pages" style={{ height: layout?.height }}>
          {Array.from({ length: range.last - range.first + 1 }, (_, offset) => {
            const index = range.first + offset;
            return (
              <OfficeDocumentPage
                key={index}
                index={index}
                block={layout?.blocks[index]}
                zoom={layout?.zoom[index] ?? 1}
                source={source}
                current={index === page}
                onMeasure={measure}
                onCurrent={setCurrent}
                onMatchPage={
                  searchOpen && location?.kind === "page" && location.page === index
                    ? setMatchPage
                    : undefined
                }
                onFailure={onFailure}
              />
            );
          })}
        </div>,
        scroller,
      )}
    </>
  );
}
