import { Eye, EyeSlash, X } from "@phosphor-icons/react";
import { type ReactNode, useLayoutEffect, useMemo, useState } from "react";
import type {
  PiApiKeyProviderOption,
  PiAuthProviderStatus,
  PiAuthUpsertRequest,
  PiCredentialModelsRequest,
} from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { AiProviderLogo } from "../AiIcons/AiProviderLogo";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import { Select } from "../ui/Select";
import styles from "./CredentialDialog.module.css";
import { CredentialModelField } from "./CredentialModelField";
import { useSavedApiKey } from "./useSavedApiKey";

interface CredentialDialogProps {
  open: boolean;
  /** null = 新增。 */
  credential: PiAuthProviderStatus | null;
  /** 可选厂商清单（含网关标记）。 */
  providers: readonly PiApiKeyProviderOption[];
  /** provider id → 是否网关类。 */
  gatewayByProvider: ReadonlyMap<string, boolean>;
  busy: boolean;
  onClose: () => void;
  onSubmit: (req: PiAuthUpsertRequest) => Promise<void>;
}

type FieldErrors = Partial<Record<"name" | "apiKey" | "baseUrl", string>>;

/** 字段壳：label 在上、控件居中、报错在下（不再放说明句）。 */
function Field({
  label,
  htmlFor,
  requiredText,
  error,
  children,
}: {
  label: string;
  htmlFor?: string;
  /** 传了才显示「必填」徽章（不必填的字段不传）。 */
  requiredText?: string;
  error?: string;
  children: ReactNode;
}) {
  return (
    <div className={styles.field} data-invalid={error ? "true" : undefined}>
      <label className={styles.label} htmlFor={htmlFor}>
        {label}
        {requiredText && <span className={styles.req}>{requiredText}</span>}
      </label>
      {children}
      {error && <p className={styles.error}>{error}</p>}
    </div>
  );
}

/**
 * 凭据新增 / 编辑对话框（docs/design/128）：叠在设置浮窗之上的二级浮窗。
 * 取代原先挤在列表下方一行里的内嵌表单——字段立起 label、单列铺开，网关项按需展开。
 * 校验从 toast 改成贴着字段内联；保存 ≠ 激活的语义不变，由 footer 一句话说明。
 */
export function CredentialDialog({
  open,
  credential,
  providers,
  gatewayByProvider,
  busy,
  onClose,
  onSubmit,
}: CredentialDialogProps) {
  const t = useT();
  const isCreate = credential === null;

  const [name, setName] = useState("");
  const [provider, setProvider] = useState("");
  const [apiKey, setApiKey] = useState("");
  const [showDraftKey, setShowDraftKey] = useState(false);
  const { visible, toggle, hide } = useSavedApiKey();
  const keyVisible = showDraftKey || visible !== null;
  const [baseUrl, setBaseUrl] = useState("");
  const [apiType, setApiType] = useState("openai-completions");
  const [preferredModel, setPreferredModel] = useState("");
  const [errors, setErrors] = useState<FieldErrors>({});

  useLayoutEffect(() => {
    hide();
    setApiKey("");
    setShowDraftKey(false);
    if (!open) return;
    setName(credential?.name ?? "");
    setProvider(credential?.provider ?? providers[0]?.id ?? "anthropic");
    setBaseUrl(credential?.baseUrl ?? "");
    setApiType(credential?.api === "openai-responses" ? "openai-responses" : "openai-completions");
    setPreferredModel(credential?.preferredModel ?? "");
    setErrors({});
  }, [open, credential, providers, hide]);

  const toggleKey = (): void => {
    if (!apiKey && !showDraftKey && credential?.canRevealApiKey) {
      void toggle(credential);
    } else {
      setShowDraftKey((current) => !current);
    }
  };

  const isGateway = gatewayByProvider.get(provider) === true;

  const providerOptions = useMemo(
    () =>
      providers.map((option) => ({
        value: option.id,
        label: option.label,
        icon: <AiProviderLogo providerId={option.id} size={16} />,
        hint:
          option.gateway === true ? t("settings.models.credential.gatewayOptionHint") : undefined,
      })),
    [providers, t],
  );

  const handleProviderChange = (next: string): void => {
    setProvider(next);
    if (gatewayByProvider.get(next) !== true) {
      setBaseUrl("");
      setApiType("openai-completions");
    }
    setErrors((current) => (current.baseUrl ? { ...current, baseUrl: undefined } : current));
    // 新建时名称留空则跟随厂商名
    if (isCreate && !name.trim()) {
      const label = providers.find((option) => option.id === next)?.label;
      if (label) setName(label);
    }
  };

  // 查看旧密钥不是重新输入：保存及换址探测仍按「未填新密钥」处理。
  const draft = useMemo<PiCredentialModelsRequest>(
    () => ({
      id: credential?.id ?? null,
      provider,
      apiKey: apiKey.trim() || null,
      ...(isGateway ? { baseUrl: baseUrl.trim() || null, api: apiType } : {}),
    }),
    [credential?.id, provider, apiKey, isGateway, baseUrl, apiType],
  );

  const submit = (): void => {
    const nextErrors: FieldErrors = {};
    if (!name.trim()) nextErrors.name = t("settings.models.credential.nameRequired");
    if (isCreate && !apiKey.trim()) {
      nextErrors.apiKey = t("settings.models.credential.apiKeyRequired");
    }
    if (isGateway && isCreate && !baseUrl.trim()) {
      nextErrors.baseUrl = t("settings.models.credential.baseUrlRequired");
    }
    setErrors(nextErrors);
    if (Object.values(nextErrors).some((message) => Boolean(message))) return;

    void onSubmit({ ...draft, name: name.trim(), preferredModel: preferredModel.trim() });
  };

  const title = isCreate
    ? t("settings.models.credential.create")
    : t("settings.models.credential.editTitle", { name: credential.name });

  return (
    <Modal open={open} onClose={onClose} ariaLabel={title} panelClassName={styles.panel} nested>
      <header className={styles.head}>
        <div className={styles.headMain}>
          <h2 className={styles.title}>{title}</h2>
        </div>
        <IconButton title={t("common.close")} onClick={onClose}>
          <X size={18} weight="regular" />
        </IconButton>
      </header>

      <div className={styles.body}>
        <Field
          label={t("settings.models.credential.nameLabel")}
          htmlFor="credential-name"
          requiredText={t("settings.models.credential.required")}
          error={errors.name}
        >
          <input
            id="credential-name"
            className={styles.input}
            type="text"
            autoComplete="off"
            placeholder={t("settings.models.credential.namePlaceholder")}
            value={name}
            disabled={busy}
            onChange={(event) => {
              setName(event.target.value);
              setErrors((current) => ({ ...current, name: undefined }));
            }}
          />
        </Field>

        <Field
          label={t("settings.models.credential.providerLabel")}
          htmlFor={isCreate ? "credential-provider" : undefined}
        >
          {isCreate ? (
            <Select
              id="credential-provider"
              className={styles.select}
              value={provider}
              options={providerOptions}
              ariaLabel={t("settings.models.credential.providerLabel")}
              matchTriggerWidth
              disabled={busy}
              onChange={handleProviderChange}
            />
          ) : (
            <span className={styles.fixed}>
              <AiProviderLogo providerId={credential.provider} size={16} />
              <span className={styles.mono}>{credential.provider}</span>
              <span className={styles.fixedKind}>
                {credential.kind === "oauth" && !credential.canRevealApiKey ? "OAuth" : "API Key"}
              </span>
            </span>
          )}
        </Field>

        <Field
          label={t("settings.models.credential.apiKeyLabel")}
          htmlFor="credential-key"
          requiredText={isCreate ? t("settings.models.credential.required") : undefined}
          error={errors.apiKey}
        >
          <div className={styles.keyWrap}>
            <input
              id="credential-key"
              className={[styles.input, styles.keyInput].join(" ")}
              type={keyVisible ? "text" : "password"}
              autoComplete="off"
              spellCheck={false}
              placeholder={
                credential?.canRevealApiKey && credential.maskedCredential
                  ? t("settings.models.credential.apiKeyKeep", {
                      mask: credential.maskedCredential,
                    })
                  : t("settings.models.credential.apiKeyPlaceholder")
              }
              value={visible?.value ?? apiKey}
              disabled={busy}
              onChange={(event) => {
                const next = event.target.value;
                if (visible) {
                  if (next.trim() === visible.value) return;
                  hide();
                  setShowDraftKey(true);
                }
                setApiKey(next);
                setErrors((current) => ({ ...current, apiKey: undefined }));
              }}
            />
            <IconButton
              className={styles.keyToggle}
              title={
                keyVisible
                  ? t("settings.models.credential.apiKeyHide")
                  : t("settings.models.credential.apiKeyReveal")
              }
              aria-pressed={keyVisible}
              disabled={busy && !keyVisible}
              onClick={toggleKey}
            >
              {keyVisible ? (
                <EyeSlash size={16} weight="regular" />
              ) : (
                <Eye size={16} weight="regular" />
              )}
            </IconButton>
          </div>
        </Field>

        {isGateway && (
          <div className={styles.grid}>
            <Field
              label={t("settings.models.credential.baseUrlLabel")}
              htmlFor="credential-base-url"
              requiredText={isCreate ? t("settings.models.credential.required") : undefined}
              error={errors.baseUrl}
            >
              <input
                id="credential-base-url"
                className={[styles.input, styles.mono].join(" ")}
                type="text"
                autoComplete="off"
                placeholder={t("settings.models.credential.baseUrlPlaceholder")}
                value={baseUrl}
                disabled={busy}
                onChange={(event) => {
                  setBaseUrl(event.target.value);
                  setErrors((current) => ({ ...current, baseUrl: undefined }));
                }}
              />
            </Field>
            <Field label={t("settings.models.credential.apiTypeLabel")} htmlFor="credential-api">
              <Select
                id="credential-api"
                className={styles.select}
                value={apiType}
                ariaLabel={t("settings.models.credential.apiTypeLabel")}
                matchTriggerWidth
                disabled={busy}
                options={[
                  { value: "openai-completions", label: "openai-completions" },
                  { value: "openai-responses", label: "openai-responses" },
                ]}
                onChange={setApiType}
              />
            </Field>
          </div>
        )}

        <Field label={t("settings.models.credential.modelLabel")} htmlFor="credential-model">
          <CredentialModelField
            open={open}
            draft={draft}
            value={preferredModel}
            disabled={busy}
            onChange={setPreferredModel}
          />
        </Field>
      </div>

      <footer className={styles.foot}>
        <p className={styles.footNote}>{t("settings.models.credential.footerNote")}</p>
        <div className={styles.actions}>
          <Button disabled={busy} onClick={onClose}>
            {t("common.cancel")}
          </Button>
          <Button variant="primary" disabled={busy} onClick={submit}>
            {busy ? t("settings.models.credential.saving") : t("settings.models.credential.save")}
          </Button>
        </div>
      </footer>
    </Modal>
  );
}
