import { ArrowClockwise } from "@phosphor-icons/react";
import { useLayoutEffect, useRef, useState } from "react";
import type { PiCredentialModelsRequest, PiModelOption } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { authService } from "../../services/authService";
import { modelDisplayLabel, modelIdentity } from "../../utils/modelOptions";
import { ModelPicker } from "../ModelPicker/ModelPicker";
import { GlideChevron } from "../ui/GlideChevron";
import { IconButton } from "../ui/IconButton";
import { Popover } from "../ui/Popover";
import styles from "./CredentialDialog.module.css";

interface CredentialModelFieldProps {
  open: boolean;
  draft: PiCredentialModelsRequest;
  value: string;
  disabled: boolean;
  onChange: (modelId: string) => void;
}

type Catalog =
  | { status: "idle" | "loading" | "empty" }
  | { status: "error"; message: string }
  | { status: "ready"; models: PiModelOption[] };

/** 模型目录仅在当前凭据表单内有效，手动填写的偏好值独立保留。 */
export function CredentialModelField({
  open,
  draft,
  value,
  disabled,
  onChange,
}: CredentialModelFieldProps) {
  const t = useT();
  const [catalog, setCatalog] = useState<Catalog>({ status: "idle" });
  const [manual, setManual] = useState(false);
  const sequence = useRef(0);
  const { provider } = draft;
  const loading = catalog.status === "loading";
  const preferred = value.trim();
  const models = catalog.status === "ready" ? catalog.models : [];
  const current = models.find((model) => model.modelId === preferred);
  const useModelPicker = models.length > 0 && !manual;

  // 关窗或更改鉴权字段后，旧请求即使最后返回也不能恢复原目录。
  useLayoutEffect(() => {
    if (!open || !draft.provider) return;
    setCatalog({ status: "idle" });
    setManual(false);
    return () => {
      sequence.current += 1;
    };
  }, [open, draft]);

  const refresh = async (): Promise<void> => {
    if (!draft.id && !draft.apiKey) {
      setCatalog({ status: "error", message: t("settings.models.credential.apiKeyRequired") });
      return;
    }
    if (draft.baseUrl === null) {
      setCatalog({ status: "error", message: t("settings.models.credential.baseUrlRequired") });
      return;
    }
    const request = ++sequence.current;
    setManual(false);
    setCatalog({ status: "loading" });
    try {
      const list = await authService.getCredentialModels(draft);
      if (request !== sequence.current) return;
      setCatalog(list.length ? { status: "ready", models: list } : { status: "empty" });
    } catch (error) {
      if (request !== sequence.current) return;
      setCatalog({
        status: "error",
        message:
          error instanceof Error && error.message
            ? error.message
            : t("settings.models.credential.modelRefreshFailed"),
      });
    }
  };

  const toggleMode = (): void => {
    if (models.length) setManual(!manual);
    else void refresh();
  };
  const message =
    catalog.status === "error"
      ? catalog.message
      : loading
        ? t("settings.models.credential.modelRefreshing")
        : catalog.status === "empty"
          ? t("settings.models.credential.modelEmpty")
          : "";

  return (
    <div className={styles.modelArea}>
      <div className={styles.modelRow}>
        {useModelPicker ? (
          <Popover
            rootClassName={styles.grow}
            matchTriggerWidth
            trigger={({ onClick, open }) => (
              <button
                type="button"
                id="credential-model"
                className={styles.select}
                aria-label={t("settings.models.credential.modelLabel")}
                aria-expanded={open}
                aria-haspopup="listbox"
                disabled={disabled}
                onClick={onClick}
                onKeyDown={(event) => {
                  if (!open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
                    event.preventDefault();
                    onClick();
                  }
                }}
              >
                <span className={styles.modelLabel}>
                  {current
                    ? modelDisplayLabel(current)
                    : preferred || t("settings.models.credential.modelNone")}
                </span>
                <GlideChevron />
              </button>
            )}
          >
            {(close) => (
              <ModelPicker
                models={models}
                selectedIdentity={modelIdentity(provider, preferred)}
                close={close}
                onSelect={(model) => onChange(model.modelId)}
                onClear={() => onChange("")}
              />
            )}
          </Popover>
        ) : (
          <input
            id="credential-model"
            className={[styles.input, styles.mono, styles.grow].join(" ")}
            type="text"
            autoComplete="off"
            placeholder={t("settings.models.credential.preferredModelPlaceholder")}
            value={value}
            disabled={disabled}
            onChange={(event) => {
              setManual(true);
              onChange(event.target.value);
            }}
          />
        )}

        <IconButton
          className={styles.modelRefresh}
          title={t("settings.models.credential.modelRefresh")}
          disabled={disabled || loading}
          onClick={() => void refresh()}
        >
          <ArrowClockwise size={16} weight="regular" />
        </IconButton>
        <button
          type="button"
          className={styles.linkBtn}
          disabled={disabled || loading}
          onClick={toggleMode}
        >
          {useModelPicker
            ? t("settings.models.credential.modelManual")
            : t("settings.models.credential.modelFromList")}
        </button>
      </div>
      {message && (
        <p
          className={catalog.status === "error" ? styles.error : styles.modelStatus}
          role={catalog.status === "error" ? "alert" : "status"}
          data-selectable-text
        >
          {message}
        </p>
      )}
    </div>
  );
}
