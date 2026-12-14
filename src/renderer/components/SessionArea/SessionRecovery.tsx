import { GitFork } from "@phosphor-icons/react";
import { useState } from "react";
import type { SessionRecoverySource } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { useProjectStore } from "../../stores/projectStore";
import { useSessionMeta } from "../../stores/sessionStore";
import { Button } from "../ui/Button";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import styles from "./SessionRecovery.module.css";

/** 关闭选择器后仍能阅读原文，只有确认的目标项目才可创建新会话。 */
export function SessionRecovery({ source }: { source: SessionRecoverySource }) {
  const t = useT();
  const { sidebarProjects } = useProjectStore();
  const { recoverToProject } = useSessionMeta();
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [selected, setSelected] = useState<{ id: string; dir: string } | null>(null);
  const [error, setError] = useState("");
  const projects = sidebarProjects.filter((p) => p.dir !== source.cwd);
  const target = projects.find((p) => p.id === selected?.id && p.dir === selected.dir);
  const close = () => {
    if (busy) return;
    setOpen(false);
    setSelected(null);
    setError("");
  };
  const confirm = async () => {
    if (!target || busy) return;
    setBusy(true);
    setError("");
    try {
      await recoverToProject(target.id, target.dir);
      setOpen(false);
    } catch (reason) {
      const code = reason instanceof Error ? reason.message : "";
      setError(
        code === "RECOVERY_PROJECT_CHANGED"
          ? "session.recovery.invalidProject"
          : code === "RECOVERY_INVALID_SOURCE"
            ? "session.recovery.invalidSource"
            : "session.recovery.failed",
      );
    } finally {
      setBusy(false);
    }
  };
  return (
    <>
      <div className={styles.banner}>
        <span data-selectable-text>{t("session.recovery.missing")}</span>
        <Button onClick={() => setOpen(true)}>
          <GitFork size={16} weight="regular" />
          {t("session.recovery.choose")}
        </Button>
      </div>
      <Modal
        open={open}
        onClose={close}
        ariaLabel={t("session.recovery.fork")}
        panelClassName={styles.panel}
      >
        <h2 className={styles.heading}>{t("session.recovery.missing")}</h2>
        <div data-selectable-text className={styles.description}>
          <p>{source.cwd}</p>
          <p>{t("session.recovery.explain")}</p>
        </div>
        {projects.length ? (
          <>
            <Select
              ariaLabel={t("session.recovery.choose")}
              placeholder={t("session.recovery.choose")}
              options={projects.map(({ id, name, dir }) => ({
                value: id,
                label: [name, dir].join(" · "),
                title: dir,
              }))}
              value={target?.id ?? ""}
              disabled={busy}
              className={styles.select}
              matchTriggerWidth
              onChange={(id) => {
                setError("");
                setSelected(projects.find((p) => p.id === id) ?? null);
              }}
            />
            {target && (
              <div className={styles.description} data-selectable-text>
                {target.dir}
              </div>
            )}
          </>
        ) : (
          <p data-selectable-text>{t("session.recovery.noProjects")}</p>
        )}
        {error && (
          <div role="alert" data-selectable-text className={styles.error}>
            {t(error)}
          </div>
        )}
        <div className={styles.actions}>
          <Button disabled={busy} onClick={close}>
            {t("common.cancel")}
          </Button>
          <Button disabled={!target || busy} variant="primary" onClick={confirm}>
            {t(busy ? "session.recovery.progress" : "session.recovery.fork")}
          </Button>
        </div>
      </Modal>
    </>
  );
}
