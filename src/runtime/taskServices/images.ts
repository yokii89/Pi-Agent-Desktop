import { randomUUID } from "node:crypto";
import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import type { AgentToolResult } from "@earendil-works/pi-coding-agent";
import { projectYokiDomain } from "../native/config/index.js";
import {
  isEnabled,
  loadConfig,
  resolveAuth,
  resolveDefaultQuality,
  resolveDefaultSize,
} from "../native/images/config.js";
import {
  buildAuthErrorMessage,
  extensionForMime,
  type ImageQuality,
  type ImageSize,
  mapCountForModel,
} from "../native/images/helpers.js";
import { generateImages, ImageGenError } from "../native/images/images-api.js";

interface GenerateImageDetails {
  provider?: string;
  model?: string;
  paths?: string[];
  error?: string;
  disabled?: boolean;
}
export interface ImageTaskInput {
  prompt: string;
  size?: ImageSize;
  quality?: ImageQuality;
  n?: number;
}
function resolveOutputDir(cwd: string, configDir?: string): string {
  if (configDir?.trim()) return configDir.trim();
  return projectYokiDomain(cwd, "artifacts", "images");
}

function saveImages(
  outputDir: string,
  images: Array<{ data: string; mimeType: string }>,
): string[] {
  mkdirSync(outputDir, { recursive: true });
  const paths: string[] = [];
  const stamp = randomUUID();
  for (const [i, image] of images.entries()) {
    const file = join(outputDir, `gen-${stamp}-${i + 1}${extensionForMime(image.mimeType)}`);
    writeFileSync(file, Buffer.from(image.data, "base64"), { flag: "wx" });
    paths.push(file);
  }
  return paths;
}

/** Task execution owns cancellation and file output; the extension only exposes a tool. */
export class ImageTaskService {
  private closed = false;
  private readonly running = new Map<AbortController, Promise<unknown>>();
  generate(typed: ImageTaskInput, cwd: string, signal?: AbortSignal) {
    if (this.closed) throw new Error("Image task service closed");
    signal?.throwIfAborted();
    const controller = new AbortController();
    const abort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", abort, { once: true });
    const done = this.execute(typed, cwd, controller.signal).finally(() => {
      signal?.removeEventListener("abort", abort);
      this.running.delete(controller);
    });
    this.running.set(controller, done);
    return done;
  }
  async close() {
    this.closed = true;
    for (const controller of this.running.keys()) controller.abort();
    await Promise.allSettled(this.running.values());
  }
  private async execute(
    typed: ImageTaskInput,
    cwd: string,
    taskSignal: AbortSignal,
  ): Promise<AgentToolResult<GenerateImageDetails>> {
    if (!isEnabled()) {
      return {
        content: [
          {
            type: "text",
            text: "Error: generate_image is disabled. Run /image-gen on to enable it.",
          },
        ],
        details: { disabled: true, error: "disabled" } satisfies GenerateImageDetails,
      };
    }

    const auth = resolveAuth();
    if (!auth) {
      return {
        content: [{ type: "text", text: buildAuthErrorMessage() }],
        details: { error: "unconfigured" } satisfies GenerateImageDetails,
      };
    }

    const config = loadConfig();
    const size = typed.size ?? resolveDefaultSize(config);
    const quality = typed.quality ?? resolveDefaultQuality(config);
    const n = mapCountForModel(auth.model, typed.n);

    try {
      const result = await generateImages(
        auth,
        {
          prompt: typed.prompt,
          model: auth.model,
          size,
          quality,
          n,
        },
        taskSignal,
      );

      taskSignal.throwIfAborted();
      const paths = saveImages(resolveOutputDir(cwd, config.outputDir), result.images);

      const content: Array<
        { type: "text"; text: string } | { type: "image"; data: string; mimeType: string }
      > = [];
      for (const image of result.images) {
        content.push({ type: "image", data: image.data, mimeType: image.mimeType });
      }

      const notes: string[] = [
        `Generated ${result.images.length} image(s) via ${result.provider} / ${result.model}.`,
      ];
      if (result.text) notes.push(result.text);
      if (paths.length) notes.push(`Saved to:\n${paths.map((p) => `- ${p}`).join("\n")}`);
      content.push({ type: "text", text: notes.join("\n") });

      return {
        content,
        details: {
          provider: result.provider,
          model: result.model,
          paths,
        } satisfies GenerateImageDetails,
      };
    } catch (err) {
      const message =
        err instanceof ImageGenError
          ? err.message
          : `Image generation failed: ${err instanceof Error ? err.message : String(err)}`;
      return {
        content: [{ type: "text", text: message }],
        details: {
          provider: auth.provider,
          model: auth.model,
          error: message,
        } satisfies GenerateImageDetails,
      };
    }
  }
}
