import type { AgentSession } from "@earendil-works/pi-coding-agent";
import type { ComputerPermission } from "../shared/computer/tasks";
import { getPlanBridge } from "./native/plan/bridge";
import type { SessionTaskScope } from "./taskServices/scope";

/** Actual Runtime tools and the plan gate are authoritative; a retained service is insufficient. */
export function computerPermission(
  session: AgentSession,
  tasks?: SessionTaskScope,
): ComputerPermission | null {
  if (!tasks?.find("computer")) return null;
  const tools = session.getActiveToolNames();
  if (!tools.includes("computer_observe") || !tools.includes("computer_locate")) return null;
  return getPlanBridge()?.getMode() !== "plan" && tools.includes("computer_act") ? "write" : "read";
}

// Plan adapters may be loaded by jiti; share invalidation listeners across module instances.
const key = Symbol.for("pidesk:computer-access-listeners");
const root = globalThis as typeof globalThis & { [key]?: Set<() => void> };
function listeners(): Set<() => void> {
  root[key] ??= new Set();
  return root[key];
}
/** Invalidate the host lease before changing the Runtime gate. No permissions are stored here. */
export function invalidateComputerAccess(): void {
  for (const listener of listeners()) listener();
}
export function subscribeComputerAccess(listener: () => void): () => void {
  listeners().add(listener);
  return () => {
    listeners().delete(listener);
  };
}
