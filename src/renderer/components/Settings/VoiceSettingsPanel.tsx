import { useEffect, useId, useState } from "react";
import {
  DEFAULT_VOICE_SETTINGS,
  parseVoiceSettings,
  VOICE_LANGUAGES,
  VOICE_MODELS,
  VOICE_SHORTCUTS,
  type VoiceLanguage,
  type VoiceModelId,
  type VoiceSettings,
  type VoiceSnapshot,
} from "../../../shared/voice";
import { useT } from "../../hooks/useT";
import { settingsService } from "../../services/settingsService";
import { voiceErrorText, voiceService } from "../../services/voiceService";
import { useUiStore } from "../../stores/uiStore";
import { VoiceInputButton } from "../SessionArea/VoiceInputButton";
import { Button } from "../ui/Button";
import { Select } from "../ui/Select";
import { Toggle } from "../ui/Toggle";
import { SettingRow, SettingsSection } from "./SettingRow";
import common from "./Settings.module.css";
import styles from "./VoiceSettingsPanel.module.css";

export function VoiceSettingsPanel() {
  const t = useT();
  const id = useId();
  const { showToast } = useUiStore();
  const [draft, setDraft] = useState<VoiceSettings>({ ...DEFAULT_VOICE_SETTINGS });
  const [saved, setSaved] = useState<VoiceSettings | null>(null);
  const [snapshot, setSnapshot] = useState<VoiceSnapshot | null>(null);
  const [busy, setBusy] = useState(false);
  const [transcript, setTranscript] = useState("");
  useEffect(() => {
    let active = true;
    let revision = 0;
    const unsubscribe = voiceService.onSnapshot((next) => {
      revision++;
      if (active) setSnapshot(next);
    });
    void settingsService.get().then((settings) => {
      if (!active) return;
      if (settings) {
        setDraft(settings.voice);
        setSaved(settings.voice);
      } else showToast(voiceErrorText(t, "VOICE_SETTINGS"));
    });
    void voiceService
      .snapshot()
      .then((next) => {
        if (active && revision === 0) setSnapshot(next);
      })
      .catch((error) => {
        if (active) showToast(voiceErrorText(t, error));
      });
    return () => {
      active = false;
      unsubscribe();
    };
  }, [showToast, t]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(saved);
  const selected = VOICE_MODELS.find((m) => m.id === draft.localModel);
  const languages =
    draft.provider === "local" ? (selected?.languages ?? VOICE_LANGUAGES) : VOICE_LANGUAGES;
  const downloading =
    snapshot?.models.some((m) => m.state === "downloading" || m.state === "verifying") === true;
  const patch = (update: Partial<VoiceSettings>) =>
    setDraft((previous) => {
      const next = { ...previous, ...update };
      const supported =
        VOICE_MODELS.find((m) => m.id === next.localModel)?.languages ?? VOICE_LANGUAGES;
      if (next.provider === "local" && !supported.includes(next.language))
        next.language = supported[0];
      return next;
    });
  const run = async (action: () => Promise<unknown>) => {
    if (busy) return;
    setBusy(true);
    try {
      await action();
    } catch (error) {
      showToast(voiceErrorText(t, error));
    } finally {
      setBusy(false);
    }
  };
  return (
    <div className={styles.panel} data-selectable-text>
      <h2 className={common.panelTitle}>{t("voice.title")}</h2>
      <p className={styles.note}>{t("voice.description")}</p>
      <SettingsSection
        title={t("voice.provider")}
        actions={
          <Button
            variant="primary"
            disabled={!saved || !dirty || busy || !parseVoiceSettings(draft)}
            onClick={() => {
              void run(async () => {
                const settings = await settingsService.set({ voice: draft });
                if (!settings) throw new Error("VOICE_SAVE");
                setDraft(settings.voice);
                setSaved(settings.voice);
                showToast(t("voice.saved"));
              });
            }}
          >
            {t("voice.save")}
          </Button>
        }
      >
        <div className={styles.configuration}>
          <Select
            ariaLabel={t("voice.provider")}
            className={styles.select}
            rootClassName={styles.selectRoot}
            value={draft.provider}
            disabled={!saved || busy}
            options={[
              { value: "local", label: t("voice.local") },
              { value: "whisper-local", label: t("voice.whisper-local") },
            ]}
            onChange={(provider) => patch({ provider: provider as VoiceSettings["provider"] })}
          />
          <p className={styles.note}>{t("voice.privacy")}</p>
          <div className={styles.fields}>
            {draft.provider === "local" ? (
              <div className={styles.field}>
                <label className={styles.fieldLabel} htmlFor={`${id}-model`}>
                  {t("voice.model")}
                </label>
                <Select
                  id={`${id}-model`}
                  ariaLabel={t("voice.model")}
                  className={styles.select}
                  rootClassName={styles.selectRoot}
                  value={draft.localModel}
                  disabled={!saved || busy}
                  options={VOICE_MODELS.map((m) => ({ value: m.id, label: m.title }))}
                  onChange={(model) => patch({ localModel: model as VoiceModelId })}
                />
              </div>
            ) : (
              <>
                <div className={`${styles.field} ${styles.fieldWide}`}>
                  <label className={styles.fieldLabel} htmlFor={`${id}-endpoint`}>
                    {t("voice.endpoint")}
                  </label>
                  <input
                    id={`${id}-endpoint`}
                    className={styles.input}
                    aria-describedby={`${id}-endpoint-description`}
                    value={draft.endpoint}
                    disabled={!saved || busy}
                    spellCheck={false}
                    onChange={(e) => patch({ endpoint: e.target.value })}
                  />
                  <p id={`${id}-endpoint-description`} className={styles.note}>
                    {t("voice.endpoint.description")}
                  </p>
                </div>
                <div className={styles.field}>
                  <label className={styles.fieldLabel} htmlFor={`${id}-server-model`}>
                    {t("voice.serverModel")}
                  </label>
                  <input
                    id={`${id}-server-model`}
                    className={styles.input}
                    aria-describedby={`${id}-server-model-description`}
                    value={draft.model}
                    disabled={!saved || busy}
                    spellCheck={false}
                    onChange={(e) => patch({ model: e.target.value })}
                  />
                  <p id={`${id}-server-model-description`} className={styles.note}>
                    {t("voice.serverModel.description")}
                  </p>
                </div>
              </>
            )}
            <div className={styles.field}>
              <label className={styles.fieldLabel} htmlFor={`${id}-language`}>
                {t("voice.language")}
              </label>
              <Select
                id={`${id}-language`}
                ariaLabel={t("voice.language")}
                className={styles.select}
                rootClassName={styles.selectRoot}
                value={draft.language}
                disabled={!saved || busy}
                options={languages.map((language) => ({
                  value: language,
                  label: t(`voice.language.${language}`),
                }))}
                onChange={(language) => patch({ language: language as VoiceLanguage })}
              />
            </div>
          </div>
        </div>
      </SettingsSection>
      <SettingsSection title={t("voice.models")}>
        <p className={styles.note}>{t("voice.models.description")}</p>
        <ul className={styles.models}>
          {VOICE_MODELS.map((model) => {
            const status = snapshot?.models.find((m) => m.id === model.id);
            const pending = status?.state === "downloading" || status?.state === "verifying";
            return (
              <li key={model.id} className={styles.model}>
                <div className={styles.modelInfo}>
                  <div className={styles.summary}>
                    <strong className={styles.modelTitle}>{model.title}</strong>
                    <span className={styles.modelMeta}>
                      {Math.ceil(model.bytes / 1024 / 1024)} MB ·{" "}
                      <span className={styles.modelState} data-state={status?.state ?? "missing"}>
                        {t(`voice.state.${status?.state ?? "missing"}`)}
                      </span>
                    </span>
                  </div>
                  <p className={styles.note}>{t(`voice.languages.${model.languageNote}`)}</p>
                  {model.id === "whisper:small-cuda" && (
                    <p className={styles.note}>{t("voice.cuda.description")}</p>
                  )}
                </div>
                <div className={styles.modelActions}>
                  {pending ? (
                    <Button
                      aria-label={`${t("voice.cancelDownload")} ${model.title}`}
                      disabled={busy}
                      onClick={() => {
                        void run(() => voiceService.cancelDownload());
                      }}
                    >
                      {t("voice.cancelDownload")}
                    </Button>
                  ) : status?.state === "ready" ? (
                    <Button
                      aria-label={`${t("voice.remove")} ${model.title}`}
                      disabled={busy || downloading}
                      onClick={() => {
                        void run(async () => setSnapshot(await voiceService.remove(model.id)));
                      }}
                    >
                      {t("voice.remove")}
                    </Button>
                  ) : (
                    <Button
                      aria-label={`${t("voice.download")} ${model.title}`}
                      disabled={busy || downloading || !snapshot}
                      onClick={() => {
                        void run(async () => setSnapshot(await voiceService.install(model.id)));
                      }}
                    >
                      {t("voice.download")}
                    </Button>
                  )}
                </div>
                {status?.error && (
                  <p role="alert" className={styles.error}>
                    {voiceErrorText(t, status.error)}
                  </p>
                )}
                {pending && (
                  <progress
                    className={styles.progress}
                    aria-label={model.title}
                    value={status.downloaded}
                    max={status.total}
                  />
                )}
              </li>
            );
          })}
        </ul>
      </SettingsSection>
      <SettingsSection>
        <div className={styles.testHeader}>
          <h2 className={common.sectionTitle}>{t("voice.test")}</h2>
          <VoiceInputButton
            labelled
            disabled={!saved || dirty || busy || downloading}
            onTranscript={(text) =>
              setTranscript((previous) => (previous ? `${previous}\n${text}` : text))
            }
          />
        </div>
        <p className={styles.testNote}>{t("voice.test.description")}</p>
        {transcript && (
          <textarea
            className={styles.transcript}
            aria-label={t("voice.transcript")}
            readOnly
            value={transcript}
            rows={4}
          />
        )}
      </SettingsSection>
      <details>
        <summary className={common.sectionTitle}>{t("voice.advanced")}</summary>
        <div className={styles.configuration}>
          <SettingRow
            label={t("voice.desktop.enable")}
            description={t("voice.desktop.consent")}
            control={
              <Toggle
                aria-label={t("voice.desktop.enable")}
                checked={draft.holdToTalk}
                disabled={!saved || busy}
                onChange={(holdToTalk) => patch({ holdToTalk })}
              />
            }
          />
          <Select
            ariaLabel={t("voice.desktop.shortcut")}
            value={draft.shortcut}
            disabled={!saved || busy || !draft.holdToTalk}
            options={VOICE_SHORTCUTS.map((shortcut) => ({
              value: shortcut,
              label: shortcut.replaceAll("Control", "Ctrl"),
            }))}
            onChange={(shortcut) => patch({ shortcut: shortcut as VoiceSettings["shortcut"] })}
          />
        </div>
      </details>
    </div>
  );
}
