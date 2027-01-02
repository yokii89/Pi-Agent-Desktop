import type { ComputerTaskSnapshot } from "../../shared/computer/tasks";
import { computerTaskLive } from "./computerService";

const listeners = new Set<() => void>();
let state: {
  active: ComputerTaskSnapshot | null;
  recent: ReadonlyMap<string, ComputerTaskSnapshot>;
} = {
  active: null,
  recent: new Map(),
};
/** Bounded renderer presentation cache; no execution permissions or images are stored here. */
export const computerTaskState = {
  getSnapshot: () => state,
  subscribe(listener: () => void) {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },
  receive(task: ComputerTaskSnapshot) {
    const recent = new Map(state.recent);
    recent.delete(task.sessionId);
    recent.set(task.sessionId, task);
    if (recent.size > 20) {
      const oldest = recent.keys().next().value;
      if (oldest !== undefined) recent.delete(oldest);
    }
    state = {
      recent,
      active: computerTaskLive(task) ? task : state.active?.id === task.id ? null : state.active,
    };
    for (const listener of listeners) listener();
  },
};
