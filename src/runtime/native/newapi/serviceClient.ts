import type { NewApiOperations, NewApiRequest } from "../../../shared/nativeNewApi";
import { callNativeService } from "../serviceClient";

export async function callNewApi<T extends NewApiRequest>(
  request: T,
  signal?: AbortSignal,
): Promise<NewApiOperations[T["op"]]["result"]> {
  const result = await callNativeService({ service: "newapi", request }, signal);
  if (!result || !("service" in result) || result.service !== "newapi")
    throw new Error("Invalid NewAPI service response");
  return result.value as NewApiOperations[T["op"]]["result"];
}
