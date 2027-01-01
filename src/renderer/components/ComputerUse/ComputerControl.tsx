import { Desktop, Stop } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import type {
  ComputerChoice,
  ComputerPermission,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../../shared/computer/tasks";
import { useT } from "../../hooks/useT";
import { computerErrorKey, computerService } from "../../services/computerService";
import { useExtensionViewStore } from "../../stores/extensionViewStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { ComputerActionConfirmation } from "./ComputerActionConfirmation";
import styles from "./ComputerControl.module.css";
import { ComputerControlPanel } from "./ComputerControlPanel";

/** The session titlebar keeps sharing visible independently of composer remounts and panel closure. */
export function ComputerControl() {
  const t = useT();
  const { activeSessionId, ensureSession, phase, modelLabel } = useSessionMeta();
  const { showToast } = useUiStore();
  const { accessModeRows, accessModeSelection, modeTransitioning } = useExtensionViewStore();
  const accessReady = accessModeSelection !== "unresolved" && !modeTransitioning;
  const accessIdentity = JSON.stringify([
    accessModeSelection,
    modeTransitioning,
    accessModeRows.map((row) => [row.liveViewId, row.liveActive, row.liveConfirmed]),
  ]);
  const [panelSession, setPanelSession] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [choices, setChoices] = useState<ComputerChoice[]>([]);
  const [choice, setChoice] = useState("");
  const [technique, setTechnique] = useState<ComputerTechnique>("foreground");
  const [permission, setPermission] = useState<ComputerPermission | null>(null);
  const [foregroundAvailable, setForegroundAvailable] = useState(false);
  const [snapshot, setSnapshot] = useState<ComputerTaskSnapshot | null>(null);
  const [error, setError] = useState("");
  const revision = useRef(0);
  const opening = useRef(0);
  const activeRef = useRef(activeSessionId);
  activeRef.current = activeSessionId;
  const sharing =
    snapshot !== null &&
    (snapshot.state === "armed" || snapshot.state === "active") &&
    snapshot.sessionId === activeSessionId;
  const open = panelSession !== null && panelSession === activeSessionId;

  useEffect(() => {
    revision.current++;
    setPanelSession((current) => (current === activeSessionId ? current : null));
    setBusy(false);
    setChoices([]);
    setChoice("");
    setPermission(null);
    setSnapshot(null);
    let live = true;
    let updates = 0;
    if (activeSessionId)
      void computerService
        .snapshot(activeSessionId)
        .then((value) => {
          if (live && updates === 0) setSnapshot(value);
        })
        .catch(() => {});
    const unsubscribe = computerService.onChanged((value) => {
      if (value.sessionId === activeRef.current) {
        updates++;
        setSnapshot(value);
        if (value.state === "stopped" || value.state === "finished") {
          revision.current++;
          setBusy(false);
          setPermission(null);
          setChoices([]);
          setChoice("");
        }
      }
    });
    return () => {
      live = false;
      revision.current++;
      unsubscribe();
      if (activeSessionId) void computerService.stop(activeSessionId).catch(() => {});
    };
  }, [activeSessionId]);

  async function openPanel() {
    const current = ++opening.current;
    try {
      const sessionId = await ensureSession("manual");
      if (current !== opening.current || !sessionId) return;
      if (activeRef.current && activeRef.current !== sessionId) return;
      setPanelSession(sessionId);
    } catch {
      if (current === opening.current) showToast(t("computer.error"));
    }
  }

  const loadTargets = useCallback(
    async (sessionId: string) => {
      const current = ++revision.current;
      setBusy(true);
      setChoices([]);
      setChoice("");
      setPermission(null);
      setError("");
      try {
        const values = await computerService.choices(sessionId);
        if (current !== revision.current || activeRef.current !== sessionId) return;
        setChoices(values.choices);
        setChoice(values.choices.length === 1 ? values.choices[0].id : "");
        setPermission(values.permission);
        setForegroundAvailable(values.foregroundAvailable);
      } catch (error) {
        if (current === revision.current) setError(t(computerErrorKey(error)));
      } finally {
        if (current === revision.current) setBusy(false);
      }
    },
    [t],
  );

  useEffect(() => {
    // Invalidate the displayed scope when a live mode registration or transaction changes.
    void accessIdentity;
    revision.current++;
    setPermission(null);
    setBusy(false);
  }, [accessIdentity]);

  // A grant push may precede begin's IPC response. It must not invalidate that response.
  // Session creation can change activeSessionId; load after that render has committed.
  useEffect(() => {
    // A confirmed mode can change while accessReady remains true.
    void accessIdentity;
    if (panelSession && panelSession === activeSessionId && !sharing && accessReady)
      void loadTargets(panelSession);
  }, [panelSession, activeSessionId, sharing, loadTargets, accessIdentity, accessReady]);

  useEffect(
    () => () => {
      opening.current++;
    },
    [],
  );

  async function begin() {
    const sessionId = activeSessionId;
    if (
      !sessionId ||
      !open ||
      sharing ||
      !choice ||
      busy ||
      !permission ||
      !accessReady ||
      phase === "running" ||
      (technique === "foreground" && !foregroundAvailable)
    )
      return;
    const current = ++revision.current;
    setBusy(true);
    setError("");
    try {
      const value = await computerService.begin(sessionId, choice, technique, permission);
      if (current === revision.current && activeRef.current === sessionId) {
        setSnapshot(value);
        setPanelSession(null);
      }
    } catch (error) {
      if (current === revision.current) {
        setError(t(computerErrorKey(error)));
        setPermission(null);
      }
    } finally {
      if (current === revision.current) setBusy(false);
    }
  }
  async function stop() {
    const sessionId = activeSessionId;
    if (!sessionId) return;
    const taskId = snapshot?.id;
    revision.current++;
    const current = ++opening.current;
    try {
      await computerService.stop(sessionId);
      if (activeRef.current !== sessionId) return;
      setSnapshot((value) => (value?.id === taskId ? null : value));
      if (current !== opening.current) return;
      setPanelSession(null);
      setChoice("");
    } catch {
      if (current === opening.current && activeRef.current === sessionId)
        showToast(t("computer.error"));
    }
  }
  async function changeTechnique(value: ComputerTechnique) {
    if (value === (sharing ? snapshot.technique : technique) || busy) return;
    const sessionId = activeSessionId;
    const current = ++opening.current;
    revision.current++;
    if (sharing && sessionId) {
      setBusy(true);
      try {
        await computerService.stop(sessionId);
      } catch {
        if (current === opening.current && activeRef.current === sessionId)
          setError(t("computer.error"));
        return;
      } finally {
        if (current === opening.current && activeRef.current === sessionId) setBusy(false);
      }
      if (current !== opening.current || activeRef.current !== sessionId) return;
      setSnapshot(null);
    }
    setTechnique(value);
  }
  function close() {
    opening.current++;
    revision.current++;
    setPanelSession(null);
    setBusy(false);
    if (!sharing && activeSessionId) void computerService.stop(activeSessionId).catch(() => {});
  }

  const permissionKey = !accessReady
    ? "computer.permissionPending"
    : snapshot?.permission === "read"
      ? "computer.readPermission"
      : "computer.writePermission";
  const sharingTitle = sharing
    ? [
        `${t("computer.sharing")} ${snapshot.title}`,
        t(permissionKey),
        t(
          snapshot.technique === "background"
            ? "computer.backgroundMode"
            : "computer.foregroundMode",
        ),
        ...(snapshot.guide?.state === "waiting" ? [t("computer.guideWaiting")] : []),
      ].join("\n")
    : t("computer.title");

  return (
    <div className={styles.control}>
      <button
        type="button"
        className={styles.trigger}
        data-sharing={sharing || undefined}
        aria-label={t("computer.title")}
        aria-haspopup="dialog"
        aria-expanded={open}
        title={sharingTitle}
        onClick={() => void openPanel()}
      >
        <Desktop size={20} weight={sharing ? "fill" : "regular"} />
        {sharing && (
          <span role="status" className={styles.status}>
            <span className={styles.scope}>
              {t(
                !accessReady
                  ? "computer.compactPending"
                  : snapshot.permission === "read"
                    ? "computer.compactRead"
                    : "computer.compactWrite",
              )}
            </span>
            <span aria-hidden="true">·</span>
            <span className={styles.target}>{snapshot.title}</span>
          </span>
        )}
      </button>
      {sharing && (
        <button
          type="button"
          className={styles.trigger}
          onClick={() => void stop()}
          title={t("computer.stop")}
          aria-label={t("computer.stop")}
        >
          <Stop size={20} weight="regular" />
        </button>
      )}
      <ComputerControlPanel
        open={open}
        busy={busy}
        running={phase === "running"}
        snapshot={sharing ? snapshot : null}
        modelLabel={modelLabel}
        choices={choices}
        choice={choice}
        error={error}
        technique={technique}
        permission={accessReady ? permission : null}
        foregroundAvailable={foregroundAvailable}
        accessReady={accessReady}
        onTechniqueChange={(value) => void changeTechnique(value)}
        onClose={close}
        onChoiceChange={setChoice}
        onRefresh={() => activeSessionId && void loadTargets(activeSessionId)}
        onBegin={() => void begin()}
        onStop={() => void stop()}
      />
      <ComputerActionConfirmation snapshot={sharing && accessReady ? snapshot : null} />
    </div>
  );
}
