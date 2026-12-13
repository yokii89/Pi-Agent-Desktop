import { Check, X } from "@phosphor-icons/react";
import { type CSSProperties, useId, useRef, useState } from "react";
import {
  type ProjectFolderIcon as FolderIcon,
  PROJECT_FOLDER_COLORS,
  PROJECT_FOLDER_ICONS,
  PROJECT_FOLDER_NAME_MAX_LENGTH,
  type ProjectFolder,
  type ProjectFolderColor,
} from "../../../shared/projectFolders";
import { useT } from "../../hooks/useT";
import { Button } from "../ui/Button";
import { IconButton } from "../ui/IconButton";
import { Modal } from "../ui/Modal";
import styles from "./ProjectFolderDialog.module.css";
import { PROJECT_FOLDER_COLOR_VALUES, ProjectFolderIcon } from "./ProjectFolderIcon";

interface ProjectFolderDialogProps {
  folder?: ProjectFolder;
  onSave: (draft: Pick<ProjectFolder, "name" | "icon" | "color">) => void;
  onClose: () => void;
}

/** Mount with a new key when switching the folder being edited. */
export function ProjectFolderDialog({ folder, onSave, onClose }: ProjectFolderDialogProps) {
  const t = useT();
  const id = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const composing = useRef(false);
  const [name, setName] = useState(folder?.name ?? "");
  const [icon, setIcon] = useState<FolderIcon>(folder?.icon ?? "folder");
  const [color, setColor] = useState<ProjectFolderColor>(folder?.color ?? "default");
  const title = t(folder ? "sidenav.folders.edit" : "sidenav.folders.create");
  const trimmedName = name.trim();

  return (
    <Modal
      open
      onClose={onClose}
      initialFocusRef={inputRef}
      ariaLabel={title}
      panelClassName={styles.panel}
    >
      <form
        className={styles.form}
        onSubmit={(event) => {
          event.preventDefault();
          if (composing.current || !trimmedName) return;
          onSave({ name: trimmedName, icon, color });
        }}
      >
        <div className={styles.header}>
          <h2 className={styles.title}>{title}</h2>
          <IconButton title={t("common.close")} onClick={onClose}>
            <X size={20} weight="regular" />
          </IconButton>
        </div>
        <div className={styles.body}>
          <p id={`${id}-description`} className={styles.description} data-selectable-text>
            {t("sidenav.folders.description")}
          </p>
          <div className={styles.preview} data-selectable-text>
            <ProjectFolderIcon icon={icon} color={color} size={24} />
            <span className={styles.previewName}>
              {trimmedName || t("sidenav.folders.namePlaceholder")}
            </span>
          </div>
          <div className={styles.field}>
            <label htmlFor={`${id}-name`} className={styles.label}>
              {t("sidenav.folders.name")}
            </label>
            <input
              ref={inputRef}
              id={`${id}-name`}
              className={styles.input}
              value={name}
              required
              maxLength={PROJECT_FOLDER_NAME_MAX_LENGTH}
              placeholder={t("sidenav.folders.namePlaceholder")}
              aria-describedby={`${id}-description`}
              onChange={(event) => setName(event.target.value)}
              onCompositionStart={() => {
                composing.current = true;
              }}
              onCompositionEnd={() => {
                composing.current = false;
              }}
              onKeyDown={(event) => {
                // Some IMEs report their final Enter with keyCode 229 after composition ends.
                if (
                  event.key === "Enter" &&
                  (composing.current || event.nativeEvent.isComposing || event.keyCode === 229)
                ) {
                  event.preventDefault();
                }
              }}
            />
          </div>
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>{t("sidenav.folders.icon")}</legend>
            <div className={styles.iconGrid}>
              {PROJECT_FOLDER_ICONS.map((value) => (
                <IconButton
                  key={value}
                  title={t(`sidenav.folders.icons.${value}`)}
                  aria-pressed={icon === value}
                  className={styles.choice}
                  onClick={() => setIcon(value)}
                >
                  <ProjectFolderIcon icon={value} color={color} size={20} />
                </IconButton>
              ))}
            </div>
          </fieldset>
          <fieldset className={styles.fieldset}>
            <legend className={styles.legend}>{t("sidenav.folders.color")}</legend>
            <div className={styles.colorGrid}>
              {PROJECT_FOLDER_COLORS.map((value) => (
                <IconButton
                  key={value}
                  title={t(`sidenav.folders.colors.${value}`)}
                  aria-pressed={color === value}
                  className={styles.choice}
                  style={
                    { "--folder-swatch-color": PROJECT_FOLDER_COLOR_VALUES[value] } as CSSProperties
                  }
                  onClick={() => setColor(value)}
                >
                  <span className={styles.swatch} aria-hidden="true">
                    {color === value && <Check size={16} weight="regular" />}
                  </span>
                </IconButton>
              ))}
            </div>
          </fieldset>
        </div>
        <div className={styles.footer}>
          <Button onClick={onClose}>{t("common.cancel")}</Button>
          <Button type="submit" variant="primary" disabled={!trimmedName}>
            {t("common.save")}
          </Button>
        </div>
      </form>
    </Modal>
  );
}
