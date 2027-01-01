import type {
  ComputerGuideDecision,
  ComputerGuideRequestSnapshot,
} from "../../shared/computer/guideRequest";
import type {
  ComputerPermission,
  ComputerTaskSnapshot,
  ComputerTechnique,
} from "../../shared/computer/tasks";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

function api() {
  const computer = pideskApi()?.computer;
  if (!computer) throw new Error("COMPUTER_UNAVAILABLE");
  return computer;
}
/** Map bounded host error codes to the reason the local sharing flow is unavailable. */
export function computerErrorKey(error: unknown): string {
  const code = error instanceof Error ? error.message : "";
  const keys: Record<string, string> = {
    COMPUTER_ACCESS_UNRESOLVED: "computer.accessUnresolved",
    COMPUTER_TOOLS: "computer.toolsUnavailable",
    COMPUTER_SESSION: "computer.sessionUnavailable",
    COMPUTER_UNAVAILABLE: "computer.unavailable",
    COMPUTER_PERMISSION: "computer.permissionChanged",
    COMPUTER_SELECTION: "computer.permissionChanged",
    COMPUTER_VISION: "computer.visionRequired",
    COMPUTER_MODE: "computer.techniqueUnavailable",
  };
  return keys[code] ?? "computer.error";
}
export const computerService = {
  guideSnapshot: async (sessionId: string) => unwrap(api().guideSnapshot(sessionId)),
  guideDecide: async (decision: ComputerGuideDecision) => unwrap(api().guideDecide(decision)),
  onGuideChanged: (listener: (snapshot: ComputerGuideRequestSnapshot) => void) =>
    pideskApi()?.computer?.onGuideChanged?.(listener) ?? (() => {}),
  choices: (sessionId: string) => unwrap(api().choices(sessionId)),
  begin: (
    sessionId: string,
    choiceId: string,
    technique: ComputerTechnique,
    permission: ComputerPermission,
  ) => unwrap(api().begin({ sessionId, choiceId, consent: true, technique, permission })),
  confirm: (sessionId: string, confirmationId: string, approve: boolean) =>
    unwrap(api().confirm({ sessionId, confirmationId, approve })),
  snapshot: (sessionId: string) => unwrap(api().snapshot(sessionId)),
  stop: (sessionId: string) => unwrap(api().stop(sessionId)),
  onChanged: (listener: (snapshot: ComputerTaskSnapshot) => void) =>
    pideskApi()?.computer?.onChanged(listener) ?? (() => {}),
};
