import { ArrowClockwise } from "@phosphor-icons/react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import type {
  PiApiKeyProviderOption,
  PiAuthProviderStatus,
  PiAuthSnapshot,
  PiAuthUpsertRequest,
  PiImportableProvider,
  PiModelOption,
  PiModelOverridePatch,
  PiModelOverridesSnapshot,
} from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { authService } from "../../services/authService";
import { modelOverridesService } from "../../services/modelOverridesService";
import { sessionService } from "../../services/sessionService";
import { useSessionMeta } from "../../stores/sessionStore";
import { useUiStore } from "../../stores/uiStore";
import { modelDisplayLabel, modelIdentity, modelKey } from "../../utils/modelOptions";
import {
  buildModelOverrideRows,
  type ModelOverrideRow,
  reuseModelOverrideRows,
} from "../../utils/modelOverrides";
import { AiProviderLogo } from "../AiIcons/AiProviderLogo";
import { ModelPicker } from "../ModelPicker/ModelPicker";
import { Button } from "../ui/Button";
import { ConfirmDialog } from "../ui/ConfirmDialog";
import { GlideChevron } from "../ui/GlideChevron";
import { IconButton } from "../ui/IconButton";
import { Popover } from "../ui/Popover";
import { CredentialDialog } from "./CredentialDialog";
import { ModelOverridesSection } from "./ModelOverridesSection";
import { SavedCredentialsSection } from "./SavedCredentialsSection";
import { SettingRow, SettingsSection } from "./SettingRow";
import styles from "./Settings.module.css";

/**
 * 模型设置：默认模型下拉 + 命名凭据管理。
 * 同一 provider 可挂多条凭据（公司/个人等），激活时把密钥写入 auth.json 标准键。
 * 网关类（newapi）可自定义 baseUrl / api；官方源固定端点。
 */
export function ModelsPanel() {
  const t = useT();
  const { modelLabel, modelProvider, modelId, processAlive, refreshModelState } = useSessionMeta();
  const { showToast } = useUiStore();
  const [auth, setAuth] = useState<PiAuthSnapshot | null>(null);
  const [apiKeyProviders, setApiKeyProviders] = useState<PiApiKeyProviderOption[]>([]);
  const [models, setModels] = useState<PiModelOption[]>([]);
  const [loadingModels, setLoadingModels] = useState(true);
  const [modelHint, setModelHint] = useState("");
  const [applying, setApplying] = useState(false);
  const selectedKey = modelKey(modelProvider, modelId);

  const [dialogOpen, setDialogOpen] = useState(false);
  const [dialogCredential, setDialogCredential] = useState<PiAuthProviderStatus | null>(null);
  const [dialogSaving, setDialogSaving] = useState(false);
  const [importingProvider, setImportingProvider] = useState<string | null>(null);

  // 模型能力（docs/design/49 起，docs/design/50 改版）
  const [overrides, setOverrides] = useState<PiModelOverridesSnapshot>({});
  const [savingOverrideKey, setSavingOverrideKey] = useState<string | null>(null);

  const activeProviderId = auth?.activeProvider ?? null;
  const activeCredentialId = auth?.activeCredentialId ?? null;

  /** provider id → 是否网关类：静态表说了算，注册表里的历史凭据按有无 baseUrl 兜底。 */
  const providerGatewayMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const option of apiKeyProviders) {
      map.set(option.id, option.gateway === true);
    }
    for (const provider of auth?.providers ?? []) {
      if (!map.has(provider.provider)) map.set(provider.provider, Boolean(provider.baseUrl));
    }
    return map;
  }, [apiKeyProviders, auth?.providers]);

  const catalogSeq = useRef(0);
  const refreshModelsForActive = useCallback(
    async (force = true, updatedAuth?: PiAuthSnapshot | null): Promise<void> => {
      const seq = ++catalogSeq.current;
      if (force) {
        setLoadingModels(true);
        setModelHint("");
        // 同一厂商换 Key 也可能切换模型分组，旧目录不能再供选择或编辑。
        setModels([]);
      }
      try {
        const snapshot = updatedAuth ?? (await authService.list());
        if (seq !== catalogSeq.current) return;
        if (!snapshot) {
          setModels([]);
          return;
        }
        setAuth(snapshot);
        // 默认模型与能力表消费同一份目录。覆盖保存后已有新快照，只需后台对账生效值。
        const [list, savedOverrides] = await Promise.all([
          sessionService.getModels({ force }),
          force ? modelOverridesService.get().catch(() => null) : null,
        ]);
        if (seq !== catalogSeq.current) return;
        const active = snapshot.activeProvider;
        const filtered = active ? list.filter((model) => model.provider === active) : list;
        if (savedOverrides) setOverrides(savedOverrides);
        setModels(filtered);
        setModelHint("");
        void refreshModelState({ catalog: filtered });
      } catch (error) {
        if (seq !== catalogSeq.current) return;
        setModelHint(error instanceof Error ? error.message : "");
      } finally {
        if (seq === catalogSeq.current) setLoadingModels(false);
      }
    },
    [refreshModelState],
  );

  useEffect(() => {
    void authService.listApiKeyProviders().then(setApiKeyProviders);
    void refreshModelsForActive();
    return () => {
      catalogSeq.current += 1;
    };
  }, [refreshModelsForActive]);

  const applyModel = useCallback(
    async (model: PiModelOption): Promise<void> => {
      setApplying(true);
      try {
        const key = `${model.provider}/${model.modelId}`;
        const next = await sessionService.setModel(model.provider, model.modelId);
        // 主进程已回写偏好模型；下拉不再重读凭据，编辑表单也不能沿用旧偏好。
        setAuth((current) => {
          if (!current || !activeCredentialId || current.activeCredentialId !== activeCredentialId)
            return current;
          return {
            ...current,
            providers: current.providers.map((credential) =>
              credential.id === activeCredentialId
                ? { ...credential, preferredModel: model.modelId }
                : credential,
            ),
          };
        });
        await refreshModelState({ catalog: models });
        if (processAlive && next.sessionApplied === false) {
          showToast(t("settings.models.applied.deferred", { key }));
        } else if (processAlive) {
          showToast(t("settings.models.applied.switched", { key }));
        } else {
          showToast(t("settings.models.applied.saved", { key }));
        }
      } catch (err) {
        showToast(err instanceof Error ? err.message : t("settings.models.applyFailed"));
      } finally {
        setApplying(false);
      }
    },
    [activeCredentialId, models, processAlive, refreshModelState, showToast, t],
  );

  const activateCredential = async ({ id, name }: PiAuthProviderStatus): Promise<void> => {
    try {
      const snapshot = await authService.setActive(id);
      void refreshModelsForActive(true, snapshot);
      await refreshModelState({ catalog: [] });
      const activated = snapshot?.providers.find((p) => p.id === id);
      // 无偏好模型时（尤其是跨厂商）提示用户选一次，避免会话仍挂在旧模型上
      if (activated && !activated.preferredModel) {
        showToast(t("settings.models.credential.activatedNeedModel", { name }));
      } else {
        showToast(t("settings.models.credential.activated", { name }));
      }
    } catch (err) {
      showToast(
        err instanceof Error ? err.message : t("settings.models.credential.activateFailed"),
      );
    }
  };

  /** 二次确认中的凭据（null = 确认窗关闭）；pidesk 来源删密钥，pi 来源只取消继承。 */
  const [pendingRemove, setPendingRemove] = useState<PiAuthProviderStatus | null>(null);
  const [removing, setRemoving] = useState(false);

  const removeCredential = async (credential: PiAuthProviderStatus): Promise<void> => {
    setRemoving(true);
    try {
      const snapshot = await authService.remove(credential.id);
      if (dialogCredential?.id === credential.id) setDialogOpen(false);
      setPendingRemove(null);
      showToast(
        t(
          credential.origin === "pi"
            ? "settings.models.credential.unlinked"
            : "settings.models.credential.removed",
          { name: credential.name },
        ),
      );
      // 顶上了新的激活项时模型列表要跟着变
      void refreshModelsForActive(true, snapshot);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("settings.models.credential.removeFailed"));
    } finally {
      setRemoving(false);
    }
  };

  const importProvider = async (provider: PiImportableProvider): Promise<void> => {
    setImportingProvider(provider.provider);
    try {
      const snapshot = await authService.import(provider.provider);
      if (snapshot) setAuth(snapshot);
      showToast(t("settings.models.inherit.imported", { name: provider.label }));
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("settings.models.inherit.importFailed"));
    } finally {
      setImportingProvider(null);
    }
  };

  const openCreateForm = (): void => {
    setDialogCredential(null);
    setDialogOpen(true);
  };

  const openEditForm = (credential: PiAuthProviderStatus): void => {
    setDialogCredential(credential);
    setDialogOpen(true);
  };

  /** 校验已挪进对话框内联呈现；这里只管写盘、对账模型列表与提示结果。 */
  const saveCredential = async (req: PiAuthUpsertRequest): Promise<void> => {
    setDialogSaving(true);
    try {
      const snapshot = await authService.upsert(req);
      setDialogOpen(false);
      showToast(
        req.id
          ? t("settings.models.credential.updated", { name: req.name })
          : t("settings.models.credential.added", { name: req.name }),
      );
      void refreshModelsForActive(true, snapshot);
    } catch (err) {
      showToast(err instanceof Error ? err.message : t("settings.models.credential.saveFailed"));
    } finally {
      setDialogSaving(false);
    }
  };

  // ---------------------------------------------------------------------
  // 模型能力（docs/design/50）：即改即存 + 主进程写盘后自动重载存活会话
  // ---------------------------------------------------------------------

  const previousOverrideRows = useRef<ModelOverrideRow[]>([]);
  const overrideRows = useMemo(() => {
    const next = reuseModelOverrideRows(
      buildModelOverrideRows(models, overrides, selectedKey),
      previousOverrideRows.current,
    );
    previousOverrideRows.current = next;
    return next;
  }, [models, overrides, selectedKey]);

  const saveOverride = useCallback(
    async (row: ModelOverrideRow, patch: PiModelOverridePatch): Promise<void> => {
      const key = `${row.provider}/${row.modelId}`;
      setSavingOverrideKey(key);
      try {
        const result = await modelOverridesService.set({
          provider: row.provider,
          modelId: row.modelId,
          patch,
        });
        const snapshot = await modelOverridesService.get();
        setOverrides(snapshot);
        if (result.reloaded > 0) showToast(t("settings.models.overrides.savedLive"));
        else if (result.failed > 0) showToast(t("settings.models.overrides.savedBusy"));
        else showToast(t("settings.models.overrides.savedIdle"));
        // 生效值来自 pi（主进程已重载存活会话）；存活路径极快，后台静默刷新。
        // 不能 await：无存活会话时 getModels 会短连 pi（实测 ~1s），会拖到浮层关闭之后。
        void refreshModelsForActive(false);
      } catch (error) {
        showToast(
          error instanceof Error && error.message
            ? error.message
            : t("settings.models.overrides.saveFailed"),
        );
      } finally {
        setSavingOverrideKey(null);
      }
    },
    [t, refreshModelsForActive, showToast],
  );

  const catalogStatus = loadingModels
    ? t("settings.models.loading")
    : modelHint || (!models.length ? t("settings.models.empty") : "");
  const selected = models.find(
    (model) => model.provider === modelProvider && model.modelId === modelId,
  );
  const modelTriggerLabel =
    selected && selectedKey
      ? modelDisplayLabel(selected)
      : selectedKey || modelLabel || t("settings.models.selectModel");

  return (
    <div className={styles.panel}>
      <h2 className={styles.panelTitle}>{t("settings.section.models")}</h2>

      <SavedCredentialsSection
        auth={auth}
        onCreate={openCreateForm}
        onActivate={activateCredential}
        onEdit={openEditForm}
        onRemove={setPendingRemove}
      />

      {auth && auth.importable.length > 0 && (
        <SettingsSection title={t("settings.models.inherit.title")}>
          <p className={styles.authHint}>{t("settings.models.inherit.description")}</p>
          <div className={styles.authList}>
            {auth.importable.map((provider) => (
              <div key={provider.provider} className={styles.authRow}>
                <AiProviderLogo providerId={provider.provider} size={22} />
                <div className={styles.authRowMain}>
                  <div className={styles.authIdLine}>
                    <span className={styles.authId}>{provider.label}</span>
                    {provider.expired && (
                      <span className={styles.authExpiredBadge}>
                        {t("settings.models.credential.expired")}
                      </span>
                    )}
                  </div>
                  <span className={styles.authMeta}>
                    {provider.provider}
                    {provider.kind === "api_key"
                      ? " · API Key"
                      : provider.kind === "oauth"
                        ? " · OAuth"
                        : ""}
                    {provider.maskedCredential ? ` · ${provider.maskedCredential}` : ""}
                  </span>
                </div>
                <div className={styles.authActions}>
                  <Button
                    disabled={importingProvider === provider.provider}
                    onClick={() => void importProvider(provider)}
                  >
                    {t("settings.models.inherit.import")}
                  </Button>
                </div>
              </div>
            ))}
          </div>
        </SettingsSection>
      )}

      <SettingsSection>
        <SettingRow
          label={t("settings.models.defaultModel")}
          description={
            processAlive
              ? t("settings.models.defaultModel.descriptionActive")
              : t("settings.models.defaultModel.descriptionIdle")
          }
          control={
            <div className={styles.controlWithBadge}>
              <Popover
                direction="bottom"
                align="right"
                trigger={({ onClick, open }) => (
                  <button
                    type="button"
                    className={styles.modelSelectBtn}
                    disabled={applying || loadingModels || !models.length}
                    aria-expanded={open}
                    aria-haspopup="listbox"
                    onClick={onClick}
                  >
                    {activeProviderId && <AiProviderLogo providerId={activeProviderId} size={16} />}
                    <span className={styles.modelSelectText}>{modelTriggerLabel}</span>
                    <GlideChevron size={14} />
                  </button>
                )}
              >
                {(close) => (
                  <ModelPicker
                    models={models}
                    selectedIdentity={modelIdentity(modelProvider, modelId)}
                    close={close}
                    onSelect={applyModel}
                  />
                )}
              </Popover>
              <IconButton
                title={t("settings.models.refresh")}
                disabled={loadingModels || applying || savingOverrideKey !== null}
                onClick={() => void refreshModelsForActive()}
              >
                <ArrowClockwise size={16} weight="regular" />
              </IconButton>
            </div>
          }
        />
        {catalogStatus && (
          <p className={styles.modelEmpty} role="status" data-selectable-text>
            {catalogStatus}
          </p>
        )}
        <ModelOverridesSection
          rows={overrideRows}
          savingKey={savingOverrideKey}
          onSave={saveOverride}
        />
      </SettingsSection>

      <CredentialDialog
        open={dialogOpen}
        credential={dialogCredential}
        providers={apiKeyProviders}
        gatewayByProvider={providerGatewayMap}
        busy={dialogSaving}
        onClose={() => setDialogOpen(false)}
        onSubmit={saveCredential}
      />

      <ConfirmDialog
        open={pendingRemove !== null}
        nested
        tone="danger"
        busy={removing}
        busyLabel={t("settings.models.credential.removing")}
        title={t("settings.models.credential.removeConfirm.title")}
        confirmLabel={t("common.remove")}
        message={
          pendingRemove
            ? t(
                pendingRemove.origin === "pi"
                  ? "settings.models.credential.removeConfirm.inherited"
                  : "settings.models.credential.removeConfirm.message",
                { name: pendingRemove.name },
              )
            : ""
        }
        onConfirm={() => {
          if (pendingRemove) void removeCredential(pendingRemove);
        }}
        onCancel={() => setPendingRemove(null)}
      />
    </div>
  );
}
