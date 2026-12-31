import { readFileSync } from "node:fs";
import path from "node:path";

let version: string | undefined;

/** 只读随应用安装的版本元数据；不得在主进程加载 SDK 或从项目目录解析。 */
export function embeddedPiVersion(): string {
  if (!version) {
    const file = path.join(
      __dirname,
      "../../../node_modules/@earendil-works/pi-coding-agent/package.json",
    );
    const pkg: unknown = JSON.parse(readFileSync(file, "utf8"));
    if (!pkg || typeof pkg !== "object" || !("version" in pkg) || typeof pkg.version !== "string") {
      throw new Error("Invalid embedded Pi SDK metadata");
    }
    version = pkg.version;
  }
  return version;
}
