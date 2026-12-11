import { Quotes, X } from "@phosphor-icons/react";
import { useEffect, useMemo, useRef, useState } from "react";
import type {
  HistoryBodyMessage,
  HistoryMessageLocation,
  SessionMessageTarget,
} from "../../../shared/historySearch";
import type { SessionSummary } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { sessionService } from "../../services/sessionService";
import { composerDraftKey } from "../../stores/composerDrafts";
import { useComposerStore } from "../../stores/composerStore";
import { useHistoryNavigation } from "../../stores/historyNavigation";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { historyQuoteText } from "../../utils/historyQuote";
import { findOwningProject } from "../../utils/sessionGroups";
import { sessionTitle } from "../../utils/sessionTitle";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import styles from "./HistoryQuoteDialog.module.css";

/** Keeps the destination choice alive only for one explicit quote operation. */
export function HistoryQuoteDialogHost() {
  const { quoteRequest } = useHistoryNavigation();
  return quoteRequest ? (
    <HistoryQuoteDialog key={JSON.stringify(quoteRequest)} target={quoteRequest} />
  ) : null;
}

function HistoryQuoteDialog({ target }: { target: SessionMessageTarget }) {
  const t = useT();
  const { drafts } = useComposerStore();
  const { closeQuote, closeLocation } = useHistoryNavigation();
  const { projects, currentProject, selectProject } = useProjectStore();
  const {
    activeSessionId,
    activeSessionFile,
    sessionWorkingDir,
    phase,
    allSessions,
    archivedFiles,
    getSessionIdForFile,
    getSessionFileById,
    openSessionFile,
    newSession,
  } = useSessionMeta();
  const { showToast } = useUiStore();
  const [origin] = useState(() => ({
    file: activeSessionFile,
    sessionId: activeSessionId,
    phase,
    cwd: sessionWorkingDir,
    project: currentProject,
    handle: drafts.bind(composerDraftKey(activeSessionId, currentProject?.dir ?? null, phase)),
  }));
  const [requestedTarget, setRequestedTarget] = useState(target);
  const [location, setLocation] = useState<HistoryMessageLocation | null>(null);
  const [message, setMessage] = useState<HistoryBodyMessage | null>(null);
  const [failed, setFailed] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [selectedText, setSelectedText] = useState("");
  const [destination, setDestination] = useState("current");
  const [submitting, setSubmitting] = useState(false);
  const submittingRef = useRef(false);
  const alive = useRef(true);
  const textRef = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    alive.current = true;
    return () => {
      alive.current = false;
    };
  }, []);

  // biome-ignore lint/correctness/useExhaustiveDependencies: attempt is an explicit retry signal
  useEffect(() => {
    let cancelled = false;
    setFailed(false);
    setMessage(null);
    setSelectedText("");
    void sessionService
      .locateHistoryMessage(requestedTarget)
      .then((found) => {
        if (cancelled) return;
        const body = found?.messages.find(
          (item) =>
            item.target.sessionId === target.sessionId && item.target.entryId === target.entryId,
        );
        if (!found || !body) {
          setFailed(true);
          return;
        }
        setLocation(found);
        setMessage(body);
      })
      .catch(() => {
        if (!cancelled) setFailed(true);
      });
    return () => {
      cancelled = true;
      sessionService.cancelHistoryLocate();
    };
  }, [requestedTarget, attempt]);

  const sessions = useMemo(
    () =>
      allSessions.filter(
        (session) => session.file !== origin.file && archivedFiles[session.file] === undefined,
      ),
    [allSessions, archivedFiles, origin.file],
  );
  const options = [
    { value: "current", label: t("history.currentDraft") },
    { value: "new", label: t("history.newTask") },
    ...sessions.map((session) => ({
      value: session.file,
      label: sessionTitle(session, t("palette.session.untitled")),
      hint: findOwningProject(session.cwd, projects)?.name,
    })),
  ];

  const openDestination = async (
    session: Pick<SessionSummary, "file" | "cwd">,
  ): Promise<string> => {
    selectProject(findOwningProject(session.cwd, projects)?.id ?? null);
    await openSessionFile(session.file, session.cwd ?? undefined);
    const id = getSessionIdForFile(session.file);
    if (!id || sessionService.getCurrentSessionId() !== id) throw new Error("Destination changed");
    return id;
  };

  const insert = async (): Promise<void> => {
    if (!message || !location || submittingRef.current) return;
    submittingRef.current = true;
    setSubmitting(true);
    try {
      const text = historyQuoteText(
        t("history.sourceLabel", {
          title: sessionTitle(location.session, t("palette.session.untitled")),
        }),
        { ...message.target, textOffset: message.textOffset },
        selectedText || message.text,
      );
      let handle = origin.handle;
      if (destination === "current") {
        const currentFile = origin.sessionId ? getSessionFileById(origin.sessionId) : null;
        if (currentFile ?? origin.file) {
          await openDestination({ file: currentFile ?? (origin.file as string), cwd: origin.cwd });
        } else if (origin.sessionId && origin.phase !== "empty") {
          if (sessionService.getCurrentSessionId() !== origin.sessionId) {
            throw new Error("Destination no longer active");
          }
        } else {
          selectProject(origin.project?.id ?? null);
          newSession();
        }
      } else if (destination === "new") {
        const project = findOwningProject(location.session.cwd, projects) ?? origin.project;
        selectProject(project?.id ?? null);
        newSession();
        handle = drafts.bind(composerDraftKey(null, project?.dir ?? null, "empty"));
      } else {
        const session = sessions.find((item) => item.file === destination);
        if (!session) throw new Error("Destination missing");
        const id = await openDestination(session);
        handle = drafts.bind(composerDraftKey(id, session.cwd));
      }
      if (!alive.current) return;
      handle.enqueue({ kind: "quote", text });
      closeLocation();
      closeQuote();
      showToast(t("history.quoted"));
    } catch {
      if (alive.current) showToast(t("history.quoteFailed"));
    } finally {
      submittingRef.current = false;
      if (alive.current) setSubmitting(false);
    }
  };

  return (
    <Modal
      open
      onClose={() => {
        if (!submittingRef.current) closeQuote();
      }}
      ariaLabel={t("history.quoteTitle")}
      panelClassName={styles.dialog}
    >
      <header className={styles.header}>
        <h2>
          <Quotes size={20} weight="regular" />
          {t("history.quoteTitle")}
        </h2>
        <IconButton title={t("history.close")} onClick={closeQuote} disabled={submitting}>
          <X size={20} weight="regular" />
        </IconButton>
      </header>
      {failed ? (
        <div className={styles.status}>
          <p role="alert">{t("history.sourceMissing")}</p>
          <Button onClick={() => setAttempt((value) => value + 1)}>{t("history.retry")}</Button>
        </div>
      ) : !message ? (
        <p role="status">{t("history.loading")}</p>
      ) : (
        <>
          <p className={styles.source} data-selectable-text="">
            {location && sessionTitle(location.session, t("palette.session.untitled"))}
          </p>
          <label htmlFor="history-quote-text" className={styles.hint}>
            {t("history.quoteSelectionHint")}
          </label>
          <textarea
            ref={textRef}
            id="history-quote-text"
            className={styles.text}
            value={message.text}
            readOnly
            data-selectable-text=""
            aria-label={t("history.quoteText")}
            onSelect={(event) => {
              const input = event.currentTarget;
              setSelectedText(input.value.slice(input.selectionStart, input.selectionEnd));
            }}
          />
          {message.truncated && (
            <div className={styles.textPages}>
              <p className={styles.hint}>
                {t("history.textPage", {
                  start: message.textOffset + 1,
                  end: message.textOffset + message.text.length,
                  total: message.textLength,
                })}
              </p>
              {message.earlierText && (
                <Button
                  disabled={submitting}
                  onClick={() => message.earlierText && setRequestedTarget(message.earlierText)}
                >
                  {t("history.previousText")}
                </Button>
              )}
              {message.laterText && (
                <Button
                  disabled={submitting}
                  onClick={() => message.laterText && setRequestedTarget(message.laterText)}
                >
                  {t("history.nextText")}
                </Button>
              )}
            </div>
          )}
          <p className={styles.hint} role="status">
            {selectedText
              ? t("history.quoteSelected", { count: selectedText.length })
              : t("history.quoteAll")}
          </p>
          <label htmlFor="history-quote-destination">{t("history.destination")}</label>
          <Select
            id="history-quote-destination"
            value={destination}
            options={options}
            onChange={setDestination}
            disabled={submitting}
            matchTriggerWidth
          />
          <p className={styles.hint}>{t("history.draftHint")}</p>
          <footer className={styles.footer}>
            <Button variant="primary" disabled={submitting} onClick={() => void insert()}>
              {t(submitting ? "history.loading" : "history.insertQuote")}
            </Button>
          </footer>
        </>
      )}
    </Modal>
  );
}
