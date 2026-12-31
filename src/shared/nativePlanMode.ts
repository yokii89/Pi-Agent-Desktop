import { t } from "./i18n";

/** 冷态目录和会话注册共用同一声明，切换语言时重新生成文案。 */
export function nativePlanMode() {
  return {
    id: "yoki-plan",
    title: t("native.plan"),
    description: "",
    icon: "clipboard",
    accent: "warning",
    activation: "onAccessMode",
  } as const;
}
