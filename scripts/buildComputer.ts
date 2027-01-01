import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = fileURLToPath(new URL("..", import.meta.url));
const crate = path.join(root, "native/computer-windows");
if (process.platform !== "win32" || process.arch !== "x64")
  throw new Error("Computer helper requires Windows x64");
const args = process.argv.slice(2);
if (args.length > 1 || (args.length === 1 && args[0] !== "--check"))
  throw new Error("Expected [--check]");
const check = args[0] === "--check";
async function cargo(args: string[], capture = false): Promise<string> {
  return new Promise((resolve, reject) => {
    const child = spawn("cargo.exe", args, {
      cwd: crate,
      windowsHide: true,
      stdio: capture ? ["ignore", "pipe", "inherit"] : "inherit",
    });
    let output = "";
    child.stdout?.on("data", (data: Buffer) => {
      output += data.toString("utf8");
    });
    child.once("error", () =>
      reject(new Error("Rust 1.96.0 / Cargo / MSVC x64 are required to build the computer helper")),
    );
    child.once("exit", (code) =>
      code === 0
        ? resolve(output)
        : reject(new Error(`Computer helper build failed: cargo ${args.join(" ")}`)),
    );
  });
}
if (check) {
  await cargo(["fmt", "--all", "--", "--check"]);
  await cargo(["clippy", "--locked", "--all-targets", "--", "-D", "warnings"]);
  await cargo(["test", "--locked"]);
}
await cargo(["build", "--release", "--locked"]);

// Bundle the exact locked crates' license files, rather than assuming a workspace-wide license.
const metadata: {
  packages: {
    name: string;
    version: string;
    manifest_path: string;
    license: string | null;
    source: string | null;
  }[];
} = JSON.parse(await cargo(["metadata", "--locked", "--format-version", "1"], true));
const notices = [
  await readFile(path.join(crate, "NOTICE.md"), "utf8"),
  await readFile(path.join(crate, "licenses/Freefall-MIT.txt"), "utf8"),
];
for (const pkg of metadata.packages
  .filter((p) => p.source)
  .sort((a, b) => a.name.localeCompare(b.name))) {
  const dir = path.dirname(pkg.manifest_path);
  const names = (await readdir(dir)).filter((name) =>
    /^(LICENSE|COPYING|UNICODE-LICENSE)/i.test(name),
  );
  if (names.length === 0 || !pkg.license) throw new Error(`Missing crate license: ${pkg.name}`);
  notices.push(`${pkg.name} ${pkg.version} (${pkg.license})`);
  for (const name of names) notices.push(await readFile(path.join(dir, name), "utf8"));
}
const generated = path.join(crate, "target/distribution");
await mkdir(generated, { recursive: true });
await writeFile(path.join(generated, "THIRD-PARTY-NOTICES.txt"), notices.join("\n\n"), "utf8");
console.log("Computer helper and locked dependency notices: OK");
