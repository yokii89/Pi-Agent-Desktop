import { once } from "node:events";
import { createServer, type RequestListener, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_SETTINGS,
  localVoiceEndpoint,
  parseVoiceSettings,
  VOICE_LIMITS,
  VOICE_MODELS,
} from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { decodeVoiceWav, validateVoiceAudio } from "./audio";
import { CUDA_RUNTIME_ARCHIVES } from "./cudaCatalog";
import { transcribeLocalWhisper } from "./localWhisper";
import { VOICE_MODEL_CATALOG } from "./modelCatalog";
import { offlineRecognizerConfig } from "./offlineConfig";

const servers: Server[] = [];
const audio = encodeVoiceWav(new Float32Array([-1, 0, 0.5, 1]));
afterEach(async () => {
  vi.unstubAllEnvs();
  for (const server of servers.splice(0)) {
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
async function server(handler: RequestListener) {
  const instance = createServer(handler);
  servers.push(instance);
  instance.listen(0, "127.0.0.1");
  await once(instance, "listening");
  const address = instance.address();
  if (!address || typeof address === "string") throw new Error("No port");
  return `http://127.0.0.1:${address.port}`;
}

describe("offline speech contracts", () => {
  it("keeps existing installations opted out and accepts only supported global shortcuts", () => {
    const { holdToTalk: _enabled, shortcut: _shortcut, ...legacy } = DEFAULT_VOICE_SETTINGS;
    expect(parseVoiceSettings(legacy)).toEqual(DEFAULT_VOICE_SETTINGS);
    expect(
      parseVoiceSettings({ ...legacy, holdToTalk: true, shortcut: "Control+Shift+F9" }),
    ).toMatchObject({ holdToTalk: true, shortcut: "Control+Shift+F9" });
    expect(parseVoiceSettings({ ...legacy, holdToTalk: "true" })).toBeUndefined();
    expect(parseVoiceSettings({ ...legacy, shortcut: "Control+Alt+Delete" })).toBeUndefined();
  });
  it("requires literal loopback and strips unrelated settings including keys", () => {
    for (const url of [
      "http://localhost/v1",
      "http://evil.invalid/v1",
      "http://127.0.0.1.evil.invalid/v1",
      "file:///x",
      "http://secret:pass@127.0.0.1/v1",
      "http://127.0.0.1/v1?key=secret",
      "http://[::1]/v1#x",
    ])
      expect(() => localVoiceEndpoint(url)).toThrow("VOICE_ENDPOINT");
    expect(localVoiceEndpoint("http://[::1]:8178/v1/audio/transcriptions").hostname).toBe("[::1]");
    expect(parseVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, apiKey: "secret" })).toEqual(
      DEFAULT_VOICE_SETTINGS,
    );
    expect(
      parseVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, localModel: "parakeet:v3", language: "zh" }),
    ).toBeUndefined();
    expect(
      parseVoiceSettings({
        ...DEFAULT_VOICE_SETTINGS,
        localModel: "canary:180m-flash",
        language: "auto",
      }),
    ).toBeUndefined();
    expect(parseVoiceSettings({ ...DEFAULT_VOICE_SETTINGS, provider: "cloud" })).toBeUndefined();
  });

  it("uses pinned artifacts and matching download sizes for every advertised model", () => {
    for (const model of VOICE_MODELS) {
      const manifest = VOICE_MODEL_CATALOG[model.id];
      expect(manifest.revision).toMatch(/^[a-f0-9]{40}$/);
      const files = [...manifest.files, ...(manifest.cuda ? CUDA_RUNTIME_ARCHIVES : [])];
      expect(files.reduce((n, f) => n + f.bytes, 0)).toBe(model.bytes);
      for (const file of manifest.files) {
        expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(file.url).toContain(`/resolve/${manifest.revision}/`);
        expect(file.name).not.toMatch(/[\\/:]/);
      }
    }
    expect(() => offlineRecognizerConfig("parakeet:v3", process.cwd(), "zh")).toThrow(
      "VOICE_LANGUAGE",
    );
    expect(() => offlineRecognizerConfig("canary:180m-flash", process.cwd(), "auto")).toThrow(
      "VOICE_LANGUAGE",
    );
    expect(offlineRecognizerConfig("whisper:turbo", process.cwd(), "zh").modelConfig).toMatchObject(
      { whisper: { task: "transcribe", language: "zh" }, provider: "cpu" },
    );
    expect(DEFAULT_VOICE_SETTINGS.localModel).toBe("whisper:small");
    const gpu = offlineRecognizerConfig("whisper:small-cuda", process.cwd(), "zh").modelConfig;
    expect(gpu.provider).toMatch(/^cuda:/);
    expect(gpu).toMatchObject({
      whisper: { encoder: expect.stringMatching(/small-encoder[.]onnx$/), language: "zh" },
    });
    const fallback = offlineRecognizerConfig("whisper:small-cuda", process.cwd(), "zh", true);
    expect(fallback.modelConfig).toEqual({ ...gpu, provider: "cpu" });
    for (const archive of CUDA_RUNTIME_ARCHIVES) {
      expect(new URL(archive.url).protocol).toBe("https:");
      expect(archive.sha256).toMatch(/^[a-f0-9]{64}$/);
      expect(archive.members.length).toBeGreaterThan(0);
      for (const file of archive.members) {
        expect(file.sha256).toMatch(/^[a-f0-9]{64}$/);
        expect(file.name).toMatch(/^[a-zA-Z0-9_.-]+[.]dll$/);
        expect(file.member.split("/")).toHaveLength(3);
        expect(file.member).not.toContain("..");
      }
    }
  });

  it("encodes real PCM16 samples with correct metadata and bounds", () => {
    expect(validateVoiceAudio(audio)).toBe("clip.wav");
    const decoded = decodeVoiceWav(audio);
    expect(decoded.sampleRate).toBe(16000);
    expect([...decoded.samples]).toEqual([-1, 0, 0.5, 32767 / 32768]);
    expect(() => encodeVoiceWav(new Float32Array(16000 * 31))).toThrow("VOICE_AUDIO");
    expect(() => encodeVoiceWav(new Float32Array())).toThrow("VOICE_AUDIO");
  });
});

describe("local Whisper transport", () => {
  it("sends multipart WAV directly, without credentials or proxies", async () => {
    let uploads = 0;
    let proxyRequests = 0;
    const proxy = await server((_req, res) => {
      proxyRequests++;
      res.end();
    });
    vi.stubEnv("HTTP_PROXY", proxy);
    vi.stubEnv("HTTPS_PROXY", proxy);
    vi.stubEnv("ALL_PROXY", proxy);
    vi.stubEnv("NODE_USE_ENV_PROXY", "1");
    const base = await server(async (req, res) => {
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const request = new Request("http://127.0.0.1/", {
        method: "POST",
        headers: { "content-type": req.headers["content-type"] ?? "" },
        body: Buffer.concat(chunks),
      });
      const form = await request.formData();
      const file = form.get("file") as File;
      expect(file.type).toBe("audio/wav");
      expect(file.name).toBe("clip.wav");
      expect(Buffer.from(await file.arrayBuffer())).toEqual(Buffer.from(audio.bytes));
      expect(form.get("language")).toBe("zh");
      expect(form.get("model")).toBe("small");
      expect(form.get("response_format")).toBe("json");
      expect(req.headers.authorization).toBeUndefined();
      expect(req.headers["proxy-authorization"]).toBeUndefined();
      uploads++;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ text: " 中文 English " }));
    });
    await expect(
      transcribeLocalWhisper(
        {
          ...DEFAULT_VOICE_SETTINGS,
          provider: "whisper-local",
          endpoint: `${base}/v1/audio/transcriptions`,
          model: "small",
          language: "zh",
        },
        audio,
        new AbortController().signal,
      ),
    ).resolves.toBe("中文 English");
    expect(uploads).toBe(1);
    expect(proxyRequests).toBe(0);
  });

  it("refuses redirects and never exposes server bodies", async () => {
    let followed = 0;
    const base = await server((req, res) => {
      if (req.url === "/redirect") {
        res.writeHead(307, { Location: "/target" });
        res.end();
      } else if (req.url === "/target") {
        followed++;
        res.end();
      } else {
        res.writeHead(401);
        res.end("private-provider-content");
      }
    });
    for (const endpoint of [`${base}/redirect`, `${base}/fail`])
      await expect(
        transcribeLocalWhisper(
          { ...DEFAULT_VOICE_SETTINGS, endpoint },
          audio,
          new AbortController().signal,
        ),
      ).rejects.toThrow(/^VOICE_LOCAL_SERVER$/);
    expect(followed).toBe(0);
  });

  it("bounds responses, validates shape and cancels a hung server", async () => {
    const base = await server((req, res) => {
      if (req.url === "/large") res.end("x".repeat(VOICE_LIMITS.responseBytes + 1));
      else if (req.url === "/bad") res.end(JSON.stringify({ text: 123 }));
    });
    for (const endpoint of [`${base}/large`, `${base}/bad`])
      await expect(
        transcribeLocalWhisper(
          { ...DEFAULT_VOICE_SETTINGS, endpoint },
          audio,
          new AbortController().signal,
        ),
      ).rejects.toThrow(/^VOICE_RESPONSE$/);
    const controller = new AbortController();
    const pending = transcribeLocalWhisper(
      { ...DEFAULT_VOICE_SETTINGS, endpoint: `${base}/hang` },
      audio,
      controller.signal,
    );
    setTimeout(() => controller.abort(), 10);
    await expect(pending).rejects.toThrow("VOICE_CANCELLED");
  });
});
