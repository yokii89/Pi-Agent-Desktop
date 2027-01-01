import { isRecoverableComputerError } from "../../shared/computer/errors";
import type { NativeServiceCall } from "../../shared/nativeServices";

export function nativeServiceError(call: NativeServiceCall, error: unknown): string {
  if (
    call.service === "computer" &&
    error instanceof Error &&
    isRecoverableComputerError(error.message)
  )
    return error.message;
  return "Application service unavailable or configuration changed";
}
