import os from "node:os";
import path from "node:path";
import { describe, expect, it, vi } from "vitest";

const bag = vi.hoisted(() => ({ script: "" }));

vi.mock("../settings/settings", () => ({ getSettings: () => ({ piExecutablePath: null }) }));
vi.mock("./piLauncher", () => ({
  resolvePiCommand: () => ({
    file: process.execPath,
    args: ["-e", bag.script, "--"],
    piPath: process.execPath,
  }),
}));

import { fetchAvailableModelsOnce } from "./piModelList";

describe("fetchAvailableModelsOnce", () => {
  it("把显式 env 传给短连 pi 子进程", async () => {
    bag.script = `
      const rl = require("node:readline").createInterface({ input: process.stdin });
      rl.on("line", (line) => {
        const req = JSON.parse(line);
        if (req.type !== "get_available_models") return;
        process.stdout.write(JSON.stringify({
          type: "response",
          id: req.id,
          success: true,
          data: { models: [{ provider: "test", id: process.env.PI_CODING_AGENT_DIR || "" }] },
        }) + "\\n");
        process.stdin.destroy();
      });
    `;
    const agentDir = path.join(os.tmpdir(), "pidesk-probe-agent");
    const data = (await fetchAvailableModelsOnce(5000, "test", {
      env: { ...process.env, PI_CODING_AGENT_DIR: agentDir },
    })) as { models: Array<{ provider: string; id: string }> };
    expect(data.models).toEqual([{ provider: "test", id: agentDir }]);
  });
});
