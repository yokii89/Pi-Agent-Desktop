import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { t } from "../../shared/i18n";
import { EXTENSION_IPC } from "../../shared/ipc";
import { runAgentTask } from "../agent/agentTask";
import { installPackage, removePackage } from "./packageOperations";

const send = vi.hoisted(() => vi.fn());
vi.mock("../window/createMainWindow", () => ({
  getMainWindow: () => ({ webContents: { send } }),
}));
vi.mock("../agent/agentTask", () => ({ runAgentTask: vi.fn() }));

const run = vi.mocked(runAgentTask);
const home = path.resolve("fixture-home");
const agentDir = path.join(home, "agent");
const project = path.resolve("fixture-project");
const source = path.resolve("本地包 fixture");

beforeEach(() => {
  vi.spyOn(os, "homedir").mockReturnValue(home);
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  send.mockClear();
  run.mockReset().mockResolvedValue(undefined);
});

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe("SDK package operations", () => {
  it("forwards local installation progress and serializes mutations until the task settles", async () => {
    run.mockImplementationOnce(async (_cwd, _task, _timeout, progress) => {
      progress?.("installing");
    });
    const installing = installPackage({ source, cwd: project });
    const concurrent = removePackage({ source });
    expect(send).toHaveBeenCalledExactlyOnceWith(EXTENSION_IPC.output, {
      type: "log",
      payload: "installing",
    });
    await expect(concurrent).rejects.toThrow(t("extensions.install.busy"));
    await installing;
    expect(run).toHaveBeenCalledExactlyOnceWith(
      home,
      { op: "package", action: "install", source, local: false },
      expect.any(Number),
      expect.any(Function),
    );
    expect(send).toHaveBeenLastCalledWith(EXTENSION_IPC.output, {
      type: "exit",
      payload: { code: 0, ok: true },
    });
  });

  it.each([false, true])(
    "resolves saved local sources against their settings directory (project: %s)",
    async (local) => {
      const settingsDir = local ? path.join(project, ".pi") : agentDir;
      await removePackage({ source: path.relative(settingsDir, source), local, cwd: project });
      expect(run).toHaveBeenCalledExactlyOnceWith(
        local ? project : home,
        { op: "package", action: "remove", source, local },
        expect.any(Number),
        expect.any(Function),
      );
    },
  );

  it("reports a failed project task once and lets a later install proceed", async () => {
    run.mockRejectedValueOnce(new Error("not trusted"));
    await expect(installPackage({ source, local: true, cwd: project })).rejects.toThrow(
      "not trusted",
    );
    expect(run).toHaveBeenCalledExactlyOnceWith(
      project,
      { op: "package", action: "install", source, local: true },
      expect.any(Number),
      expect.any(Function),
    );
    expect(send).toHaveBeenCalledExactlyOnceWith(EXTENSION_IPC.output, {
      type: "error",
      payload: "not trusted",
    });
    await installPackage({ source });
    expect(run).toHaveBeenCalledTimes(2);
  });

  it("rejects invalid sources and missing project roots before starting a task", async () => {
    await expect(installPackage({ source: "npm: -bad" })).rejects.toThrow(
      t("extensions.install.invalidSource"),
    );
    await expect(installPackage({ source, local: true, cwd: "relative" })).rejects.toThrow(
      t("extensions.installDialog.needProject"),
    );
    expect(run).not.toHaveBeenCalled();
  });
});
