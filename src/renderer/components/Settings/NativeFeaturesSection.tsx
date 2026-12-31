import { useEffect, useState } from "react";
import {
  type NativeFeature,
  type NativeFeatures,
  nativeFeatureKeys,
} from "../../../shared/nativeFeatures";
import { useT } from "../../hooks/useT";
import { settingsService } from "../../services/settingsService";
import { Toggle } from "../ui/Toggle";
import { SettingRow, SettingsSection } from "./SettingRow";
import styles from "./Settings.module.css";

const hints: Record<NativeFeature, string> = {
  images: "/image-gen · generate_image",
  newapi: "/newapi · /login newapi",
  retry: "Qoder · NewAPI · /busy-retry",
  jobs: "/bash-jobs · bash_job_stop",
  questions: "ask_user_question",
  plan: "/plan · /plan model · /plan save",
  skills: "/skills · /skills doctor",
  agents: "/agents · @Explore · @Plan",
  workflows: "SubagentWorkflow",
  telegram: "/telegram-setup · /telegram-connect",
};
export function NativeFeaturesSection() {
  const t = useT();
  const [features, setFeatures] = useState<NativeFeatures>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    void settingsService.get().then((settings) => {
      if (live) setFeatures(settings?.nativeFeatures);
    });
    return () => {
      live = false;
    };
  }, []);
  async function change(key: NativeFeature, enabled: boolean) {
    if (!features || pending) return;
    setPending(true);
    const result = await settingsService.set({ nativeFeatures: { ...features, [key]: enabled } });
    if (result) setFeatures(result.nativeFeatures);
    setFailed(!result);
    setPending(false);
  }
  if (!features) return null;
  return (
    <SettingsSection title={t("native.title")}>
      <p data-selectable-text className={styles.panelHint}>
        {t("native.hint")}
      </p>
      {failed && <p role="alert">{t("native.failed")}</p>}
      {nativeFeatureKeys.map((key) => (
        <SettingRow
          key={key}
          label={t("native." + key)}
          description={
            key === "telegram"
              ? t("native.telegramHint")
              : key === "workflows"
                ? t("native.workflowHint")
                : hints[key]
          }
          control={
            <Toggle
              checked={features[key]}
              disabled={pending || (key === "workflows" && !features.agents)}
              onChange={(enabled) => void change(key, enabled)}
              aria-label={t("native." + key)}
            />
          }
        />
      ))}
    </SettingsSection>
  );
}
