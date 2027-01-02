/** Device-local consent; saved independently from any live task or selected window. */
export const COMPUTER_CONSENT_VERSION = 1;
export function computerConsentVersion(value: unknown): number | undefined {
  return value === COMPUTER_CONSENT_VERSION ? COMPUTER_CONSENT_VERSION : undefined;
}
export interface ComputerConsentSnapshot {
  enabled: boolean;
  accepted: boolean;
  requestId?: string;
}
export interface ComputerConsentDecision {
  requestId: string;
  accept: boolean;
}
