import { useEffect, useState } from "react";
import {
  PI_NOTICE_KEYS,
  type PiCacheChange,
  type PiCacheSettings,
  type PiCacheWarming,
} from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { piService } from "../../services/piService";
import { useUiStore } from "../../stores/uiStore";
import { Segmented } from "../ui/Segmented";
import { Toggle } from "../ui/Toggle";
import { SettingRow, SettingsSection } from "./SettingRow";

const MODES: PiCacheWarming[] = ["off", "streaming", "idle"];

/** 这些提示由 pi 交互终端显示，独立于桌面通知和全局保温开关。 */
export function PiCacheSection() {
  const t = useT();
  const { showToast } = useUiStore();
  const [settings, setSettings] = useState<PiCacheSettings | null>(null);
  const [failed, setFailed] = useState(false);
  const [saving, setSaving] = useState(false);
  useEffect(() => {
    let active = true;
    void piService.cache.get().then(
      (value) => {
        if (active) setSettings(value);
      },
      () => {
        if (active) setFailed(true);
      },
    );
    return () => {
      active = false;
    };
  }, []);

  const save = async (change: PiCacheChange) => {
    if (saving) return;
    setSaving(true);
    try {
      setSettings(await piService.cache.set(change));
    } catch {
      showToast(t("settings.piCache.failed"));
    } finally {
      setSaving(false);
    }
  };
  if (!settings && !failed) return null;
  return (
    <SettingsSection title={t("settings.piCache.title")}>
      <SettingRow
        label={t("settings.piCache.mode")}
        description={t(failed ? "settings.piCache.failed" : "settings.piCache.description")}
        control={
          settings && (
            <Segmented
              ariaLabel={t("settings.piCache.mode")}
              value={settings.cacheWarming}
              items={MODES.map((value) => ({ value, label: t(`settings.piCache.${value}`) }))}
              onChange={(cacheWarming) => void save({ cacheWarming })}
              disabled={saving}
            />
          )
        }
      />
      {settings &&
        PI_NOTICE_KEYS.map((notice) => {
          const label = t(`settings.piCache.notice.${notice}`);
          return (
            <SettingRow
              key={notice}
              label={label}
              description={notice === "cacheMisses" ? t("settings.piCache.noticeHint") : undefined}
              control={
                <Toggle
                  aria-label={label}
                  checked={settings.notices[notice]}
                  disabled={saving}
                  onChange={(enabled) => void save({ notice, enabled })}
                />
              }
            />
          );
        })}
    </SettingsSection>
  );
}
