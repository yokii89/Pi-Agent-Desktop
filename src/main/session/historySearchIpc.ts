import { type IpcMainInvokeEvent, ipcMain, type WebContents } from "electron";
import type { HistoryMessageLocation, HistorySearchResult } from "../../shared/historySearch";
import { type IpcResult, SESSION_IPC } from "../../shared/ipc";
import { envelopeAsync } from "../ipc/envelope";
import { getMainWindow } from "../window/createMainWindow";
import {
  locateHistoryMessage,
  requireHistoryMessageTarget,
  requireHistorySearchRequest,
  searchHistory,
} from "./historySearch";

/** 历史查询与恢复都只允许桌面主窗口的顶层文档。 */
export function assertHistorySender(event: IpcMainInvokeEvent): void {
  const window = getMainWindow();
  if (
    !window ||
    window.isDestroyed() ||
    event.sender !== window.webContents ||
    event.senderFrame !== window.webContents.mainFrame
  )
    throw new Error("UNTRUSTED_SENDER");
}

/** Saved-history endpoints are read-only, restricted to the main window's top frame. */
export function registerHistorySearchIpc(): void {
  const searches = new WeakMap<WebContents, AbortController>();
  const lookups = new WeakMap<WebContents, AbortController>();
  const cancel = (operations: WeakMap<WebContents, AbortController>, sender: WebContents) => {
    operations.get(sender)?.abort();
    operations.delete(sender);
  };
  ipcMain.handle(
    SESSION_IPC.searchHistory,
    (event, raw: unknown): Promise<IpcResult<HistorySearchResult>> =>
      envelopeAsync(async () => {
        assertHistorySender(event);
        const request = requireHistorySearchRequest(raw);
        searches.get(event.sender)?.abort();
        const controller = new AbortController();
        searches.set(event.sender, controller);
        const abort = () => {
          cancel(searches, event.sender);
          cancel(lookups, event.sender);
        };
        event.sender.once("destroyed", abort);
        try {
          return await searchHistory(request, controller.signal);
        } finally {
          event.sender.removeListener("destroyed", abort);
          if (searches.get(event.sender) === controller) searches.delete(event.sender);
        }
      }),
  );
  ipcMain.handle(
    SESSION_IPC.locateHistoryMessage,
    (event, raw: unknown): Promise<IpcResult<HistoryMessageLocation | null>> =>
      envelopeAsync(async () => {
        assertHistorySender(event);
        lookups.get(event.sender)?.abort();
        const controller = new AbortController();
        lookups.set(event.sender, controller);
        const abort = () => controller.abort();
        event.sender.once("destroyed", abort);
        try {
          return await locateHistoryMessage(requireHistoryMessageTarget(raw), controller.signal);
        } finally {
          event.sender.removeListener("destroyed", abort);
          if (lookups.get(event.sender) === controller) lookups.delete(event.sender);
        }
      }),
  );
  ipcMain.handle(
    SESSION_IPC.cancelHistorySearch,
    (event): Promise<IpcResult<null>> =>
      envelopeAsync(async () => {
        assertHistorySender(event);
        cancel(searches, event.sender);
        return null;
      }),
  );
  ipcMain.handle(
    SESSION_IPC.cancelHistoryLocate,
    (event): Promise<IpcResult<null>> =>
      envelopeAsync(async () => {
        assertHistorySender(event);
        cancel(lookups, event.sender);
        return null;
      }),
  );
}
