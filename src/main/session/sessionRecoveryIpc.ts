import { ipcMain } from "electron";
import {
  type IpcResult,
  type RecoveredSession,
  SESSION_IPC,
  type SessionRecoverySource,
} from "../../shared/ipc";
import { envelopeAsync } from "../ipc/envelope";
import { assertHistorySender } from "./historySearchIpc";
import { reassertActiveCredential } from "./piCredentials";
import { applyDefaultModelToSession } from "./piSession";
import { checkRecovery, recoverSession } from "./sessionRecovery";

/** 仅用于本机历史恢复。手机仍只按原有授权从所属项目目录读取已保存的会话。 */
export function registerSessionRecoveryIpc(): void {
  ipcMain.handle(
    SESSION_IPC.checkRecovery,
    (event, file: unknown): Promise<IpcResult<SessionRecoverySource | null>> =>
      envelopeAsync(() => {
        assertHistorySender(event);
        return checkRecovery(file);
      }),
  );
  ipcMain.handle(
    SESSION_IPC.recover,
    (event, request: unknown): Promise<IpcResult<RecoveredSession>> =>
      envelopeAsync(async () => {
        assertHistorySender(event);
        const result = await recoverSession(request);
        await applyDefaultModelToSession(result.runtimeId, { retries: 4, delayMs: 300 });
        reassertActiveCredential();
        return result;
      }),
  );
}
