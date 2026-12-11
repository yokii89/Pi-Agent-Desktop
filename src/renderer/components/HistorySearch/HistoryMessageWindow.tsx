import { ArrowUUpLeft, ChatCircle, Quotes } from "@phosphor-icons/react";
import { useEffect, useLayoutEffect, useRef } from "react";
import type { HistoryMessageLocation } from "../../../shared/historySearch";
import { useT } from "../../hooks/useT";
import { useHistoryNavigation } from "../../stores/historyNavigation";
import { useUiStore } from "../../stores/uiStore";
import { splitHistorySourceLinks } from "../../utils/historyQuote";
import { panelGeometry, writePanelGeometry } from "../../utils/panelGeometry";
import { collectMatchRanges } from "../../utils/previewFind";
import { sessionTitle } from "../../utils/sessionTitle";
import { formatShortRelativeTime } from "../../utils/time";
import { LinkToolbar } from "../SessionArea/LinkToolbar";
import { MarkdownContent } from "../SessionArea/MarkdownContent";
import { Button } from "../ui/Button";
import styles from "./HistoryMessageWindow.module.css";
import { HistorySourceLink } from "./HistorySourceLink";

/** Render original saved bodies individually, including messages outside the recent transcript. */
export function HistoryMessageWindow({ location }: { location: HistoryMessageLocation }) {
  const t = useT();
  const { locationRevision, locationQuery, openMessage, closeLocation, quoteMessage, loading } =
    useHistoryNavigation();
  const { commandPaletteOpen } = useUiStore();
  const scrollRef = useRef<HTMLDivElement>(null);
  const targetRef = useRef<HTMLElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: revision repeats explicit navigation to the same message
  useLayoutEffect(() => {
    writePanelGeometry(null, { monitor: panelGeometry().monitor });
    const scroll = scrollRef.current;
    const target = targetRef.current;
    if (!scroll || !target) return;
    scroll.scrollTop += target.getBoundingClientRect().top - scroll.getBoundingClientRect().top;
    if (!commandPaletteOpen) target.focus({ preventScroll: true });
  }, [locationRevision, commandPaletteOpen]);

  // biome-ignore lint/correctness/useExhaustiveDependencies: a new saved window replaces the highlighted DOM nodes
  useEffect(() => {
    const root = targetRef.current?.querySelector("[data-history-body]");
    if (!root || !locationQuery || !CSS.highlights) return;
    let positioned = false;
    const rescan = (): void => {
      const ranges = collectMatchRanges(root, locationQuery);
      CSS.highlights.set("pidesk-history-match", new Highlight(...ranges));
      const scroll = scrollRef.current;
      const rect = ranges[0]?.getBoundingClientRect();
      if (!positioned && !commandPaletteOpen && scroll && rect && rect.height > 0) {
        scroll.scrollTop += rect.top - scroll.getBoundingClientRect().top - scroll.clientHeight / 4;
        positioned = true;
      }
    };
    rescan();
    const observer = new MutationObserver(rescan);
    observer.observe(root, { childList: true, characterData: true, subtree: true });
    return () => {
      observer.disconnect();
      CSS.highlights.delete("pidesk-history-match");
    };
  }, [locationQuery, location, commandPaletteOpen]);

  return (
    <div className={styles.window}>
      <div className={styles.banner}>
        <ChatCircle size={16} weight="regular" />
        <div className={styles.bannerText}>
          <strong>{t("history.windowTitle")}</strong>
          <span>{t("history.windowHint")}</span>
        </div>
        <Button onClick={closeLocation}>
          <ArrowUUpLeft size={16} weight="regular" />
          {t("history.returnLatest")}
        </Button>
      </div>
      <div ref={scrollRef} className={styles.scroll} data-panel-geo="monitor-scroll">
        <div className={styles.inner} data-stream-surface="" data-selectable-text="">
          <div className={styles.source}>
            <span>{sessionTitle(location.session, t("palette.session.untitled"))}</span>
            {location.archived && <span>{t("history.archived")}</span>}
          </div>
          {location.earlier && (
            <Button
              disabled={loading}
              onClick={() => location.earlier && void openMessage(location.earlier)}
            >
              {t("history.earlier")}
            </Button>
          )}
          {location.messages.map((message) => {
            const selected =
              message.target.sessionId === location.target.sessionId &&
              message.target.entryId === location.target.entryId;
            return (
              <article
                key={`${message.target.sessionId}:${message.target.entryId}`}
                ref={selected ? targetRef : undefined}
                className={styles.message}
                data-history-target={selected ? "" : undefined}
                data-kind={message.role}
                tabIndex={selected ? -1 : undefined}
                aria-label={t(message.role === "user" ? "history.user" : "history.assistant")}
              >
                <div className={styles.meta}>
                  <span>{t(message.role === "user" ? "history.user" : "history.assistant")}</span>
                  {message.timestamp !== null && (
                    <time dateTime={new Date(message.timestamp).toISOString()}>
                      {formatShortRelativeTime(message.timestamp)}
                    </time>
                  )}
                  <button
                    type="button"
                    className={styles.quote}
                    onClick={() =>
                      quoteMessage({ ...message.target, textOffset: message.textOffset })
                    }
                  >
                    <Quotes size={16} weight="regular" />
                    {t("history.quote")}
                  </button>
                </div>
                <div data-history-body="">
                  {message.role === "assistant" && !message.truncated ? (
                    <MarkdownContent
                      text={message.text}
                      breaks
                      imageBaseDir={location.session.cwd}
                    />
                  ) : (
                    <div className={styles.bodyText}>
                      {splitHistorySourceLinks(message.text).map((part, index) =>
                        part.source ? (
                          // biome-ignore lint/suspicious/noArrayIndexKey: saved body fragments
                          <HistorySourceLink key={index} url={part.text} />
                        ) : (
                          // biome-ignore lint/suspicious/noArrayIndexKey: saved body fragments
                          <span key={index}>{part.text}</span>
                        ),
                      )}
                    </div>
                  )}
                </div>
                {message.truncated && (
                  <div className={styles.textPages}>
                    {message.role === "assistant" && (
                      <p className={styles.hint}>{t("history.rawExcerpt")}</p>
                    )}
                    <p className={styles.hint}>
                      {t("history.textPage", {
                        start: message.textOffset + 1,
                        end: message.textOffset + message.text.length,
                        total: message.textLength,
                      })}
                    </p>
                    {message.earlierText && (
                      <Button
                        disabled={loading}
                        onClick={() =>
                          message.earlierText &&
                          void openMessage(message.earlierText, locationQuery)
                        }
                      >
                        {t("history.previousText")}
                      </Button>
                    )}
                    {message.laterText && (
                      <Button
                        disabled={loading}
                        onClick={() =>
                          message.laterText && void openMessage(message.laterText, locationQuery)
                        }
                      >
                        {t("history.nextText")}
                      </Button>
                    )}
                  </div>
                )}
              </article>
            );
          })}
          {location.later && (
            <Button
              disabled={loading}
              onClick={() => location.later && void openMessage(location.later)}
            >
              {t("history.later")}
            </Button>
          )}
        </div>
      </div>
      <LinkToolbar containerRef={scrollRef} />
    </div>
  );
}
