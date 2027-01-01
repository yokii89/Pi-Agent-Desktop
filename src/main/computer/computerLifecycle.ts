interface ComputerLifecycle {
  holds(sessionId: string): boolean;
  viewing(sessionId: string | null): void;
  dispose(): void;
}
let active: ComputerLifecycle | undefined;

/** Keep session scheduling independent of Electron/helper construction and its import graph. */
export function registerComputerLifecycle(lifecycle: ComputerLifecycle): () => void {
  active = lifecycle;
  return () => {
    if (active === lifecycle) active = undefined;
  };
}
export function computerTaskHolds(sessionId: string): boolean {
  return active?.holds(sessionId) ?? false;
}
export function noteComputerViewing(sessionId: string | null): void {
  active?.viewing(sessionId);
}
export function disposeComputerHost(): void {
  active?.dispose();
}
