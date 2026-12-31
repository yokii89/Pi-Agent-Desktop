import { getPiAgentDir } from "../../session/piInfo";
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
