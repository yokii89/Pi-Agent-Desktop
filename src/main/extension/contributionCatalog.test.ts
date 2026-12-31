import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { setI18nLocale } from "../../shared/i18n";
import { nativeFeatures } from "../../shared/nativeFeatures";
import { resolveContributionBinding } from "../view/contributionBinding";
import {
  __resetCatalogCacheForTests,
  buildCatalogSnapshot,
  getCatalogSnapshot,
  invalidateCatalog,
} from "./contributionCatalog";

vi.mock("../window/createMainWindow", () => ({ getMainWindow: () => null }));
const settings = { nativeFeatures: nativeFeatures({}) };
vi.mock("../settings/settings", () => ({ getSettings: () => settings }));

const tempDirs: string[] = [];
const pidesk = {
  contributes: {
    panels: [{ id: "subagents", title: "Subagents", icon: "robot", activation: "onSessionView" }],
  },
};

function write(file: string, content: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, content, "utf8");
}

function install(): { packageDir: string; agentDir: string } {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-catalog-"));
  tempDirs.push(root);
  const agentDir = path.join(root, "agent");
  const packageDir = path.join(root, "monorepo");
  write(path.join(agentDir, "settings.json"), JSON.stringify({ packages: [packageDir] }));
  vi.stubEnv("PI_CODING_AGENT_DIR", agentDir);
  return { packageDir, agentDir };
}

afterEach(() => {
  settings.nativeFeatures = nativeFeatures({});
  setI18nLocale("zh-CN");
  __resetCatalogCacheForTests();
  vi.unstubAllEnvs();
  for (const dir of tempDirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("native plan mode", () => {
  it("advertises a localized, session-only mode before the first prompt and respects its switch", () => {
    const { packageDir } = install();
    const user = getCatalogSnapshot(null);
    const project = getCatalogSnapshot(packageDir);
    const plan = project.entries.find((e) => e.placement === "access-mode");
    expect(plan).toMatchObject({
      id: "yoki-plan",
      packageId: "pidesk-plan",
      title: "计划模式",
      icon: "clipboard",
      activation: "onAccessMode",
      workerSafe: false,
      catalogContextId: project.contextId,
    });
    expect(user.entries.find((e) => e.id === "yoki-plan")?.key).not.toBe(plan?.key);
    setI18nLocale("en-US");
    invalidateCatalog();
    const localized = getCatalogSnapshot(packageDir);
    expect(localized.entries.find((e) => e.key === plan?.key)?.title).toBe("Plan mode");
    expect(localized.fingerprint).toBe(project.fingerprint);
    settings.nativeFeatures.plan = false;
    invalidateCatalog();
    for (const dir of [null, packageDir]) {
      expect(getCatalogSnapshot(dir).entries.some((e) => e.placement === "access-mode")).toBe(
        false,
      );
    }
    expect(getCatalogSnapshot(packageDir).fingerprint).not.toBe(project.fingerprint);
  });
});

describe("native sidebar panels", () => {
  it("advertises only resident panels, with session keys scoped to each catalog", () => {
    const { packageDir } = install();
    settings.nativeFeatures.plan = false;
    const user = getCatalogSnapshot(null);
    const project = getCatalogSnapshot(packageDir);
    expect(user.entries.map((e) => e.id)).toEqual(["bash-jobs", "subagents"]);
    expect(project.entries.map((e) => e.id)).toEqual(["bash-jobs", "subagents"]);
    for (const entry of project.entries) {
      expect(entry).toMatchObject({
        scope: "user",
        placement: "panel",
        activation: "onSessionView",
        workerSafe: false,
        catalogContextId: project.contextId,
      });
      expect(user.entries.some((e) => e.key === entry.key)).toBe(false);
    }
    expect(getCatalogSnapshot(os.homedir())).toBe(user);
    setI18nLocale("en-US");
    invalidateCatalog();
    expect(getCatalogSnapshot(null).entries[1].title).toBe("Subagents");
    expect(getCatalogSnapshot(null).fingerprint).toBe(user.fingerprint);
    settings.nativeFeatures = nativeFeatures({
      jobs: false,
      agents: false,
      telegram: true,
      plan: false,
    });
    invalidateCatalog();
    for (const dir of [null, packageDir]) {
      expect(getCatalogSnapshot(dir).entries.map((e) => e.id)).toEqual(["telegram-bridge"]);
    }
    expect(getCatalogSnapshot(null).fingerprint).not.toBe(user.fingerprint);
  });
});

describe("buildCatalogSnapshot entrypoint sidecars", () => {
  it("discovers a nested monorepo panel before startup without hiding other contributions", () => {
    const { packageDir } = install();
    const subagents = "packages/pi-subagents/src/index.ts";
    const plan = "packages/yoki-plan/index.ts";
    write(
      path.join(packageDir, "package.json"),
      JSON.stringify({ name: "monorepo", pi: { extensions: [subagents, plan] } }),
    );
    write(path.join(packageDir, subagents), "export {};\n");
    write(path.join(packageDir, plan), "export {};\n");
    write(
      path.join(packageDir, "packages/pi-subagents/package.json"),
      JSON.stringify({ name: "pi-subagents", pidesk }),
    );
    write(
      path.join(packageDir, "packages/yoki-plan/package.json"),
      JSON.stringify({
        pidesk: {
          contributes: {
            accessModes: [{ id: "yoki-plan", title: "Plan", activation: "onAccessMode" }],
          },
        },
      }),
    );

    const before = buildCatalogSnapshot(null);
    expect(before.entries[0]).toMatchObject({ id: "yoki-plan", title: "Plan" });
    expect(before.entries.map((entry) => entry.id)).toEqual([
      "yoki-plan",
      "bash-jobs",
      "subagents",
    ]);
    write(
      path.join(packageDir, "packages/pi-subagents/src/index.pidesk.json"),
      JSON.stringify(pidesk),
    );
    const snapshot = buildCatalogSnapshot(null);
    expect(snapshot.entries.map((entry) => entry.id)).toEqual([
      "subagents",
      "yoki-plan",
      "bash-jobs",
    ]);
    expect(snapshot.diagnostics).toEqual([]);
    const panel = snapshot.entries.find((entry) => entry.id === "subagents");
    expect(panel).toMatchObject({
      placement: "panel",
      activation: "onSessionView",
      packageId: before.entries[0]?.packageId,
    });
    expect(
      resolveContributionBinding({
        entries: snapshot.entries,
        contributionKey: panel?.key,
        placement: "panel",
        hint: { panelId: "subagents" },
        worker: false,
      }),
    ).toBe(panel?.key);
  });

  it("keeps standalone package discovery unique when an entrypoint sidecar also ships", () => {
    const { packageDir } = install();
    write(
      path.join(packageDir, "package.json"),
      JSON.stringify({ name: "pi-subagents", pi: { extensions: ["src/index.ts"] }, pidesk }),
    );
    write(path.join(packageDir, "src/index.ts"), "export {};\n");
    write(path.join(packageDir, "src/index.pidesk.json"), JSON.stringify(pidesk));
    const snapshot = buildCatalogSnapshot(null);
    expect(snapshot.entries.map((entry) => entry.id)).toEqual([
      "subagents",
      "bash-jobs",
      "yoki-plan",
    ]);
    expect(snapshot.entries[0]).toMatchObject({ id: "subagents", placement: "panel" });
    expect(snapshot.diagnostics).toEqual([]);
  });
});
