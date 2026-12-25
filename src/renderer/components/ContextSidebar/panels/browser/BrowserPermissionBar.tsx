import { ShieldCheck } from "@phosphor-icons/react";
import { useEffect, useState } from "react";
import type { BrowserPermissionPrompt } from "../../../../../shared/ipc";
import { useT } from "../../../../hooks/useT";
import { browserService } from "../../../../services/browserService";
import { Button } from "../../../ui/Button";
import styles from "./BrowserPermissionBar.module.css";

/** 参与面板布局，让原生网页视图的 bounds 自动避开权限按钮。 */
export function BrowserPermissionBar({ activePageId }: { activePageId: string }) {
  const t = useT();
  const [current, setCurrent] = useState<{ id: string; prompt: BrowserPermissionPrompt } | null>(
    null,
  );
  useEffect(
    () =>
      browserService.subscribe((message) => {
        if (message.type !== "permission") return;
        const { id, payload } = message;
        setCurrent((previous) =>
          payload ? { id, prompt: payload } : previous?.id === id ? null : previous,
        );
      }),
    [],
  );
  if (!current || current.id !== activePageId) return null;
  const { prompt } = current;
  function respond(allow: boolean) {
    void browserService.respondPermission(prompt.requestId, allow).catch(() => {});
  }
  return (
    <section className={styles.bar} key={prompt.requestId} aria-live="polite">
      <div className={styles.description} data-selectable-text>
        <strong>
          <ShieldCheck size={16} weight="regular" /> <bdi>{prompt.origin}</bdi>
        </strong>
        {prompt.embeddedIn && (
          <div>{t("browser.permission.frame", { origin: prompt.embeddedIn })}</div>
        )}
        <div>{t("browser.permission.ask", { permission: prompt.label })}</div>
        {prompt.target && (
          <div>
            <bdi>{prompt.target}</bdi>
          </div>
        )}
        {!prompt.canAllow && <div>{t("browser.permission.unsupported")}</div>}
      </div>
      <div className={styles.actions}>
        <Button onClick={() => respond(false)}>{t("browser.permission.deny")}</Button>
        {prompt.canAllow && (
          <Button variant="primary" onClick={() => respond(true)}>
            {t("browser.permission.allow")}
          </Button>
        )}
      </div>
    </section>
  );
}
