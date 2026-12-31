import { useCallback, useEffect, useRef, useState } from "react";
import type { TelegramRequest, TelegramSnapshot } from "../../../shared/nativeServices";
import { useT } from "../../hooks/useT";
import { extensionService } from "../../services/extensionService";
import { Button } from "../ui/Button";
import { Select } from "../ui/Select";
import styles from "./NativeFeaturesPanel.module.css";

export function TelegramControls({ sidebar = false }: { sidebar?: boolean }) {
  const t = useT();
  const [state, setState] = useState<TelegramSnapshot>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);
  const [user, setUser] = useState("");
  const [file, setFile] = useState("");
  const token = useRef<HTMLInputElement>(null);
  const sequence = useRef(0);
  const send = useCallback(async (req: TelegramRequest) => {
    const version = ++sequence.current;
    setBusy(true);
    setError(false);
    try {
      const next = await extensionService.telegram(req);
      if (version !== sequence.current) return;
      setState(next);
      setUser(next.userId?.toString() ?? "");
      setFile("");
    } catch {
      if (version === sequence.current) setError(true);
    } finally {
      if (version === sequence.current) setBusy(false);
    }
  }, []);
  useEffect(() => {
    void send({ action: "status" });
  }, [send]);
  const connected = state && state.state !== "off";
  return (
    <div className={sidebar ? styles.sidebar : styles.service}>
      {sidebar && <h3>{t("native.telegram")}</h3>}
      {state && (
        <p role="status">
          {state.bot && "@" + state.bot + " · "}
          {t(`native.telegram.${state.state}`)} {state.target}
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {t("native.telegram.error")}
        </p>
      )}
      {state?.targets && (
        <>
          <label>
            {t("native.telegram.token")}
            <input
              className={styles.field}
              ref={token}
              type="password"
              autoComplete="off"
              placeholder={state.configured ? t("native.telegram.keep") : ""}
            />
          </label>
          <label>
            {t("native.telegram.user")}
            <input
              className={styles.field}
              value={user}
              inputMode="numeric"
              onChange={(e) => setUser(e.target.value)}
            />
          </label>
          <Select
            ariaLabel={t("native.telegram.target")}
            value={file}
            placeholder={t("native.telegram.target")}
            options={state.targets.map((s) => ({ value: s.file, label: s.label, title: s.label }))}
            onChange={setFile}
            matchTriggerWidth
          />
          <p>{state.targets.length ? t("native.telegram.access") : t("native.telegram.empty")}</p>
        </>
      )}
      <div className={styles.actions}>
        {state?.targets ? (
          <Button
            variant="primary"
            disabled={busy || !file || !/^\d+$/.test(user)}
            onClick={() => {
              const value = token.current?.value.trim();
              if (token.current) token.current.value = "";
              void send({ action: "connect", file, userId: Number(user), token: value });
            }}
          >
            {t("native.telegram.connect")}
          </Button>
        ) : (
          <Button disabled={busy} onClick={() => void send({ action: "targets" })}>
            {t("native.telegram.configure")}
          </Button>
        )}
        {connected && (
          <Button disabled={busy} onClick={() => void send({ action: "stop" })}>
            {t("native.telegram.stop")}
          </Button>
        )}
        <Button disabled={busy} onClick={() => void send({ action: "status" })}>
          {state?.targets ? t("common.cancel") : t("native.telegram.refresh")}
        </Button>
      </div>
    </div>
  );
}
