import { ipcMain } from "electron";
import { COMPUTER_IPC } from "../../shared/computer/tasks";
import { envelopeAsync } from "../ipc/envelope";
import { interruptSession } from "../session/piSession";
import { getMainWindow } from "../window/createMainWindow";
import { getComputerHost } from "./computerHost";

function session(value: unknown): string {
  if (typeof value !== "string" || !value || value.length > 128)
    throw new Error("COMPUTER_SESSION");
  return value;
}
function currentTask(value: unknown): string {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value) ||
    !("sessionId" in value) ||
    !("taskId" in value) ||
    typeof value.taskId !== "string" ||
    !value.taskId ||
    value.taskId.length > 64 ||
    Object.keys(value).some((key) => key !== "sessionId" && key !== "taskId")
  )
    throw new Error("COMPUTER_AUTHORITY");
  const sessionId = session(value.sessionId);
  const active = getComputerHost().broker.active();
  if (!active || active.sessionId !== sessionId || active.id !== value.taskId)
    throw new Error("COMPUTER_AUTHORITY");
  return sessionId;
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
  handle(COMPUTER_IPC.consentSnapshot, async () => getComputerHost().consent.snapshot());
  handle(COMPUTER_IPC.requestConsent, async () => getComputerHost().consent.request());
  handle(COMPUTER_IPC.decideConsent, async (value) => {
    if (
      !value ||
      typeof value !== "object" ||
      !("requestId" in value) ||
      typeof value.requestId !== "string" ||
      value.requestId.length === 0 ||
      value.requestId.length > 64 ||
      !("accept" in value) ||
      typeof value.accept !== "boolean" ||
      Object.keys(value).some((key) => key !== "requestId" && key !== "accept")
    )
      throw new Error("COMPUTER_CONSENT");
    return getComputerHost().consent.decide({ requestId: value.requestId, accept: value.accept });
  });
  handle(COMPUTER_IPC.resetConsent, async () => {
    getComputerHost().broker.invalidate("consent_reset");
    return getComputerHost().consent.reset();
  });
  handle(COMPUTER_IPC.active, async () => getComputerHost().broker.active());
  handle(COMPUTER_IPC.pause, async (value) => {
    currentTask(value);
    getComputerHost().broker.pause("user_paused");
  });
  handle(COMPUTER_IPC.endForAdjustment, async (value) => {
    const sessionId = currentTask(value);
    const broker = getComputerHost().broker;
    if (broker.active()?.state !== "paused") throw new Error("COMPUTER_PAUSED");
    // No await between the task check, revocation and interruption of its original Runtime.
    broker.stop(sessionId);
    interruptSession(sessionId);
  });
  handle(COMPUTER_IPC.resume, async (value) =>
    getComputerHost().broker.resume(
      typeof value === "object" && value !== null ? currentTask(value) : session(value),
    ),
  );
  handle(COMPUTER_IPC.technique, async (value) => {
    if (value !== undefined && value !== "foreground" && value !== "background")
      throw new Error("COMPUTER_MODE");
    const broker = getComputerHost().broker;
    if (value !== undefined) broker.setTechnique(value);
    return broker.getTechnique();
  });
  handle(COMPUTER_IPC.choices, async (id) => getComputerHost().broker.choices(session(id)));
  handle(COMPUTER_IPC.snapshot, async (id) => getComputerHost().broker.snapshot(session(id)));
  handle(COMPUTER_IPC.stop, async (value) =>
    getComputerHost().broker.stop(
      typeof value === "object" && value !== null ? currentTask(value) : session(value),
    ),
  );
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
}
