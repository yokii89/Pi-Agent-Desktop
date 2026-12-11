import { ArrowUUpLeft } from "@phosphor-icons/react";
import type { ReactNode } from "react";
import { parseSessionMessageLink } from "../../../shared/historySearch";
import { useT } from "../../hooks/useT";
import { useOptionalHistoryNavigation } from "../../stores/historyNavigation";
import styles from "./HistorySourceLink.module.css";

/** Saved source links resolve through session/message identity after the application restarts. */
export function HistorySourceLink({ url, children }: { url: string; children?: ReactNode }) {
  const t = useT();
  const navigation = useOptionalHistoryNavigation();
  const target = parseSessionMessageLink(url);
  if (!target || !navigation) return <span>{children ?? t("history.sourceLink")}</span>;
  return (
    <a
      className={styles.link}
      href={url}
      title={t("history.sourceLink")}
      onClick={(event) => {
        event.preventDefault();
        void navigation.openMessage(target);
      }}
    >
      <ArrowUUpLeft size={16} weight="regular" />
      <span>{children ?? t("history.sourceLink")}</span>
    </a>
  );
}
