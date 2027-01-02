import { Info } from "@phosphor-icons/react";
import { useCallback, useEffect, useId, useState } from "react";
import type { NativeFeature, NativeFeatures } from "../../../shared/nativeFeatures";
import { useT } from "../../hooks/useT";
import { computerService } from "../../services/computerService";
import { settingsService } from "../../services/settingsService";
import { Button } from "../ui/Button";
import { Toggle } from "../ui/Toggle";
import { ComputerTechniqueSetting } from "./ComputerTechniqueSetting";
import styles from "./NativeFeaturesPanel.module.css";
import { nativeFeatureGroups } from "./nativeFeatureOptions";
import settingsStyles from "./Settings.module.css";
import { TelegramControls } from "./TelegramControls";

/** 设置中的内置会话能力，开关以主进程保存成功后返回的配置为准。 */
export function NativeFeaturesPanel() {
  const t = useT();
  const id = useId();
  const [features, setFeatures] = useState<NativeFeatures | null>();
  const [pending, setPending] = useState(false);
  const [failed, setFailed] = useState<NativeFeature>();

  const load = useCallback(async () => {
    setFeatures(undefined);
    const settings = await settingsService.get();
    setFeatures(settings?.nativeFeatures ?? null);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);
  useEffect(
    () =>
      computerService.onConsentChanged((value) => {
        setFeatures((current) => (current ? { ...current, computer: value.enabled } : current));
      }),
    [],
  );

  async function change(key: NativeFeature, enabled: boolean) {
    if (!features || pending) return;
    setPending(true);
    setFailed(undefined);
    if (key === "computer" && enabled) {
      try {
        const value = await computerService.requestConsent();
        setFeatures((current) => (current ? { ...current, computer: value.enabled } : current));
      } catch {
        setFailed(key);
      } finally {
        setPending(false);
      }
      return;
    }
    const result = await settingsService.set({ nativeFeatures: { ...features, [key]: enabled } });
    if (result) setFeatures(result.nativeFeatures);
    else setFailed(key);
    setPending(false);
  }

  if (features === undefined) return <p role="status">{t("common.loading")}</p>;
  if (!features) {
    return (
      <div className={styles.line}>
        <span className={styles.error} role="alert">
          {t("native.loadFailed")}
        </span>
        <Button onClick={() => void load()}>{t("common.retry")}</Button>
      </div>
    );
  }

  return (
    <div className={settingsStyles.panelPad} data-selectable-text>
      <p className={`${styles.line} ${settingsStyles.panelHint}`}>
        <Info size={16} weight="regular" aria-hidden />
        {t("native.hint")}
      </p>
      {nativeFeatureGroups.map(({ group, items }) => (
        <section key={group}>
          <h3 className={styles.heading}>{t(`native.group.${group}`)}</h3>
          <ul className={styles.grid}>
            {items.map(({ key, feature, icon: Icon, commands }) => {
              const label = t(`native.${key}`);
              const descriptionId = `${id}-${key}`;
              // 停用子代理只暂停工作流，重新开启时恢复用户原来的选择。
              const blocked = feature === "workflows" && !features.agents;
              const enabled = feature === null || (features[feature] && !blocked);
              return (
                <li key={key} className={styles.card}>
                  <div className={styles.line}>
                    <span className={enabled ? styles.activeIcon : styles.icon}>
                      <Icon size={20} weight="regular" aria-hidden />
                    </span>
                    <h4 className={styles.name}>{label}</h4>
                    {feature === null ? (
                      <span>{t("native.alwaysEnabled")}</span>
                    ) : (
                      <Toggle
                        checked={enabled}
                        disabled={pending || blocked}
                        onChange={(value) => void change(feature, value)}
                        aria-label={label}
                        aria-describedby={descriptionId}
                      />
                    )}
                  </div>
                  <p id={descriptionId}>
                    {t(`native.${key}.description`)}
                    {blocked && (
                      <span className={styles.requirement}>
                        {t("native.workflows.requiresAgents")}
                      </span>
                    )}
                  </p>
                  {commands && <code className={styles.commands}>{commands}</code>}
                  {enabled && key === "telegram" && <TelegramControls />}
                  {enabled && key === "computer" && <ComputerTechniqueSetting />}
                  {key === "computer" && (
                    <Button
                      disabled={pending}
                      onClick={() => {
                        void computerService.resetConsent().catch(() => setFailed("computer"));
                      }}
                    >
                      {t("computer.consent.reset")}
                    </Button>
                  )}
                  {failed === feature && (
                    <p className={styles.error} role="alert">
                      {t("native.failed")}
                    </p>
                  )}
                </li>
              );
            })}
          </ul>
        </section>
      ))}
    </div>
  );
}
