import { join } from "node:path";
import { ipcMain } from "electron";
import type { SessionId } from "../../shared/contribution";
import {
  NATIVE_SERVICE_IPC,
  type NativeServiceCall,
  type SkillsRequest,
  type TelegramRequest,
} from "../../shared/nativeServices";
import { envelopeAsync } from "../ipc/envelope";
import { getPiAgentDir } from "../session/piInfo";
import { getSessionProcessToken } from "../session/piSession";
import { markExtensionStale } from "../session/runtimeCoordinator";
import { revokeSessionComputerInput } from "../session/sessionActivity";
import { subscribeProjectCatalog } from "../settings/projectCatalogEvents";
import { getSettings, subscribeNativeCatalogSettings } from "../settings/settings";
import { getMainWindow } from "../window/createMainWindow";
import { listLocalResourceDirs } from "./localResources";
import { newApiApplicationService } from "./newapi/applicationService";
import { SkillService } from "./skills/service";
import { telegramService } from "./telegramService";

let skills: SkillService | undefined;
function manager() {
  if (!getSettings().nativeFeatures.skills) throw new Error("Skill management disabled");
  const agentDir = getPiAgentDir();
  skills ??= new SkillService(
    {
      agentDir,
      packageRoot: join(__dirname, "../../../assets/native-tools"),
      extensionVersion: "0.1.0",
    },
    () =>
      listLocalResourceDirs(agentDir, null)
        .filter((d) => d.kind === "skills" || d.kind === "sharedSkills")
        .flatMap((d) => d.items.map((item) => ({ name: `skill:${item.name}`, path: item.path }))),
    markExtensionStale,
  );
  return skills;
}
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
  if (call.service === "skills") return manager().run(call.request, call.loaded);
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
  ipcMain.handle(NATIVE_SERVICE_IPC.skills, (event, req: SkillsRequest) =>
    envelopeAsync(async () => {
      trusted(event);
      return manager().run(req);
    }),
  );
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
