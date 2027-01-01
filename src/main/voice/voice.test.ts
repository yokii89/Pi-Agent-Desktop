import { once } from "node:events";
import { createServer, type Server } from "node:http";
import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_LIMITS, type VoiceBinding } from "../../shared/voice";
import { validateVoiceAudio } from "./audio";
import { VoiceSegments } from "./segments";
import { transcribeVoice, voiceEndpoint } from "./transcribe";

function wav(milliseconds = 50) {
  const samples = Math.floor((16000 * milliseconds) / 1000);
  const b = Buffer.alloc(44 + samples * 2);
  b.write("RIFF");
  b.writeUInt32LE(b.length - 8, 4);
  b.write("WAVEfmt ", 8);
  b.writeUInt32LE(16, 16);
  b.writeUInt16LE(1, 20);
  b.writeUInt16LE(1, 22);
  b.writeUInt32LE(16000, 24);
  b.writeUInt32LE(32000, 28);
  b.writeUInt16LE(2, 32);
  b.writeUInt16LE(16, 34);
  b.write("data", 36);
  b.writeUInt32LE(samples * 2, 40);
  return { mimeType: "audio/wav" as const, bytes: b };
}
const config = {
  endpoint: "http://127.0.0.1/v1/audio/transcriptions",
  model: "test-transcriber",
  language: "zh" as const,
};
const binding: VoiceBinding = {
  sessionId: "original",
  runtimeId: "runtime-1",
  taskId: "task-1",
  targetId: "window-1",
  epoch: 2,
};
const okFetch: typeof fetch = async () => Response.json({ text: "  中文 English  " });
const servers: Server[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const s of servers.splice(0)) {
    s.closeAllConnections();
    await new Promise<void>((resolve) => s.close(() => resolve()));
  }
});

describe("voice audio and transport", () => {
  it("validates bytes, PCM metadata and duration, rejecting relabelled or oversized recordings", () => {
    expect(validateVoiceAudio(wav())).toBe("clip.wav");
    expect(() => validateVoiceAudio({ ...wav(), mimeType: "audio/webm" })).toThrow(/WebM/);
    const b = wav();
    b.bytes.writeUInt16LE(2, 22);
    expect(() => validateVoiceAudio(b)).toThrow(/mono/);
    expect(() => validateVoiceAudio(wav(VOICE_LIMITS.recordingMs + 1))).toThrow(/duration/);
    expect(() =>
      validateVoiceAudio({
        mimeType: "audio/wav",
        bytes: Buffer.alloc(VOICE_LIMITS.audioBytes + 1),
      }),
    ).toThrow(/size/);
    for (const endpoint of [
      "http://example.com/transcribe",
      "https://key:secret@example.com",
      "https://example.com?key=secret",
      "file:///tmp/audio",
    ])
      expect(() => voiceEndpoint(endpoint)).toThrow();
  });

  it("uploads real multipart PCM bytes with host credentials and refuses redirects", async () => {
    let requests = 0;
    let uploads = 0;
    const server = createServer(async (req, res) => {
      requests++;
      if (req.url === "/redirect") {
        res.writeHead(307, { Location: "/transcribe" });
        res.end();
        return;
      }
      const chunks: Buffer[] = [];
      for await (const chunk of req) chunks.push(Buffer.from(chunk));
      const data = Buffer.concat(chunks);
      expect(req.headers.authorization).toBe("Bearer test-secret");
      expect(req.headers["content-type"]).toContain("multipart/form-data; boundary=");
      expect(data.includes(wav().bytes)).toBe(true);
      expect(data.toString("utf8")).toContain('filename="clip.wav"');
      uploads++;
      res.setHeader("Content-Type", "application/json");
      res.end(JSON.stringify({ text: "中英文 hello" }));
    });
    servers.push(server);
    server.listen(0, "127.0.0.1");
    await once(server, "listening");
    const address = server.address();
    if (!address || typeof address === "string") throw new Error("No port");
    const base = `http://127.0.0.1:${address.port}`;
    const signal = new AbortController().signal;
    await expect(
      transcribeVoice(
        { ...config, apiKey: "test-secret", endpoint: `${base}/transcribe` },
        wav(),
        signal,
      ),
    ).resolves.toBe("中英文 hello");
    await expect(
      transcribeVoice({ ...config, endpoint: `${base}/redirect` }, wav(), signal),
    ).rejects.toThrow(/unavailable/);
    expect(uploads).toBe(1);
    expect(requests).toBe(2);
  });

  it("does not expose provider error bodies and bounds response data", async () => {
    const signal = new AbortController().signal;
    await expect(
      transcribeVoice(
        config,
        wav(),
        signal,
        async () => new Response("secret body", { status: 401 }),
      ),
    ).rejects.toThrow(/^Transcription unavailable$/);
    await expect(
      transcribeVoice(
        config,
        wav(),
        signal,
        async () => new Response("x".repeat(VOICE_LIMITS.responseBytes + 1)),
      ),
    ).rejects.toThrow(/^Transcription unavailable$/);
  });
});

describe("voice segment ownership", () => {
  it("delivers once to the binding captured on press and drafts when the host changes destination", async () => {
    const deliver = vi.fn();
    const original = { ...binding };
    const voice = new VoiceSegments({
      config: () => config,
      destination: (b) => (b.sessionId === "original" ? "draft" : "send"),
      deliver,
      fetch: okFetch,
    });
    const id = voice.begin(original);
    original.sessionId = "new-session";
    await expect(voice.release(id, wav())).resolves.toBe("draft");
    expect(deliver).toHaveBeenCalledExactlyOnceWith(binding, "中文 English", "draft");
    await expect(voice.release(id, wav())).resolves.toBe("cancelled");
    expect(voice.phase).toBe("idle");
  });

  it("drops cancelled late responses even when the endpoint ignores abort, without cancelling a replacement segment", async () => {
    let resolve!: (value: Response) => void;
    const deliver = vi.fn();
    const provider = vi.fn<typeof fetch>(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const voice = new VoiceSegments({
      config: () => config,
      destination: () => "send",
      deliver,
      fetch: provider,
    });
    const old = voice.begin(binding);
    const pending = voice.release(old, wav());
    const next = voice.begin({ ...binding, runtimeId: "runtime-2" });
    resolve(Response.json({ text: "too late" }));
    await expect(pending).resolves.toBe("cancelled");
    expect(deliver).not.toHaveBeenCalled();
    voice.cancel(old);
    expect(voice.phase).toBe("recording");
    voice.cancel(next);
  });

  it("never creates prompts for empty, failed, stopped or overlong recordings", async () => {
    const deliver = vi.fn();
    let now = 0;
    const voice = new VoiceSegments({
      config: () => config,
      now: () => now,
      destination: () => "send",
      deliver,
      fetch: async () => Response.json({ text: " " }),
    });
    await expect(voice.release(voice.begin(binding), wav())).resolves.toBe("empty");
    const id = voice.begin(binding);
    now = VOICE_LIMITS.recordingMs + 1;
    await expect(voice.release(id, wav())).resolves.toBe("cancelled");
    const stopped = voice.begin(binding);
    voice.cancel();
    await expect(voice.release(stopped, wav())).resolves.toBe("cancelled");
    const failed = new VoiceSegments({
      config: () => config,
      destination: () => "send",
      deliver,
      fetch: async () => {
        throw new Error("endpoint private details");
      },
    });
    await expect(failed.release(failed.begin(binding), wav())).rejects.toThrow(
      /^Transcription unavailable$/,
    );
    expect(deliver).not.toHaveBeenCalled();
    expect(failed.phase).toBe("idle");
  });

  it("times out held recordings and never submits an outdated clip ID", async () => {
    vi.useFakeTimers();
    const deliver = vi.fn();
    const voice = new VoiceSegments({
      config: () => config,
      destination: () => "send",
      deliver,
      fetch: okFetch,
    });
    const id = voice.begin(binding);
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.recordingMs);
    expect(voice.phase).toBe("idle");
    await expect(voice.release(id, wav())).resolves.toBe("cancelled");
    expect(deliver).not.toHaveBeenCalled();
  });
});
