import { type BrowserWindow, ipcMain } from "electron";
import type { ContinuousVoiceBatch } from "../../shared/continuousVoice";
import { isVoiceModelId, VOICE_IPC, type VoiceReleaseRequest } from "../../shared/voice";
import { envelopeAsync } from "../ipc/envelope";
import { getMainWindow } from "../window/createMainWindow";
import type { DesktopVoiceController } from "./desktopVoice";
import type { DictationController } from "./dictation";
import { registerDictationIpc } from "./dictationIpc";
import { getVoiceHost } from "./voiceHost";

export function registerVoiceIpc(
  getWindow: () => BrowserWindow | null = getMainWindow,
  getDesktop?: () => DesktopVoiceController,
  getDictation?: () => DictationController,
): void {
  registerDictationIpc(getWindow, getDictation);
  const { service, models } = getVoiceHost();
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
  handle(VOICE_IPC.snapshot, async () => models.snapshot());
  handle(VOICE_IPC.install, async (_owner, id) => {
    if (!isVoiceModelId(id)) throw new Error("VOICE_MODEL");
    return service.install(id);
  });
  handle(VOICE_IPC.remove, async (_owner, id) => {
    if (!isVoiceModelId(id)) throw new Error("VOICE_MODEL");
    return service.remove(id);
  });
  handle(VOICE_IPC.cancelDownload, async () => models.cancelDownload());
  handle(VOICE_IPC.begin, async (owner) => service.begin(owner));
  handle(VOICE_IPC.cancel, async (owner, id) => {
    if (typeof id !== "string" || id.length > 128) throw new Error("VOICE_CANCELLED");
    await service.cancel(owner, id);
  });
  handle(VOICE_IPC.transcribe, async (owner, value) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("id" in value) ||
      typeof value.id !== "string" ||
      value.id.length > 128 ||
      !("audio" in value)
    )
      throw new Error("VOICE_AUDIO");
    const request = value as VoiceReleaseRequest;
    return service.transcribe(owner, request.id, request.audio);
  });
  const desktop = async () =>
    getDesktop
      ? getDesktop()
      : (await import("../computer/computerHost.js")).getComputerHost().voice;
  const clipId = (value: unknown): string => {
    if (typeof value !== "string" || !value || value.length > 128)
      throw new Error("VOICE_CANCELLED");
    return value;
  };
  handle(VOICE_IPC.desktopReady, async (owner) => (await desktop()).ready(owner));
  handle(VOICE_IPC.desktopStarted, async (owner, id) =>
    (await desktop()).started(owner, clipId(id)),
  );
  handle(VOICE_IPC.desktopCancel, async (owner, id) =>
    (await desktop()).cancelFor(owner, clipId(id)),
  );
  handle(VOICE_IPC.desktopAcknowledge, async (_owner, id) =>
    (await desktop()).acknowledge(clipId(id)),
  );
  handle(VOICE_IPC.desktopBatch, async (owner, value) => {
    if (!value || typeof value !== "object" || !("id" in value)) throw new Error("VOICE_AUDIO");
    clipId(value.id);
    await (await desktop()).batch(owner, value as ContinuousVoiceBatch);
  });
  handle(VOICE_IPC.desktopRelease, async (owner, id) =>
    (await desktop()).transcribe(owner, clipId(id)),
  );
}
