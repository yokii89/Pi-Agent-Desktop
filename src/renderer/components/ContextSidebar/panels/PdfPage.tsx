import type { PDFDocumentProxy, PDFPageProxy, RenderTask, TextLayer } from "pdfjs-dist";
import { useEffect, useRef, useState } from "react";
import { useT } from "../../../hooks/useT";
import type { PdfDimensions, PdfPageFrame } from "../../../utils/pdfLayout";
import type { PdfJsModule } from "../../../utils/pdfLoader";
import panelStyles from "./FilePanel.module.css";
import styles from "./PdfPreview.module.css";

interface PdfPageProps {
  document: PDFDocumentProxy;
  pdfjs: PdfJsModule;
  index: number;
  frame: PdfPageFrame;
  current: boolean;
  measurePage: (index: number, dimensions: PdfDimensions) => void;
}

/** 每页独立管理位图和可选文本；离开预渲染范围后只保留尺寸，不保留绘制资源。 */
export function PdfPage({ document, pdfjs, index, frame, current, measurePage }: PdfPageProps) {
  const t = useT();
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const textLayerRef = useRef<HTMLDivElement>(null);
  const [page, setPage] = useState<PDFPageProxy | null>(null);
  const [failed, setFailed] = useState(false);
  const { width, height, canvasWidth, canvasHeight, scale } = frame.size;

  useEffect(() => {
    let cancelled = false;
    void document
      .getPage(index + 1)
      .then((loaded) => {
        if (cancelled) return;
        measurePage(index, loaded.getViewport({ scale: 1 }));
        setPage(loaded);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
    };
  }, [document, index, measurePage]);

  useEffect(() => {
    const canvas = canvasRef.current;
    const layer = textLayerRef.current;
    if (!page || !canvas || !layer) return;
    let cancelled = false;
    let renderTask: RenderTask | undefined;
    let textLayer: TextLayer | undefined;
    const render = async (): Promise<void> => {
      // 等布局校正提交并取消已移出窗口的页，再分配高倍缩放位图；不额外等待一帧。
      await Promise.resolve();
      if (cancelled) return;
      const viewport = page.getViewport({ scale });
      canvas.width = canvasWidth;
      canvas.height = canvasHeight;
      const context = canvas.getContext("2d");
      if (!context) throw new Error("No canvas context");
      renderTask = page.render({
        canvas,
        canvasContext: context,
        viewport,
        transform: [canvasWidth / width, 0, 0, canvasHeight / height, 0, 0],
      });

      // 位图可能因像素预算降采样，文本层仍使用原始 CSS 尺寸，旋转前不能向下取整。
      layer.style.setProperty("--total-scale-factor", String(scale));
      layer.style.setProperty("--scale-round-x", "1px");
      layer.style.setProperty("--scale-round-y", "1px");
      textLayer = new pdfjs.TextLayer({
        textContentSource: page.streamTextContent(),
        container: layer,
        viewport,
      });
      const unrotated = page.getViewport({ scale, rotation: 0 });
      layer.style.width = `${unrotated.width}px`;
      layer.style.height = `${unrotated.height}px`;
      void textLayer.render().catch(() => {
        // 文本层失败不影响看图。
      });
      await renderTask.promise;
    };
    void render().catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
      renderTask?.cancel();
      textLayer?.cancel();
      layer.replaceChildren();
    };
  }, [page, pdfjs, scale, width, height, canvasWidth, canvasHeight]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!page || !canvas) return;
    return () => {
      canvas.width = 0;
      canvas.height = 0;
      page.cleanup();
    };
  }, [page]);

  return (
    <section
      className={styles.page}
      style={{ top: frame.top, width, height }}
      data-pdf-page={index + 1}
      aria-current={current ? "page" : undefined}
      aria-label={t("panels.files.pdfPage", { page: index + 1, total: document.numPages })}
    >
      {failed ? (
        <p className={panelStyles.noMatch}>{t("panels.files.pdfPageFailed")}</p>
      ) : (
        <>
          <canvas ref={canvasRef} style={{ width, height }} />
          <div ref={textLayerRef} className={styles.textLayer} data-selectable-text="" />
        </>
      )}
    </section>
  );
}
