import type { AgentInput, AgentOutput } from "../../shared/agent/protocol";
import type { ComputerServiceResult } from "../../shared/computer/tasks";
import type {
  NativeServiceCall,
  NativeServiceResult,
  SkillsSnapshot,
} from "../../shared/nativeServices";

let serial = 0;
const pending = new Map<number, (reply: Extract<AgentInput, { kind: "serviceResult" }>) => void>();
let closed = false;
export function closeNativeServiceClient() {
  closed = true;
  for (const [id, receive] of pending)
    receive({ kind: "serviceResult", id, ok: false, error: "Session ended" });
}
export function receiveServiceResult(reply: Extract<AgentInput, { kind: "serviceResult" }>) {
  pending.get(reply.id)?.(reply);
}
export function callNativeService(
  call: Extract<NativeServiceCall, { service: "computer" }>,
  signal?: AbortSignal,
  options?: { timeoutMs: number },
): Promise<{ service: "computer"; value: ComputerServiceResult }>;
export function callNativeService(
  call: Extract<NativeServiceCall, { service: "skills" }>,
  signal?: AbortSignal,
): Promise<SkillsSnapshot>;
export function callNativeService(
  call: Extract<NativeServiceCall, { service: "telegram" }>,
  signal?: AbortSignal,
): Promise<null>;
export function callNativeService(
  call: Extract<NativeServiceCall, { service: "newapi" }>,
  signal?: AbortSignal,
): Promise<Extract<NonNullable<NativeServiceResult>, { service: "newapi" }>>;
export function callNativeService(
  call: NativeServiceCall,
  signal?: AbortSignal,
  options?: { timeoutMs: number },
): Promise<NativeServiceResult> {
  if (closed) return Promise.reject(new Error("Session ended"));
  signal?.throwIfAborted();
  const id = ++serial;
  return new Promise((resolve, reject) => {
    const cleanup = () => {
      clearTimeout(timer);
      pending.delete(id);
      signal?.removeEventListener("abort", abort);
    };
    const abort = () => {
      cleanup();
      reject(signal?.reason ?? new Error("Cancelled"));
    };
    const timer = setTimeout(() => {
      cleanup();
      reject(new Error("Application service timeout"));
    }, options?.timeoutMs ?? 30000);
    pending.set(id, (reply) => {
      cleanup();
      if (reply.ok) resolve(reply.data);
      else reject(new Error(reply.error));
    });
    signal?.addEventListener("abort", abort, { once: true });
    try {
      process.parentPort.postMessage({ kind: "service", id, call } satisfies AgentOutput);
    } catch (error) {
      cleanup();
      reject(error);
    }
  });
}
