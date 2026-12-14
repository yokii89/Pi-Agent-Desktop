import { Check } from "@phosphor-icons/react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import type { PiModelOption } from "../../../shared/ipc";
import { useT } from "../../hooks/useT";
import { modelDisplayLabel, modelIdentity, searchModels } from "../../utils/modelOptions";
import { AiModelIcon } from "../AiIcons/AiModelIcon";
import { OptionList, type OptionListHandle, type OptionRow } from "../ui/OptionList";
import styles from "./ModelPicker.module.css";

interface ModelPickerProps {
  models: readonly PiModelOption[];
  selectedIdentity: string | null;
  onSelect: (model: PiModelOption) => void;
  onClear?: () => void;
  close: () => void;
  empty?: string;
}

/** 三个模型入口共用浮层内容。查询随 Popover 卸载清空，不影响下一次选择。 */
export function ModelPicker({
  models,
  selectedIdentity,
  onSelect,
  onClear,
  close,
  empty,
}: ModelPickerProps) {
  const t = useT();
  const [query, setQuery] = useState("");
  const input = useRef<HTMLInputElement>(null);
  const list = useRef<OptionListHandle>(null);
  useLayoutEffect(() => input.current?.focus({ preventScroll: true }), []);
  const visible = useMemo(() => searchModels(models, query), [models, query]);
  const canClear = onClear && !query.trim();
  const rows = useMemo(() => {
    const result = visible.map<OptionRow>((model) => {
      const identity = modelIdentity(model.provider, model.modelId);
      const selected = identity !== null && selectedIdentity === identity;
      const label = modelDisplayLabel(model);
      return {
        key: identity ?? model.modelId,
        title: `${label} (${model.provider}/${model.modelId})`,
        selected,
        node: (
          <>
            <AiModelIcon provider={model.provider} modelId={model.modelId} size={16} />
            <span className={styles.name}>{model.label}</span>
            {model.sourceLabel && <span className={styles.source}>{model.sourceLabel}</span>}
            {selected && <Check size={16} weight="regular" />}
          </>
        ),
      };
    });
    if (canClear)
      result.unshift({
        key: "__none",
        selected: selectedIdentity === null,
        node: t("settings.models.credential.modelNone"),
      });
    return result;
  }, [visible, selectedIdentity, canClear, t]);

  const choose = (index: number) => {
    const model = visible[canClear ? index - 1 : index];
    if (model) onSelect(model);
    else if (canClear && index === 0) onClear();
    else return;
    close();
  };
  const placeholder = t("settings.models.overrides.searchPlaceholder");
  return (
    <div className={styles.picker}>
      <input
        ref={input}
        className={styles.search}
        value={query}
        aria-label={placeholder}
        placeholder={placeholder}
        autoComplete="off"
        onChange={(event) => setQuery(event.target.value)}
        onKeyDown={(event) => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === "ArrowDown" || event.key === "ArrowUp") {
            event.preventDefault();
            list.current?.toEdge(event.key === "ArrowDown" ? "first" : "last");
          } else if (event.key === "Enter") {
            event.preventDefault();
            if (query.trim()) choose(0);
            else
              list.current?.focusRow(
                Math.max(
                  0,
                  rows.findIndex((row) => row.selected),
                ),
              );
          } else if (event.key === "Tab") close();
        }}
      />
      {rows.length ? (
        <OptionList
          key={query}
          ref={list}
          className={styles.list}
          rows={rows}
          role="listbox"
          ariaLabel={placeholder}
          onSelect={choose}
          onKeyDown={(event) => {
            if (event.key === "Tab") close();
            if (event.key !== "ArrowUp" && event.key !== "ArrowDown") return;
            event.preventDefault();
            if (event.key === "ArrowUp" && event.currentTarget.dataset.glideIndex === "0")
              input.current?.focus();
            else list.current?.moveCursor(event.key === "ArrowUp" ? -1 : 1);
          }}
        />
      ) : (
        <div className={styles.empty} data-selectable-text role="status">
          {models.length ? t("settings.models.overrides.noMatch") : empty}
        </div>
      )}
    </div>
  );
}
