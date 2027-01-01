import { X } from "@phosphor-icons/react";
import { useEffect, useRef, useState } from "react";
import type { ContinuousVoiceAction, ContinuousVoiceItem } from "../../../shared/continuousVoice";
import { VOICE_LIMITS } from "../../../shared/voice";
import { useT } from "../../hooks/useT";
import { continuousVoiceService as service } from "../../services/continuousVoiceService";
import { voiceErrorText } from "../../services/voiceService";
import { Button } from "../ui/Button";
import styles from "./ContinuousVoiceInput.module.css";

/** An editable supplement stays with its host-owned item, including after microphone closure. */
export function VoiceTranscriptItem({
  item,
  onError,
}: {
  item: ContinuousVoiceItem;
  onError: (error: unknown) => void;
}) {
  const t = useT();
  const [text, setText] = useState(item.text);
  const latest = useRef(text);
  const persisted = useRef(item.text);
  const requested = useRef(item.text);
  const edited = useRef(false);
  useEffect(() => {
    // Echoes can lag several local saves, so only untouched editors follow host text.
    if (!edited.current) {
      latest.current = item.text;
      requested.current = item.text;
      setText(item.text);
    }
    persisted.current = item.text;
  }, [item.text]);
  const run = (action: ContinuousVoiceAction, editedText?: string) => {
    if (editedText !== undefined) requested.current = editedText;
    void service.action(item.id, action, editedText).catch(onError);
  };
  useEffect(
    () => () => {
      // Navigation can unmount a focused editor without dispatching blur.
      if (latest.current !== persisted.current || latest.current !== requested.current)
        void service.action(item.id, "edit", latest.current).catch(() => {});
    },
    [item.id],
  );
  const waiting = item.destination === "waiting";
  return (
    <li className={styles.item}>
      {waiting ? (
        <textarea
          className={styles.editor}
          aria-label={t("voice.continuous.edit")}
          value={text}
          maxLength={Math.max(
            VOICE_LIMITS.textCharacters,
            item.text.length + VOICE_LIMITS.textCharacters,
          )}
          rows={2}
          onChange={(event) => {
            // Reverting to an older value is still a local edit while its save is in flight.
            edited.current = true;
            latest.current = event.target.value;
            setText(event.target.value);
          }}
          onBlur={() => {
            if (text !== persisted.current || text !== requested.current) run("edit", text);
          }}
        />
      ) : (
        <p className={styles.text}>{item.text}</p>
      )}
      <span className={styles.note}>
        {t(
          waiting && item.canSend
            ? "voice.continuous.readyToSend"
            : `voice.continuous.destination.${item.destination}`,
        )}
      </span>
      {item.error && (
        <span className={styles.note} role="status">
          {voiceErrorText(t, item.error)}
        </span>
      )}
      <div className={styles.actions}>
        {waiting && (
          <>
            <Button
              variant="primary"
              disabled={!text.trim() || !(item.canSend || item.canInterrupt)}
              onClick={() => run(item.canSend ? "send" : "interrupt", text)}
            >
              {t(item.canInterrupt ? "voice.continuous.interrupt" : "voice.continuous.send")}
            </Button>
            <Button disabled={!text.trim()} onClick={() => run("save", text)}>
              {t("voice.continuous.save")}
            </Button>
          </>
        )}
        <button
          type="button"
          className={styles.icon}
          disabled={item.destination === "sending"}
          title={t("voice.continuous.discard")}
          aria-label={t("voice.continuous.discard")}
          onClick={() => run("discard")}
        >
          <X size={16} weight="regular" />
        </button>
      </div>
    </li>
  );
}
