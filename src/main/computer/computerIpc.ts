import { ipcMain } from "electron";
import { isComputerGuideDecision } from "../../shared/computer/guideRequest";
import { COMPUTER_IPC } from "../../shared/computer/tasks";
import { envelopeAsync } from "../ipc/envelope";
import { getMainWindow } from "../window/createMainWindow";
import { getComputerHost } from "./computerHost";

function session(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 128)
    throw new Error("COMPUTER_SESSION");
  return value;
}
export function registerComputerIpc(): void {
  const handle = (channel: string, action: (request: unknown) => Promise<unknown>) => {
    ipcMain.handle(channel, (event, request: unknown) =>
      envelopeAsync(async () => {
        const win = getMainWindow();
        if (
          !win ||
          win.isDestroyed() ||
          event.sender !== win.webContents ||
          event.senderFrame !== win.webContents.mainFrame
        )
          throw new Error("UNTRUSTED_SENDER");
        return action(request);
      }),
    );
  };
  handle(COMPUTER_IPC.choices, async (id) => getComputerHost().broker.choices(session(id)));
  handle(COMPUTER_IPC.guideSnapshot, async (id) =>
    getComputerHost().broker.guideRequests.snapshot(session(id)),
  );
  handle(COMPUTER_IPC.guideDecide, async (value) => {
    if (!isComputerGuideDecision(value)) throw new Error("COMPUTER_GUIDE_REQUEST");
    await getComputerHost().broker.guideRequests.decide(value);
  });
  handle(COMPUTER_IPC.snapshot, async (id) => getComputerHost().broker.snapshot(session(id)));
  handle(COMPUTER_IPC.stop, async (id) => getComputerHost().broker.stop(session(id)));
  handle(COMPUTER_IPC.begin, async (value) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("consent" in value) ||
      value.consent !== true ||
      !("choiceId" in value) ||
      typeof value.choiceId !== "string" ||
      value.choiceId.length > 64 ||
      !("sessionId" in value)
    )
      throw new Error("COMPUTER_CONSENT");
    const technique = "technique" in value ? value.technique : undefined;
    const permission = "permission" in value ? value.permission : undefined;
    if (
      (technique !== "foreground" && technique !== "background") ||
      (permission !== "read" && permission !== "write") ||
      "mode" in value
    )
      throw new Error("COMPUTER_MODE");
    return getComputerHost().broker.begin(
      session(value.sessionId),
      value.choiceId,
      technique,
      permission,
    );
  });
  handle(COMPUTER_IPC.confirm, async (value) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("sessionId" in value) ||
      !("confirmationId" in value) ||
      typeof value.confirmationId !== "string" ||
      value.confirmationId.length > 64 ||
      !("approve" in value) ||
      typeof value.approve !== "boolean"
    )
      throw new Error("COMPUTER_CONFIRMATION");
    await getComputerHost().broker.confirm(
      session(value.sessionId),
      value.confirmationId,
      value.approve,
    );
  });
}
