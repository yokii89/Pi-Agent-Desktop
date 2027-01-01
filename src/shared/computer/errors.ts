/** Bounded host codes that let the Runtime recover without exposing native/provider diagnostics. */
export const COMPUTER_RECOVERABLE_ERRORS = [
  "COMPUTER_STALE_OBSERVATION",
  "COMPUTER_GUIDE_FOREGROUND",
  "COMPUTER_GUIDE_BOUNDS",
  "COMPUTER_PLAN",
  "COMPUTER_PERMISSION",
  "COMPUTER_MODE",
  "COMPUTER_BACKGROUND_ACTION",
  "COMPUTER_BUSY",
  "COMPUTER_DUPLICATE",
] as const;

export function isRecoverableComputerError(message: string): boolean {
  return COMPUTER_RECOVERABLE_ERRORS.some((code) => code === message);
}
