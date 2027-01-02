import { ipcMain } from "electron";
import type { SessionId } from "../../shared/contribution";
import {
  NATIVE_SERVICE_IPC,
  type NativeServiceCall,
  type TelegramRequest,
} from "../../shared/nativeServices";
import { envelopeAsync } from "../ipc/envelope";
import { getSessionProcessToken } from "../session/piSession";
import { revokeSessionComputerInput } from "../session/sessionActivity";
import { subscribeProjectCatalog } from "../settings/projectCatalogEvents";
import { getSettings, subscribeNativeCatalogSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { newApiApplicationService } from "./newapi/applicationService";
import { telegramService } from "./telegramService";

export async function sessionServiceCall(id: SessionId, child: object, call: NativeServiceCall) {
  if (getSessionProcessToken(id) !== child) throw new Error("Session ended");
  if (call.service === "computer") {
    if (call.request.action === "cancel")
      revokeSessionComputerInput(id, child, call.request.inputId);
    return {
      service: "computer" as const,
      value: await (await import("../computer/computerHost.js"))
        .getComputerHost()
        .broker.run(id, child, call.request),
    };
  }
  if (call.service === "newapi") {
    if (!getSettings().nativeFeatures.newapi) throw new Error("NewAPI disabled");
    return {
      service: "newapi" as const,
      value: await newApiApplicationService().run(call.request),
    };
  }
  if (call.service !== "telegram") throw new Error("Unknown service");
  await telegramService.session(id, child, call.action, call.profile);
  return null;
}
function trusted(event: Electron.IpcMainInvokeEvent) {
  const win = getMainWindow();
  if (
    !win ||
    win.isDestroyed() ||
    event.sender !== win.webContents ||
    event.senderFrame !== win.webContents.mainFrame
  )
    throw new Error("Invalid caller");
}
export function registerNativeServices() {
  ipcMain.handle(NATIVE_SERVICE_IPC.telegram, (event, req: TelegramRequest) =>
    envelopeAsync(async () => {
      trusted(event);
      try {
        return await telegramService.request(req);
      } catch {
        throw new Error("Telegram unavailable");
      }
    }),
  );
  let enabled = getSettings().nativeFeatures.telegram;
  subscribeNativeCatalogSettings(() => {
    const next = getSettings().nativeFeatures.telegram;
    if (next === enabled) return;
    enabled = next;
    if (next) void telegramService.restore().catch(() => {});
    else telegramService.reconcile();
  });
  subscribeProjectCatalog(() => telegramService.reconcile());
}
