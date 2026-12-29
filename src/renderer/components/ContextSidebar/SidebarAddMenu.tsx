import { Plus } from "@phosphor-icons/react";
import { useBrowserMenuOverlay } from "../../hooks/useBrowserMenuOverlay";
import { useT } from "../../hooks/useT";
import { IconButton } from "../ui/IconButton";
import { Menu, type MenuItem } from "../ui/Menu";
import { sidebarBadgeLabel } from "./badgeSemantics";
import { SidebarBadge } from "./SidebarBadge";
import type { SidebarFeature } from "./sidebarFeatures";

/**
 * 右侧栏「加号」菜单：列出当前还没打开的启动页功能。
 *
 * 浏览器页签激活时，下拉面板会盖在 WebContentsView 上；原生视图永远在渲染层之上，
 * 所以打开前先冻帧 + 摘除视图，收起动画结束后再恢复（与 BrowserMoreMenu 同一时序）。
 */
export function SidebarAddMenu({
  features,
  onSelect,
  nativeOverlayActive,
}: {
  features: readonly SidebarFeature[];
  onSelect: (feature: SidebarFeature) => void;
  /** 当前页签是否正由原生 WebContentsView 渲染。 */
  nativeOverlayActive: boolean;
}) {
  const t = useT();
  const overlay = useBrowserMenuOverlay("sidebarAddMenu", nativeOverlayActive);

  const items: MenuItem[] = [];
  let previousSource: SidebarFeature["source"] | null = null;
  for (const feature of features) {
    const IconComponent = feature.icon;
    const badge = feature.badge;
    items.push({
      key: feature.id,
      label: feature.title,
      icon: <IconComponent size={16} weight="regular" />,
      hint: feature.shortcut,
      badge: badge ? <SidebarBadge badge={badge} /> : undefined,
      // 徽章只有颜色/圆点时读屏拿不到语义，名称里补一句结论
      ariaLabel: badge ? sidebarBadgeLabel(t, feature.title, badge) : undefined,
      dividerBefore: previousSource === "builtin" && feature.source === "extension",
      onSelect: () => onSelect(feature),
    });
    previousSource = feature.source;
  }
  if (items.length === 0) {
    items.push({
      key: "empty",
      label: t("panels.context.noAddableFeatures"),
      disabled: true,
    });
  }

  return (
    <Menu
      align="right"
      direction="bottom"
      hideScrollbar
      {...overlay}
      items={items}
      trigger={({ open, onClick }) => (
        <IconButton
          title={t("panels.context.addFeature")}
          data-sidebar-add=""
          aria-haspopup="menu"
          aria-expanded={open}
          onClick={onClick}
        >
          <Plus size={16} weight="regular" />
        </IconButton>
      )}
    />
  );
}
