import { join } from "node:path";

/** The helper is outside asar; no PATH search, downloads or external Freefall install. */
export function computerHelperPath(paths: {
  packaged: boolean;
  appPath: string;
  resourcesPath: string;
}): string {
  return paths.packaged
    ? join(paths.resourcesPath, "computer", "pidesk-computer.exe")
    : join(paths.appPath, "native", "computer-windows", "target", "release", "pidesk-computer.exe");
}
