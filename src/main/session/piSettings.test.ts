import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  readPiCacheSettings,
  readPiSettingsStrict,
  updatePiCacheSettings,
  writePiSettings,
} from "./piSettings";

describe("pi 全局缓存设置", () => {
  let dir: string;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "pidesk-cache-"));
    vi.stubEnv("PI_CODING_AGENT_DIR", dir);
  });
  afterEach(() => {
    vi.unstubAllEnvs();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it("缺省 idle，提示关闭。逐项设置优先于旧版总开关", () => {
    expect(readPiCacheSettings()).toEqual({
      cacheWarming: "idle",
      notices: {
        cacheMisses: false,
        cacheWarming: false,
        compactionCosts: false,
        reasoningDrops: false,
      },
    });
    writePiSettings({ showCacheMissNotices: true, notices: { cacheMisses: false } });
    expect(readPiCacheSettings().notices).toEqual({
      cacheMisses: false,
      cacheWarming: true,
      compactionCosts: true,
      reasoningDrops: true,
    });
  });
  it("单项变更保留其他开关、未知字段及两次写之间的外部修改", () => {
    const base = {
      showCacheMissNotices: true,
      notices: { future: "keep", cacheWarming: false },
      defaultModel: "m",
    };
    writePiSettings(base);
    for (const cacheWarming of ["off", "streaming", "idle"]) {
      expect(updatePiCacheSettings({ cacheWarming }).notices.cacheWarming).toBe(false);
      expect(readPiSettingsStrict()).toEqual({ ...base, cacheWarming });
    }
    writePiSettings({ ...base, cacheWarming: "off", futureKey: 42 });
    expect(updatePiCacheSettings({ notice: "cacheWarming", enabled: true }).cacheWarming).toBe(
      "off",
    );
    expect(readPiSettingsStrict()).toEqual({
      ...base,
      cacheWarming: "off",
      futureKey: 42,
      notices: { future: "keep", cacheWarming: true },
    });
  });
  it("拒绝任意键、非法值、损坏配置，不尝试重建", () => {
    for (const value of [
      { notice: "extra", enabled: true },
      { notice: "cacheMisses", enabled: 1 },
      { cacheWarming: "on" },
      { cacheWarming: "off", defaultModel: "x" },
    ]) {
      expect(() => updatePiCacheSettings(value)).toThrow();
    }
    const file = path.join(dir, "settings.json");
    for (const invalid of ["{", "[]", '{"notices":"bad"}']) {
      fs.writeFileSync(file, invalid);
      expect(() => updatePiCacheSettings({ notice: "cacheWarming", enabled: true })).toThrow();
      expect(fs.readFileSync(file, "utf8")).toBe(invalid);
    }
  });
});
