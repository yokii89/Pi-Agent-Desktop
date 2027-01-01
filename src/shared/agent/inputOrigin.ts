/** Assigned by the main process at the real ingress, never taken from renderer request fields. */
export type PromptSource = "local" | "remote" | "scheduler" | "extension" | "unknown";
export interface PromptOrigin {
  id: string;
  source: PromptSource;
}
