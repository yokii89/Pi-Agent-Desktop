import type { BrowserWindow } from "electron";
import { getVoiceHost } from "./voiceHost";

/** A short-lived capture grants only the main window microphone; frames and embedded sites cannot inherit it. */
export function installVoicePermissions(win: BrowserWindow): void {
  const { service, dictation } = getVoiceHost();
  const contents = win.webContents;
  const owner = contents.id;
  const recording = () => !win.isDestroyed() && win.isVisible() && service.recordingFor(owner);
  contents.session.setPermissionCheckHandler(
    (sender, permission, _origin, details) =>
      sender === contents &&
      permission === "media" &&
      details.isMainFrame &&
      details.requestingUrl === contents.getURL() &&
      details.mediaType === "audio" &&
      recording(),
  );
  contents.session.setPermissionRequestHandler((sender, permission, callback, details) =>
    callback(
      sender === contents &&
        permission === "media" &&
        details.isMainFrame &&
        details.requestingUrl === contents.getURL() &&
        "mediaTypes" in details &&
        details.mediaTypes?.length === 1 &&
        details.mediaTypes[0] === "audio" &&
        recording(),
    ),
  );
  const cancel = () => {
    void service.cancel(owner).catch(() => {});
    void dictation.cancel(owner).catch(() => {});
  };
  contents.on("did-start-navigation", (_event, _url, inPlace, mainFrame) => {
    if (!inPlace && mainFrame) cancel();
  });
  contents.on("render-process-gone", cancel);
  contents.once("destroyed", cancel);
  win.on("hide", cancel);
  win.on("minimize", cancel);
}
