import {
  ArrowDown,
  ArrowsHorizontal,
  ArrowUp,
  Copy,
  MagnifyingGlassMinus,
  MagnifyingGlassPlus,
} from "@phosphor-icons/react";
import type { PDFDocumentLoadingTask, PDFDocumentProxy, PDFPageProxy } from "pdfjs-dist";
import { useEffect, useState } from "react";
import type { FsReadPdfResult } from "../../../../shared/ipc";
import { usePdfScroll } from "../../../hooks/usePdfScroll";
import { useT } from "../../../hooks/useT";
import { useUiStore } from "../../../stores/uiStore";
import { copyTextToClipboard } from "../../../utils/clipboard";
import type { PdfDimensions } from "../../../utils/pdfLayout";
import { loadPdfJs, type PdfJsModule } from "../../../utils/pdfLoader";
import { getPdfResourceOptions } from "../../../utils/pdfResources";
import { PDF_MAX_ZOOM, PDF_MIN_ZOOM, stepPdfZoom } from "../../../utils/pdfViewport";
import { previewPageStep } from "../../../utils/previewPageKeys";
import panelStyles from "./FilePanel.module.css";
import { PdfPage } from "./PdfPage";
import styles from "./PdfPreview.module.css";

interface PdfPreviewProps {
  result: FsReadPdfResult;
  onCloseSearch: () => void;
}

interface PdfSource {
  document: PDFDocumentProxy;
  pdfjs: PdfJsModule;
  firstPage: PdfDimensions;
}

/** 单页文本项（含字形定位的那一支；标记内容项会被过滤掉）。 */
type PdfTextItem = Extract<
  Awaited<ReturnType<PDFPageProxy["getTextContent"]>>["items"][number],
  { str: string }
>;

/**
 * 文本项 → 纯文本：PDF 会把一个词拆成多个 run（字体/字重切换处），
 * 所以不能无脑加空格；只有同一行里两段之间留出可见空隙（超过 0.15 个字高）才补一个空格。
 */
function pageText(items: readonly PdfTextItem[]): string {
  let out = "";
  let cursorX: number | null = null;
  for (const item of items) {
    if (item.str.length > 0) {
      const x = item.transform[4];
      const gap = cursorX === null ? 0 : x - cursorX;
      const needSpace =
        out.length > 0 && !out.endsWith(" ") && !out.endsWith("\n") && gap > item.height * 0.15;
      if (needSpace) out += " ";
      out += item.str;
      cursorX = x + item.width;
    }
    if (item.hasEOL) {
      out += "\n";
      cursorX = null;
    }
  }
  return out;
}

/** PDF 只读预览。重新加载文档时一并重置阅读位置、已测页尺寸和缩放。 */
export function PdfPreview({ result, onCloseSearch }: PdfPreviewProps) {
  const t = useT();
  const [source, setSource] = useState<PdfSource | null>(null);
  const [error, setError] = useState<
    "panels.files.pdfPassword" | "panels.files.pdfLoadFailed" | null
  >(null);
  useEffect(() => {
    if (error) onCloseSearch();
  }, [error, onCloseSearch]);

  useEffect(() => {
    let cancelled = false;
    let loadingTask: PDFDocumentLoadingTask | undefined;
    setError(null);
    setSource(null);
    void loadPdfJs()
      .then(async (pdfjs) => {
        if (cancelled) return;
        // PDF.js transfers typed-array buffers to its worker; keep IPC preview state reusable.
        loadingTask = pdfjs.getDocument({
          data: result.data.slice(),
          ...getPdfResourceOptions(),
        });
        const document = await loadingTask.promise;
        if (cancelled) return;
        const first = await document.getPage(1);
        if (!cancelled) setSource({ document, pdfjs, firstPage: first.getViewport({ scale: 1 }) });
      })
      .catch((reason: unknown) => {
        if (cancelled) return;
        setError(
          reason instanceof Error && /password/i.test(reason.message)
            ? "panels.files.pdfPassword"
            : "panels.files.pdfLoadFailed",
        );
      });
    return () => {
      cancelled = true;
      void loadingTask?.destroy();
    };
  }, [result]);

  if (!source) return <p className={panelStyles.noMatch}>{t(error ?? "panels.files.loading")}</p>;
  return <PdfReader {...source} />;
}

function PdfReader({ document, pdfjs, firstPage }: PdfSource) {
  const t = useT();
  const { showToast } = useUiStore();
  const { scroller, layout, range, zoom, setZoom, measurePage, goToPage, onScroll } = usePdfScroll(
    document.numPages,
    firstPage,
  );
  const page = range.current + 1;
  const size = layout?.pages[range.current].size;

  /** 「复制本页文本」：走 pdfjs 的文本内容，与屏幕上的文本层同源。 */
  const copyPage = (): void => {
    void document
      .getPage(page)
      .then((pdfPage) => pdfPage.getTextContent())
      .then((content) => {
        const text = pageText(content.items.filter((item) => "str" in item)).trim();
        return copyTextToClipboard(text).then((ok) =>
          showToast(ok ? t("toast.copied") : t("toast.copyFailed")),
        );
      })
      .catch(() => showToast(t("toast.copyFailed")));
  };

  return (
    <div className={styles.wrap}>
      <div className={styles.toolbar}>
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.button}
            disabled={page <= 1}
            onClick={() => goToPage(range.current - 1)}
            title={t("panels.files.pdfPreviousPage")}
            aria-label={t("panels.files.pdfPreviousPage")}
          >
            <ArrowUp size={16} weight="regular" />
          </button>
          <span>{t("panels.files.pdfPage", { page, total: document.numPages })}</span>
          <button
            type="button"
            className={styles.button}
            disabled={page >= document.numPages}
            onClick={() => goToPage(range.current + 1)}
            title={t("panels.files.pdfNextPage")}
            aria-label={t("panels.files.pdfNextPage")}
          >
            <ArrowDown size={16} weight="regular" />
          </button>
          <button
            type="button"
            className={styles.button}
            onClick={copyPage}
            title={t("panels.files.copyPageText")}
            aria-label={t("panels.files.copyPageText")}
          >
            <Copy size={16} weight="regular" />
          </button>
        </div>
        <div className={styles.controls}>
          <button
            type="button"
            className={styles.button}
            disabled={!size || size.zoom <= PDF_MIN_ZOOM}
            onClick={() => size && setZoom((value) => stepPdfZoom(value ?? size.zoom, -1))}
            title={t("panels.files.pdfZoomOut")}
            aria-label={t("panels.files.pdfZoomOut")}
          >
            <MagnifyingGlassMinus size={16} weight="regular" />
          </button>
          <button
            type="button"
            className={`${styles.button} ${styles.zoomValue}`}
            disabled={!size}
            onClick={() => setZoom(1)}
            title={t("panels.files.pdfActualSize")}
            aria-label={t("panels.files.pdfActualSize")}
          >
            {size ? `${Math.round(size.zoom * 100)}%` : "—"}
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={!size || size.zoom >= PDF_MAX_ZOOM}
            onClick={() => size && setZoom((value) => stepPdfZoom(value ?? size.zoom, 1))}
            title={t("panels.files.pdfZoomIn")}
            aria-label={t("panels.files.pdfZoomIn")}
          >
            <MagnifyingGlassPlus size={16} weight="regular" />
          </button>
          <button
            type="button"
            className={styles.button}
            disabled={!size}
            onClick={() => setZoom(null)}
            title={t("panels.files.pdfFitWidth")}
            aria-label={t("panels.files.pdfFitWidth")}
            aria-pressed={zoom === null}
          >
            <ArrowsHorizontal size={16} weight="regular" />
          </button>
        </div>
      </div>
      <section
        className={styles.canvasWrap}
        ref={scroller}
        onScroll={onScroll}
        onKeyDown={(event) => {
          // 上下方向键和 Page Up/Down 由滚动容器原生处理；横向无溢出时保留左右快捷跳页。
          if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
          if (event.currentTarget.scrollWidth > event.currentTarget.clientWidth) return;
          const step = previewPageStep(event.nativeEvent);
          if (step === null) return;
          event.preventDefault();
          goToPage(range.current + step);
        }}
        aria-label={t("panels.files.pdfPreview")}
        // biome-ignore lint/a11y/noNoninteractiveTabindex: The scrollable document needs keyboard access.
        tabIndex={0}
      >
        {layout && (
          <div className={styles.pages} style={{ width: layout.width, height: layout.height }}>
            {layout.pages.slice(range.first, range.last + 1).map((frame, offset) => {
              const index = range.first + offset;
              return (
                <PdfPage
                  key={index}
                  document={document}
                  pdfjs={pdfjs}
                  index={index}
                  frame={frame}
                  current={index === range.current}
                  measurePage={measurePage}
                />
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
}
