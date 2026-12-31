import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { CacheFile } from "../../../shared/nativeNewApi";
import { createNewApiService } from "./service";

const roots: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(roots.splice(0).map((dir) => rm(dir, { recursive: true, force: true })));
});
async function setup(env: NodeJS.ProcessEnv = {}) {
  const dir = await mkdtemp(join(tmpdir(), "pidesk-newapi-"));
  roots.push(dir);
  return { dir, service: createNewApiService(dir, env) };
}

it("coalesces simultaneous catalog reads by endpoint and credential without loading the SDK", async () => {
  let finish!: (response: Response) => void;
  const fetcher = vi.fn(
    () =>
      new Promise<Response>((resolve) => {
        finish = resolve;
      }),
  );
  vi.stubGlobal("fetch", fetcher);
  const { service } = await setup();
  const request = {
    op: "discover",
    baseUrl: "https://gateway.test/v1",
    apiKey: "fixture-key",
  } as const;
  const one = service.run(request);
  const two = service.run({ ...request, baseUrl: "https://gateway.test" });
  expect(fetcher).toHaveBeenCalledTimes(1);
  finish(new Response(JSON.stringify({ data: [{ id: "model" }] })));
  expect(await one).toEqual(await two);
  expect(fetcher.mock.calls[0]).toEqual([
    "https://gateway.test/v1/models",
    expect.objectContaining({
      redirect: "manual",
      headers: expect.objectContaining({ Authorization: "Bearer fixture-key" }),
    }),
  ]);
});

it("serializes atomic cache updates and clear, with reads ordered after accepted writes", async () => {
  const { dir, service } = await setup();
  const cache: CacheFile = {
    baseUrl: "https://gateway.test",
    apiKeyFingerprint: "fixture",
    fetchedAt: 1,
    models: [],
  };
  const first = service.run({ op: "saveCache", cache });
  const second = service.run({ op: "saveCache", cache: { ...cache, fetchedAt: 2 } });
  const read = service.run({ op: "cache" });
  await Promise.all([first, second]);
  expect(await read).toMatchObject({ fetchedAt: 2, schemaVersion: 3 });
  expect(JSON.parse(await readFile(join(dir, "newapi-models.json"), "utf8"))).toMatchObject({
    fetchedAt: 2,
  });
  await service.run({ op: "clearCache" });
  expect(await service.run({ op: "cache" })).toBeUndefined();
});

it("keeps probe credentials and catalogs isolated from the application profile", async () => {
  const app = await setup({ NEWAPI_BASE_URL: "https://app.test", NEWAPI_API_KEY: "app-key" });
  const probe = await setup({ NEWAPI_BASE_URL: "https://probe.test", NEWAPI_API_KEY: "probe-key" });
  expect(await app.service.run({ op: "credentials" })).toMatchObject({
    baseUrl: "https://app.test",
    apiKey: "app-key",
  });
  expect(await probe.service.run({ op: "credentials" })).toMatchObject({
    baseUrl: "https://probe.test",
    apiKey: "probe-key",
  });
  await writeFile(
    join(app.dir, "auth.json"),
    JSON.stringify({
      newapi: {
        type: "oauth",
        access: "saved-key",
        refresh: "",
        expires: 1,
        baseUrl: "https://saved.test/v1",
      },
    }),
  );
  expect(await app.service.run({ op: "credentials" })).toMatchObject({
    baseUrl: "https://saved.test",
    apiKey: "saved-key",
    source: "auth.json",
  });
  expect(await probe.service.run({ op: "auth" })).toBeUndefined();
});

it("shares the catalog cache across callers and never reuses another account's models on failure", async () => {
  const env = { NEWAPI_BASE_URL: "https://gateway.test", NEWAPI_API_KEY: "first-key" };
  const { service } = await setup(env);
  const fetcher = vi.fn(
    async () => new Response(JSON.stringify({ data: [{ id: "first-model" }] })),
  );
  vi.stubGlobal("fetch", fetcher);
  const requests = await Promise.all([
    service.run({ op: "catalog" }),
    service.run({ op: "catalog" }),
  ]);
  expect(requests[0]).toEqual(requests[1]);
  expect(requests[0]).toMatchObject({ models: [{ id: "first-model" }] });
  expect(fetcher).toHaveBeenCalledOnce();
  await service.run({ op: "catalog" });
  expect(fetcher).toHaveBeenCalledOnce();
  env.NEWAPI_API_KEY = "other-key";
  fetcher.mockRejectedValue(new Error("offline"));
  expect(await service.run({ op: "catalog" })).toMatchObject({
    models: [],
    error: expect.stringContaining("offline"),
  });
  await service.run({ op: "catalog" });
  expect(fetcher).toHaveBeenCalledTimes(2);
});

it.each(["success", "failure"])(
  "keeps a late %s from restoring an invalidated catalog or replacing the new catalog",
  async (outcome) => {
    const { service } = await setup({
      NEWAPI_BASE_URL: "https://gateway.test",
      NEWAPI_API_KEY: "same-key",
    });
    let finish!: (response: Response) => void;
    let fail!: (reason: Error) => void;
    const fetcher = vi
      .fn()
      .mockImplementationOnce(
        () =>
          new Promise<Response>((resolve, reject) => {
            finish = resolve;
            fail = reject;
          }),
      )
      .mockResolvedValue(new Response(JSON.stringify({ data: [{ id: "new-group-model" }] })));
    vi.stubGlobal("fetch", fetcher);
    const old = service.run({ op: "catalog" });
    await vi.waitFor(() => expect(fetcher).toHaveBeenCalledOnce());
    await service.run({ op: "clearCache" });
    expect(await service.run({ op: "cache" })).toBeUndefined();
    expect(await service.run({ op: "catalog" })).toMatchObject({
      models: [{ id: "new-group-model" }],
    });
    expect(fetcher).toHaveBeenCalledTimes(2);
    if (outcome === "success")
      finish(new Response(JSON.stringify({ data: [{ id: "old-group-model" }] })));
    else fail(new Error("old request failed"));
    await old;
    expect(await service.run({ op: "cache" })).toMatchObject({
      models: [{ id: "new-group-model" }],
    });
    await service.run({ op: "catalog" });
    expect(fetcher).toHaveBeenCalledTimes(2);
  },
);
