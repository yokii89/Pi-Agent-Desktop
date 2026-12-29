import { useEffect, useRef, useState } from "react";
import {
  OFFICE_PARSE_TIMEOUT_MS,
  type OfficePreviewIssue,
} from "../../../../../shared/officePreview";
import { useT } from "../../../../hooks/useT";
import { officePreviewIssue } from "../../../../office/officeArchive";
import type { OfficeSearchProvider } from "../../../../office/officeSearchTypes";
import type { OfficePageSource } from "../../../../office/renderOfficePages";
import { PREVIEW_SELECTION_EVENT } from "../../../../utils/previewDocument";
import { OfficeDocumentReader } from "./OfficeDocumentReader";
import styles from "./OfficePreview.module.css";

// Styles and file-provided URLs are confined to this document; scripts, network, forms and popups stay disabled.
const FRAME_DOCUMENT = `<!doctype html><html><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src 'none'; base-uri 'none'; form-action 'none'"><style>
html,body{margin:0;padding:0;overflow:hidden;background:var(--office-surface);color:var(--office-ink)}
#office-content{height:100vh;overflow:auto;overflow-anchor:none;scrollbar-gutter:stable;outline:none}
#office-content::-webkit-scrollbar{width:var(--office-scrollbar)}
#office-content::-webkit-scrollbar-thumb{background:var(--office-thumb);border-radius:var(--office-radius)}
.office-pages{position:relative}
.office-slot{position:absolute;inset-inline:0;overflow:clip;background:var(--office-paper)}
.office-slot [role=status]{color:var(--office-ink);user-select:none}
#office-content [data-office-page]{box-shadow:none;margin:0 auto}
[data-selectable-text]{user-select:text} .slide{isolation:isolate} a{color:inherit;cursor:text}
::selection{background:var(--office-selection)}
::highlight(pidesk-find){background:var(--office-find)}
::highlight(pidesk-find-active),::highlight(pidesk-office-find-active){background:var(--office-selection)}
::highlight(pidesk-office-find){background:var(--office-find)}
</style></head><body><div id="office-styles"></div><div id="office-content" tabindex="0" data-selectable-text></div></body></html>`;

interface Props {
  data: Uint8Array;
  format: "docx" | "pptx";
  onFailure: (issue: OfficePreviewIssue) => void;
  onSearchProvider: (provider: OfficeSearchProvider | null) => void;
  searchOpen: boolean;
  onCloseSearch: () => void;
}

/** Continuous sandboxed document. Host controls stay outside the frame and keep the normal theme. */
export function OfficeDocumentPreview({
  data,
  format,
  onFailure,
  onSearchProvider,
  searchOpen,
  onCloseSearch,
}: Props) {
  const t = useT();
  const frameRef = useRef<HTMLIFrameElement>(null);
  const [doc, setDoc] = useState<Document | null>(null);
  const [source, setSource] = useState<OfficePageSource | null>(null);

  useEffect(() => {
    if (!doc) return;
    const controller = new AbortController();
    let opened: OfficePageSource | null = null;
    setSource(null);
    const timeout = window.setTimeout(() => {
      controller.abort();
      onFailure("tooLarge");
    }, OFFICE_PARSE_TIMEOUT_MS);
    void import("../../../../office/renderOfficePages")
      .then(({ renderOfficePages }) => renderOfficePages(data, format, doc, controller.signal))
      .then((next) => {
        if (controller.signal.aborted) next.dispose();
        else {
          opened = next;
          setSource(next);
        }
      })
      .catch((error: unknown) => {
        if (!controller.signal.aborted) onFailure(officePreviewIssue(error));
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      controller.abort();
      opened?.dispose();
      window.clearTimeout(timeout);
    };
  }, [data, doc, format, onFailure]);

  useEffect(() => {
    const frame = frameRef.current;
    if (!doc || !frame || !source) return;
    const notify = (): void => {
      frame.dispatchEvent(new Event(PREVIEW_SELECTION_EVENT, { bubbles: true }));
    };
    const onContextMenu = (event: MouseEvent): void => {
      event.preventDefault();
      const box = frame.getBoundingClientRect();
      frame.dispatchEvent(
        new MouseEvent("contextmenu", {
          bubbles: true,
          cancelable: true,
          clientX: box.left + event.clientX,
          clientY: box.top + event.clientY,
        }),
      );
    };
    const onKeyDown = (event: KeyboardEvent): void => {
      if (event.key === "Escape" && searchOpen) {
        event.preventDefault();
        onCloseSearch();
        return;
      }
      if (
        (event.ctrlKey && !event.altKey && !event.metaKey && event.key.toLowerCase() === "f") ||
        event.key === "Escape"
      ) {
        event.preventDefault();
        window.dispatchEvent(
          new KeyboardEvent("keydown", {
            key: event.key,
            ctrlKey: event.ctrlKey,
            bubbles: true,
            cancelable: true,
          }),
        );
      }
    };
    const onClick = (event: MouseEvent): void => {
      // A document hyperlink must not replace the preview frame or launch another application.
      if ((event.target as Element | null)?.closest("a")) event.preventDefault();
    };
    const syncTheme = (): void => {
      const tokens = getComputedStyle(frame);
      for (const [local, token] of [
        ["surface", "--color-bg-surface"],
        ["scrollbar", "--scrollbar-size"],
        ["thumb", "--color-border-strong"],
        ["radius", "--radius-sm"],
        ["paper", "--color-document-paper"],
        ["ink", "--color-document-ink"],
        ["selection", "--color-selection"],
        ["find", "--color-accent-soft"],
      ]) {
        doc.documentElement.style.setProperty(`--office-${local}`, tokens.getPropertyValue(token));
      }
    };
    const theme = new MutationObserver(syncTheme);
    theme.observe(document.documentElement, {
      attributes: true,
      attributeFilter: ["data-theme", "style"],
    });
    syncTheme();
    const scroller = doc.getElementById("office-content");
    scroller?.addEventListener("scroll", notify);
    doc.addEventListener("selectionchange", notify);
    doc.addEventListener("contextmenu", onContextMenu);
    doc.addEventListener("keydown", onKeyDown);
    doc.addEventListener("click", onClick);
    return () => {
      theme.disconnect();
      scroller?.removeEventListener("scroll", notify);
      doc.removeEventListener("selectionchange", notify);
      doc.removeEventListener("contextmenu", onContextMenu);
      doc.removeEventListener("keydown", onKeyDown);
      doc.removeEventListener("click", onClick);
    };
  }, [doc, searchOpen, onCloseSearch, source]);

  const scroller = doc?.getElementById("office-content");
  return (
    <>
      {source && scroller && frameRef.current ? (
        <OfficeDocumentReader
          frame={frameRef.current}
          scroller={scroller}
          source={source}
          format={format}
          onFailure={onFailure}
          onSearchProvider={onSearchProvider}
          searchOpen={searchOpen}
        />
      ) : (
        <p className={styles.note} role="status">
          {t("panels.files.office.loading")}
        </p>
      )}
      <iframe
        ref={frameRef}
        title={t("panels.files.office.document")}
        className={styles.documentFrame}
        data-office-preview=""
        data-loading={!source || undefined}
        sandbox="allow-same-origin"
        srcDoc={FRAME_DOCUMENT}
        onLoad={() => setDoc(frameRef.current?.contentDocument ?? null)}
      />
    </>
  );
}
