import { type BrowserWindow, ipcMain } from "electron";
import {
  type ContinuousVoiceAction,
  type ContinuousVoiceBatch,
  CONTINUOUS_VOICE_IPC as IPC,
} from "../../shared/continuousVoice";
import { envelopeAsync } from "../ipc/envelope";
import { getMainWindow } from "../window/createMainWindow";
import type { ContinuousVoiceController } from "./continuousVoice";
import { getContinuousVoiceHost } from "./continuousVoiceHost";

/** Only the local main frame can edit or explicitly send an existing host-owned transcript. */
export function registerContinuousVoiceIpc(
  getWindow: () => BrowserWindow | null = getMainWindow,
  controller: () => ContinuousVoiceController = () => getContinuousVoiceHost().controller,
): void {
  const id = (value: unknown): string => {
    if (typeof value !== "string" || !value || value.length > 128)
      throw new Error("VOICE_IDENTITY");
    return value;
  };
  const handle = (channel: string, action: (owner: number, value: unknown) => unknown) => {
    ipcMain.handle(channel, (event, value: unknown) => {
      const win = getWindow();
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        return { ok: false, error: "UNTRUSTED_SENDER" };
      return envelopeAsync(async () => action(event.sender.id, value));
    });
  };
  handle(IPC.snapshot, () => controller().snapshot());
  handle(IPC.start, (owner, value) => controller().start(owner, id(value)));
  handle(IPC.close, (owner, value) => controller().closeFor(owner, id(value)));
  handle(IPC.finish, (owner, value) => controller().finishFor(owner, id(value)));
  handle(IPC.stop, (owner, value) => {
    if (typeof value === "string") return controller().stopFor(owner, id(value));
    if (
      !value ||
      typeof value !== "object" ||
      !("id" in value) ||
      !("error" in value) ||
      !["VOICE_MICROPHONE", "VOICE_BACKPRESSURE"].includes(String(value.error))
    )
      throw new Error("VOICE_IDENTITY");
    return controller().stopFor(owner, id(value.id), String(value.error));
  });
  handle(IPC.batch, (owner, value) => {
    if (!value || typeof value !== "object" || !("id" in value)) throw new Error("VOICE_AUDIO");
    id(value.id);
    return controller().batch(owner, value as ContinuousVoiceBatch);
  });
  handle(IPC.action, (_owner, value) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("id" in value) ||
      !("action" in value) ||
      !["save", "acknowledge", "discard", "interrupt", "send", "edit"].includes(
        String(value.action),
      )
    )
      throw new Error("VOICE_IDENTITY");
    const text = "text" in value ? value.text : undefined;
    if (
      text !== undefined &&
      (typeof text !== "string" ||
        !["edit", "save", "send", "interrupt"].includes(String(value.action)))
    )
      throw new Error("VOICE_RESPONSE");
    return controller().action(
      id(value.id),
      value.action as ContinuousVoiceAction,
      text as string | undefined,
    );
  });
}
