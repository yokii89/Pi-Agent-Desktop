import { DeviceMobile, DeviceTablet, Monitor } from "@phosphor-icons/react";
import { findPhoneViewport, PHONE_VIEWPORTS } from "../../../../../shared/browserViewport";
import { useT } from "../../../../hooks/useT";
import { useBrowserStore } from "../../../../stores/browserStore";
import { Segmented } from "../../../ui/Segmented";
import { Select } from "../../../ui/Select";
import styles from "./BrowserMoreMenu.module.css";

const WIDTH_PRESETS = [
  { key: "mobile", width: 390, icon: DeviceMobile },
  { key: "tablet", width: 768, icon: DeviceTablet },
  { key: "desktop", width: null, icon: Monitor },
] as const;

/** 手机预设固定宽高；原有宽度快捷键和手动输入都能切回只限制宽度的模式。 */
export function BrowserViewportControls({ onClose }: { onClose: () => void }) {
  const t = useT();
  const { viewport, setViewport } = useBrowserStore();
  const { width, height } = viewport;
  const phone = findPhoneViewport(width, height);
  const widthPreset = phone ? null : WIDTH_PRESETS.find((item) => item.width === width);

  return (
    <div className={styles.viewportControls}>
      <span className={styles.viewportLabel}>{t("browser.viewport.phone")}</span>
      <Select
        ariaLabel={t("browser.viewport.phone")}
        value={phone?.model ?? (width === null ? "follow" : "")}
        placeholder={t("browser.viewport.widthOnly")}
        className={styles.phoneField}
        panelClassName={styles.phonePanel}
        matchTriggerWidth
        align="right"
        options={[
          { value: "follow", label: t("browser.viewport.follow") },
          ...PHONE_VIEWPORTS.map(({ model, width, height }) => ({
            value: model,
            label: t("browser.viewport.phoneSize", { model, width, height }),
          })),
        ]}
        onChange={(value) => {
          const next = PHONE_VIEWPORTS.find((item) => item.model === value);
          setViewport(next?.width ?? null, next?.height);
          // 菜单下方是冻结帧，收起后才能看到真实页面的新布局。
          onClose();
        }}
      />
      <div className={styles.viewportRow}>
        <span className={styles.viewportLabel}>{t("browser.viewport.width")}</span>
        <Segmented
          ariaLabel={t("browser.viewport.presetsLabel")}
          className={styles.viewportSeg}
          semantics="radio"
          size="sm"
          value={widthPreset?.key ?? null}
          items={WIDTH_PRESETS.map(({ key, width, icon: Icon }) => {
            const title = width
              ? t("browser.viewport.preset", { width })
              : t("browser.viewport.followPanel");
            return {
              value: key,
              label: null,
              icon: <Icon size={16} weight="regular" />,
              title,
              ariaLabel: title,
            };
          })}
          onChange={(_, index) => setViewport(WIDTH_PRESETS[index].width)}
        />
        <input
          key={`${width}-${height}`}
          className={styles.viewportInput}
          title={t("browser.viewport.custom")}
          aria-label={t("browser.viewport.custom")}
          inputMode="numeric"
          placeholder={t("browser.viewport.widthPlaceholder")}
          defaultValue={width ?? ""}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            const raw = event.currentTarget.value.trim();
            setViewport(raw ? Number.parseInt(raw, 10) : null);
            onClose();
          }}
        />
      </div>
    </div>
  );
}
