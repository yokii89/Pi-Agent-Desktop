import type { ExtensionWorkerStatus, WorkerAcquireResult } from "../../shared/contribution";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

function workerApi() {
  const a = pideskApi()?.worker ?? window.pidesk?.worker;
  if (!a) throw new Error("预加载 API 不可用");
  return a;
}

/** Extension Worker lease（docs/design/16 Phase F）。 */
export const workerService = {
  async acquire(): Promise<WorkerAcquireResult> {
    return unwrap(workerApi().acquire());
  },
  async release(): Promise<ExtensionWorkerStatus> {
    return unwrap(workerApi().release());
  },
  async status(): Promise<ExtensionWorkerStatus> {
    return unwrap(workerApi().status());
  },
};
