import { useEffect, useState, useSyncExternalStore } from "react";
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_MODELS,
  type VoiceModelId,
  type VoiceSnapshot,
} from "../../../shared/voice";
import { useT } from "../../hooks/useT";
import { settingsService } from "../../services/settingsService";
import { voiceErrorText, voiceService } from "../../services/voiceService";
import { voiceSetupService } from "../../services/voiceSetupService";
import { VoiceSettingsPanel } from "../Settings/VoiceSettingsPanel";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import styles from "./ContinuousVoiceInput.module.css";

/** One app-owned dialog survives the Runtime creation that replaces its triggering composer. */
export function VoiceSetupHost() {
  const open = useSyncExternalStore(voiceSetupService.subscribe, voiceSetupService.getSnapshot);
  return open ? <VoiceSetupDialog onClose={voiceSetupService.close} /> : null;
}

/** Explicit model preparation; completion never acquires a microphone or starts listening. */
export function VoiceSetupDialog({ onClose }: { onClose: () => void }) {
  const t = useT();
  const [snapshot, setSnapshot] = useState<VoiceSnapshot>();
  const [modelId, setModelId] = useState<VoiceModelId>(DEFAULT_VOICE_SETTINGS.localModel);
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [enabled, setEnabled] = useState(false);
  const [advanced, setAdvanced] = useState(false);
  const [error, setError] = useState<unknown>();
  useEffect(() => {
    let live = true;
    let revision = 0;
    const unlisten = voiceService.onSnapshot((next) => {
      revision++;
      if (live) setSnapshot(next);
    });
    void Promise.all([settingsService.get(), voiceService.snapshot()])
      .then(([settings, next]) => {
        if (!live) return;
        if (!settings) throw new Error("VOICE_SETTINGS");
        setModelId(settings.voice.localModel);
        setEnabled(settings.voice.provider === "local");
        if (!revision) setSnapshot(next);
        setLoaded(true);
      })
      .catch((error) => {
        if (live) setError(error);
      });
    return () => {
      live = false;
      unlisten();
    };
  }, []);
  const model = VOICE_MODELS.find((model) => model.id === modelId) ?? VOICE_MODELS[0];
  const status = snapshot?.models.find((item) => item.id === model.id);
  const downloading = status?.state === "downloading" || status?.state === "verifying";
  const otherDownload = snapshot?.models.some(
    (item) => item.id !== model.id && ["downloading", "verifying"].includes(item.state),
  );
  const ready = enabled && status?.state === "ready";
  const prepare = async () => {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    try {
      const settings = await settingsService.get();
      if (!settings) throw new Error("VOICE_SETTINGS");
      const saved = await settingsService.set({
        voice: {
          ...settings.voice,
          provider: "local",
          localModel: model.id,
          language: model.languages.includes(settings.voice.language)
            ? settings.voice.language
            : model.languages[0],
        },
      });
      if (!saved) throw new Error("VOICE_SAVE");
      setSnapshot(await voiceService.install(model.id));
      setEnabled(true);
    } catch (error) {
      setError(error);
    } finally {
      setBusy(false);
    }
  };
  return (
    <Modal open onClose={onClose} ariaLabel={t("voice.setup.title")} panelClassName={styles.setup}>
      <div className={styles.setupContent} data-selectable-text>
        <div className={styles.heading}>
          <h2>{t("voice.setup.title")}</h2>
          <Button onClick={onClose}>{t("common.close")}</Button>
        </div>
        {advanced ? (
          <VoiceSettingsPanel />
        ) : (
          <>
            <p>{t("voice.setup.description")}</p>
            <strong>
              {model.title} · {Math.ceil(model.bytes / 1024 / 1024)} MB
            </strong>
            <p className={styles.note}>{t(`voice.languages.${model.languageNote}`)}</p>
            <p className={styles.note}>{t("voice.privacy")}</p>
            {downloading && (
              <progress
                className={styles.progress}
                aria-label={model.title}
                value={status.downloaded}
                max={status.total}
              />
            )}
            {(error || status?.error) && (
              <p role="alert" className={styles.warning}>
                {voiceErrorText(t, error || status?.error)}
              </p>
            )}
            {ready && <p role="status">{t("voice.setup.ready")}</p>}
            <div className={styles.actions}>
              {downloading ? (
                <Button onClick={() => void voiceService.cancelDownload().catch(setError)}>
                  {t("voice.cancelDownload")}
                </Button>
              ) : ready ? (
                <Button variant="primary" onClick={onClose}>
                  {t("voice.setup.done")}
                </Button>
              ) : (
                <Button
                  variant="primary"
                  disabled={!loaded || busy || !!otherDownload}
                  onClick={() => void prepare()}
                >
                  {t("voice.setup.prepare")}
                </Button>
              )}
              <Button onClick={() => setAdvanced(true)}>{t("voice.setup.advanced")}</Button>
            </div>
          </>
        )}
      </div>
    </Modal>
  );
}
