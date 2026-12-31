import type { NewApiRequest } from "../../../shared/nativeNewApi";
import { getPiAgentDir } from "../../session/piInfo";
import { getSettings } from "../../settings/settings";
import { createNewApiService } from "./service";

let shared: ReturnType<typeof createNewApiService> | undefined;
let directory: string | undefined;
export function newApiApplicationService() {
  const next = getPiAgentDir();
  if (!shared || directory !== next) {
    directory = next;
    shared = createNewApiService(next);
  }
  return shared;
}

export async function callNewApiApplicationService(request: NewApiRequest) {
  if (!getSettings().nativeFeatures.newapi) throw new Error("NewAPI disabled");
  return { service: "newapi" as const, value: await newApiApplicationService().run(request) };
}
