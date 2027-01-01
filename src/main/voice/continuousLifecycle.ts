interface Lifecycle {
  viewing(sessionId: string | null): void;
  holds(sessionId: string): boolean;
  contextChanged(sessionId: string): void;
  dispose(): Promise<void>;
}
let active: Lifecycle | undefined;
/** Keep scheduling/quit code independent of Electron voice construction. */
export function registerContinuousVoiceLifecycle(lifecycle: Lifecycle): () => void {
  active = lifecycle;
  return () => {
    if (active === lifecycle) active = undefined;
  };
}
export function noteContinuousVoiceViewing(sessionId: string | null): void {
  active?.viewing(sessionId);
}
export function continuousVoiceHolds(sessionId: string): boolean {
  return active?.holds(sessionId) ?? false;
}
export function noteContinuousVoiceContext(sessionId: string): void {
  active?.contextChanged(sessionId);
}
export function disposeContinuousVoiceHost(): Promise<void> | undefined {
  return active?.dispose();
}
