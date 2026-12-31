import { mkdtemp, readdir, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { GenerateImagesResult } from "../../runtime/native/images/helpers";
import { ImageTaskService } from "../../runtime/taskServices/images";

const mock = vi.hoisted(() => ({ output: "", generate: vi.fn() }));
vi.mock("../../runtime/native/images/config", () => ({
  isEnabled: () => true,
  loadConfig: () => ({ outputDir: mock.output }),
  resolveAuth: () => ({
    provider: "openai",
    model: "fixture",
    baseUrl: "https://fixture.test",
    apiKey: "fixture-key",
  }),
  resolveDefaultQuality: () => "auto",
  resolveDefaultSize: () => "auto",
}));
vi.mock("../../runtime/native/images/images-api", () => ({
  generateImages: (...args: unknown[]) => mock.generate(...args),
  ImageGenError: class extends Error {},
}));
afterEach(async () => {
  mock.generate.mockReset();
  if (mock.output) await rm(mock.output, { recursive: true, force: true });
  mock.output = "";
});

it("cancels active image work and prevents a late provider response from writing files", async () => {
  mock.output = await mkdtemp(join(tmpdir(), "pidesk-image-task-"));
  let finish!: (result: GenerateImagesResult) => void;
  mock.generate.mockImplementation(
    () =>
      new Promise<GenerateImagesResult>((resolve) => {
        finish = resolve;
      }),
  );
  const service = new ImageTaskService();
  const generated = service.generate({ prompt: "fixture" }, mock.output);
  const signal: AbortSignal = mock.generate.mock.calls[0][2];
  const closed = service.close();
  expect(signal.aborted).toBe(true);
  finish({
    provider: "openai",
    model: "fixture",
    images: [{ data: "AA==", mimeType: "image/png" }],
  });
  await closed;
  expect((await generated).details.error).toBeTruthy();
  expect(await readdir(mock.output)).toEqual([]);
  expect(() => service.generate({ prompt: "later" }, mock.output)).toThrow(/closed/);
});
