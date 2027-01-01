import { type BrowserWindow, ipcMain } from "electron";
import type { ContinuousVoiceBatch } from "../../shared/continuousVoice";
import { DICTATION_IPC as IPC } from "../../shared/dictation";
import { envelopeAsync } from "../ipc/envelope";
import { getMainWindow } from "../window/createMainWindow";
import type { DictationController } from "./dictation";
import { getVoiceHost } from "./voiceHost";

/** App-local dictation also works in settings and before any session Runtime exists. */
export function registerDictationIpc(
  getWindow: () => BrowserWindow | null = getMainWindow,
  controller: () => DictationController = () => getVoiceHost().dictation,
): void {
  const id = (value: unknown): string => {
    if (typeof value !== "string" || !value || value.length > 128)
      throw new Error("VOICE_IDENTITY");
    return value;
  };
  const handle = (
    channel: string,
    action: (owner: number, request: unknown) => Promise<unknown>,
  ) => {
    ipcMain.handle(channel, (event, request: unknown) => {
      const win = getWindow();
      if (
        !win ||
        win.isDestroyed() ||
        event.sender !== win.webContents ||
        event.senderFrame !== win.webContents.mainFrame
      )
        return { ok: false, error: "UNTRUSTED_SENDER" };
      return envelopeAsync(() => action(event.sender.id, request));
    });
  };
  handle(IPC.start, async (owner) => {
    const win = getWindow();
    if (!win?.isVisible() || win.isMinimized()) throw new Error("VOICE_CAPTURE_LOST");
    return controller().start(owner);
  });
  handle(IPC.batch, (owner, value) => {
    if (!value || typeof value !== "object" || !("id" in value)) throw new Error("VOICE_AUDIO");
    id(value.id);
    return controller().batch(owner, value as ContinuousVoiceBatch);
  });
  handle(IPC.finish, (owner, value) => controller().finish(owner, id(value)));
  handle(IPC.cancel, (owner, value) => controller().cancel(owner, id(value)));
}
