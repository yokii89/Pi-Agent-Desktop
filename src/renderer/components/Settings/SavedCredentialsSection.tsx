import { Lightning, PencilSimple, Trash } from "@phosphor-icons/react";
import type { PiAuthProviderStatus, PiAuthSnapshot } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { fsService } from "../../services/fsService";
import { AiProviderLogo } from "../AiIcons/AiProviderLogo";
import { Button } from "../ui/Button";
import { SettingsSection } from "./SettingRow";
import styles from "./Settings.module.css";

interface SavedCredentialsSectionProps {
  auth: PiAuthSnapshot | null;
  onCreate: () => void;
  onActivate: (credential: PiAuthProviderStatus) => void;
  onEdit: (credential: PiAuthProviderStatus) => void;
  onRemove: (credential: PiAuthProviderStatus) => void;
}

/** 凭证列表只展示脱敏摘要，不读取密钥明文。 */
export function SavedCredentialsSection({
  auth,
  onCreate,
  onActivate,
  onEdit,
  onRemove,
}: SavedCredentialsSectionProps) {
  const t = useT();

  return (
    <SettingsSection title={t("settings.models.group.credentials")}>
      <div className={styles.authSectionBar}>
        <p className={styles.authHint}>
          {t("settings.models.credentials.hintBefore")} <code>~/.pi/agent/auth.json</code>
          {t("settings.models.credentials.hintAfter")}
        </p>
        <Button onClick={onCreate}>{t("settings.models.credential.create")}</Button>
      </div>

      {auth && auth.providers.length > 0 ? (
        <div className={styles.authList}>
          {auth.providers.map((credential) => (
            <div
              key={credential.id}
              className={[styles.authRow, credential.active ? styles.authRowActive : ""]
                .join(" ")
                .trim()}
            >
              <AiProviderLogo providerId={credential.provider} size={22} />
              <div className={styles.authRowMain}>
                <div className={styles.authIdLine}>
                  <span className={styles.authId}>{credential.name}</span>
                  {credential.active && (
                    <span className={styles.authActiveBadge}>
                      {t("settings.models.credential.activeBadge")}
                    </span>
                  )}
                  {credential.origin === "pi" && (
                    <span className={styles.authOriginBadge}>
                      {t("settings.models.credential.originPiBadge")}
                    </span>
                  )}
                  {credential.sourceMissing && (
                    <span className={styles.authMissingBadge}>
                      {t("settings.models.credential.sourceMissingBadge")}
                    </span>
                  )}
                  {credential.expired && (
                    <span className={styles.authExpiredBadge}>
                      {t("settings.models.credential.expired")}
                    </span>
                  )}
                </div>
                <span className={styles.authMeta}>
                  {credential.provider}
                  {credential.canRevealApiKey || credential.kind === "api_key"
                    ? " · API Key"
                    : credential.kind === "oauth"
                      ? " · OAuth"
                      : ""}
                  {credential.maskedCredential ? ` · ${credential.maskedCredential}` : ""}
                  {credential.baseUrl ? ` · ${credential.baseUrl}` : ""}
                  {credential.api ? ` · ${credential.api}` : ""}
                  {credential.preferredModel
                    ? ` · ${t("settings.models.credential.preferred", {
                        model: credential.preferredModel,
                      })}`
                    : ""}
                </span>
              </div>
              <div className={styles.authActions}>
                {!credential.active && (
                  <Button
                    className={styles.authIconBtn}
                    disabled={credential.sourceMissing}
                    title={t("settings.models.credential.activate")}
                    aria-label={t("settings.models.credential.activate")}
                    onClick={() => onActivate(credential)}
                  >
                    <Lightning size={16} weight="regular" />
                  </Button>
                )}
                {credential.origin !== "pi" && (
                  <Button
                    className={styles.authIconBtn}
                    title={t("settings.models.credential.edit")}
                    aria-label={t("settings.models.credential.edit")}
                    onClick={() => onEdit(credential)}
                  >
                    <PencilSimple size={16} weight="regular" />
                  </Button>
                )}
                <Button
                  className={styles.authIconBtn}
                  variant="danger"
                  title={t("common.remove")}
                  aria-label={t("common.remove")}
                  onClick={() => onRemove(credential)}
                >
                  <Trash size={16} weight="regular" />
                </Button>
              </div>
            </div>
          ))}
        </div>
      ) : (
        <p className={styles.modelEmpty}>{t("settings.models.credential.empty")}</p>
      )}

      {auth?.file && (
        <p className={styles.authFilePath}>
          {t("settings.models.credential.registry", { path: auth.file })}
          <Button className={styles.authOpenBtn} onClick={() => void fsService.openPath(auth.file)}>
            {t("common.open")}
          </Button>
        </p>
      )}
    </SettingsSection>
  );
}
