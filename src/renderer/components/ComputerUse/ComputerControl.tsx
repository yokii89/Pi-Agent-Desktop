import { Desktop, Pause, Play, Stop } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";
import { useT } from "../../hooks/useT";
import {
  computerErrorKey,
  computerService,
  computerTaskLive,
  computerTaskStatusKey,
} from "../../services/computerService";
import { computerTaskState } from "../../services/computerTaskState";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import styles from "./ComputerControl.module.css";
import { ComputerControlPanel } from "./ComputerControlPanel";

/** Stay subscribed across pages; only a live desktop task occupies the titlebar. */
export function ComputerControl() {
  const t = useT();
  const { activeSessionId, getSessionFileById, openSessionFile } = useSessionMeta();
  const { showToast, navigate, page } = useUiStore();
  const tasks = useSyncExternalStore(computerTaskState.subscribe, computerTaskState.getSnapshot);
  const snapshot = tasks.active;
  const [panelTask, setPanelTask] = useState<{
    id: string;
    sessionId: string | null;
    page: string;
  } | null>(null);
  const events = useRef(0);

  useEffect(() => {
    let mounted = true;
    const at = events.current;
    const unsubscribe = computerService.onChanged((value) => {
      events.current++;
      computerTaskState.receive(value);
    });
    void computerService
      .active()
      .then((value) => {
        if (mounted && value && events.current === at) computerTaskState.receive(value);
      })
      .catch(() => {});
    return () => {
      mounted = false;
      unsubscribe();
    };
  }, []);

  useEffect(() => {
    if (!activeSessionId) return;
    let mounted = true;
    const at = events.current;
    void computerService
      .snapshot(activeSessionId)
      .then((value) => {
        if (mounted && value && events.current === at) computerTaskState.receive(value);
      })
      .catch(() => {});
    return () => {
      mounted = false;
    };
  }, [activeSessionId]);

  useEffect(() => {
    setPanelTask((current) =>
      current?.id === snapshot?.id &&
      current?.sessionId === activeSessionId &&
      current?.page === page
        ? current
        : null,
    );
  }, [snapshot?.id, activeSessionId, page]);

  const revealTask = useCallback(
    async (sessionId: string) => {
      try {
        const file = getSessionFileById(sessionId) ?? `pending:${sessionId}`;
        await openSessionFile(file);
        navigate("session");
        setPanelTask(null);
      } catch {
        showToast(t("computer.task.returnFailed"));
      }
    },
    [getSessionFileById, openSessionFile, navigate, showToast, t],
  );
  useEffect(
    () =>
      computerService.onReveal((request) => {
        const task = computerTaskState.getSnapshot().active;
        if (!task || task.id !== request.taskId || task.sessionId !== request.sessionId) return;
        void revealTask(request.sessionId);
        if (request.error) showToast(t(computerErrorKey(new Error(request.error))));
      }),
    [revealTask, showToast, t],
  );

  if (!computerTaskLive(snapshot)) return null;
  const open =
    panelTask?.id === snapshot.id &&
    panelTask.sessionId === activeSessionId &&
    panelTask.page === page;
  const elsewhere = snapshot.sessionId !== activeSessionId || page !== "session";
  return (
    <div className={styles.control}>
      <button
        type="button"
        className={styles.trigger}
        data-sharing
        aria-label={t("computer.title")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={`${t(computerTaskStatusKey(snapshot))} · ${snapshot.title}`}
        onClick={() => setPanelTask({ id: snapshot.id, sessionId: activeSessionId, page })}
      >
        <Desktop size={20} weight="fill" />
        <span role="status" className={styles.status}>
          <span className={styles.scope}>{t(computerTaskStatusKey(snapshot))}</span>
          <span aria-hidden="true">·</span>
          <span className={styles.target}>{snapshot.title}</span>
        </span>
      </button>
      <button
        type="button"
        className={styles.trigger}
        title={t(snapshot.state === "paused" ? "computer.resume" : "computer.task.pause")}
        aria-label={t(snapshot.state === "paused" ? "computer.resume" : "computer.task.pause")}
        onClick={() =>
          void (
            snapshot.state === "paused"
              ? computerService.resume(snapshot.sessionId, snapshot.id)
              : computerService.pause(snapshot)
          ).catch((error) => showToast(t(computerErrorKey(error))))
        }
      >
        {snapshot.state === "paused" ? <Play size={20} /> : <Pause size={20} />}
      </button>
      <button
        type="button"
        className={styles.trigger}
        title={t("computer.stop")}
        aria-label={t("computer.stop")}
        onClick={() =>
          void computerService
            .stop(snapshot.sessionId, snapshot.id)
            .catch((error) => showToast(t(computerErrorKey(error))))
        }
      >
        <Stop size={20} />
      </button>
      <ComputerControlPanel
        key={snapshot.id}
        open={open}
        snapshot={snapshot}
        onClose={() => setPanelTask(null)}
        onReturn={elsewhere ? () => void revealTask(snapshot.sessionId) : undefined}
      />
    </div>
  );
}
