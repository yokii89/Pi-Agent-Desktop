import { afterEach, describe, expect, it, vi } from "vitest";
import {
  DEFAULT_VOICE_SETTINGS,
  VOICE_LIMITS,
  VOICE_MODELS,
  type VoiceSettings,
} from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import { VoiceService } from "./voiceService";

const audio = encodeVoiceWav(new Float32Array(160));
const services: VoiceService[] = [];
afterEach(async () => {
  vi.useRealTimers();
  for (const service of services.splice(0)) await service.dispose();
});
function setup(initial: VoiceSettings = { ...DEFAULT_VOICE_SETTINGS }) {
  let settings = initial;
  const models = {
    snapshot: vi.fn(() => ({
      models: VOICE_MODELS.map((m) => ({
        id: m.id,
        state: "ready" as const,
        downloaded: m.bytes,
        total: m.bytes,
      })),
    })),
    ensure: vi.fn(async () => process.cwd()),
    startInstall: vi.fn(),
    remove: vi.fn(),
    cancelDownload: vi.fn(async () => {}),
  };
  const runtime = { transcribe: vi.fn(async () => "text"), reset: vi.fn(async () => {}) };
  const localWhisper = vi.fn(async () => "local server");
  const service = new VoiceService({ settings: () => settings, models, runtime, localWhisper });
  services.push(service);
  return {
    service,
    models,
    runtime,
    localWhisper,
    change: (next: VoiceSettings) => {
      settings = next;
    },
  };
}
describe("voice capture ownership and provider routing", () => {
  it("reserves all microphone entrances and model mutations until continuous inference retires", async () => {
    const { service, runtime } = setup();
    const reservation = service.reserveContinuous(1);
    expect(service.recordingFor(1)).toBe(true);
    expect(() => service.begin(1)).toThrow("VOICE_BUSY");
    expect(() => service.begin(2, reservation.id)).toThrow("VOICE_BUSY");
    expect(() => service.reserveContinuous(1)).toThrow("VOICE_BUSY");
    await expect(service.install("whisper:small")).rejects.toThrow("VOICE_BUSY");
    await expect(service.remove("whisper:small")).rejects.toThrow("VOICE_BUSY");
    const clip = service.begin(1, reservation.id);
    let finish!: (text: string) => void;
    runtime.transcribe.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finish = resolve;
        }),
    );
    const pending = service.transcribe(1, clip.id, audio);
    const rejected = expect(pending).rejects.toThrow("VOICE_CANCELLED");
    await vi.waitFor(() => expect(runtime.transcribe).toHaveBeenCalledOnce());
    expect(service.recordingFor(1)).toBe(true);
    let retired!: () => void;
    runtime.reset.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          retired = resolve;
        }),
    );
    await service.releaseContinuous(2, reservation.id);
    const stopping = service.releaseContinuous(1, reservation.id);
    expect(() => service.begin(1)).toThrow("VOICE_BUSY");
    retired();
    await stopping;
    const next = service.begin(1);
    finish("late");
    await rejected;
    await expect(service.transcribe(1, next.id, audio)).resolves.toBe("text");
    expect(() => service.begin(1, reservation.id)).toThrow("VOICE_BUSY");
  });
  it("does not steal an ordinary microphone or hold-to-talk clip", () => {
    const { service } = setup();
    service.begin(1);
    expect(() => service.reserveContinuous(1)).toThrow("VOICE_BUSY");
  });
  it("freezes settings on press, uses the offline engine and accepts a clip only once", async () => {
    const { service, runtime, localWhisper, change } = setup();
    const { id } = service.begin(1);
    expect(runtime.transcribe).not.toHaveBeenCalled();
    expect(service.recordingFor(1)).toBe(true);
    expect(service.recordingFor(2)).toBe(false);
    change({ ...DEFAULT_VOICE_SETTINGS, provider: "whisper-local" });
    await expect(service.transcribe(2, id, audio)).rejects.toThrow("VOICE_CANCELLED");
    await expect(service.transcribe(1, id, audio)).resolves.toBe("text");
    expect(runtime.transcribe).toHaveBeenCalledExactlyOnceWith(
      "whisper:small",
      "auto",
      process.cwd(),
      audio,
      expect.any(AbortSignal),
    );
    expect(localWhisper).not.toHaveBeenCalled();
    await expect(service.transcribe(1, id, audio)).rejects.toThrow("VOICE_CANCELLED");
  });

  it("uses only the selected local server and drops cancelled late responses", async () => {
    const { service, runtime, localWhisper } = setup({
      ...DEFAULT_VOICE_SETTINGS,
      provider: "whisper-local",
    });
    let resolve!: (text: string) => void;
    localWhisper.mockImplementationOnce(
      () =>
        new Promise<string>((yes) => {
          resolve = yes;
        }),
    );
    const { id } = service.begin(1);
    const pending = service.transcribe(1, id, audio);
    expect(service.recordingFor(1)).toBe(false);
    await service.cancel(2, id);
    expect(() => service.begin(2)).toThrow("VOICE_BUSY");
    await service.cancel(1, id);
    const next = service.begin(1);
    resolve("late");
    await expect(pending).rejects.toThrow("VOICE_CANCELLED");
    expect(runtime.transcribe).not.toHaveBeenCalled();
    await expect(service.transcribe(1, next.id, audio)).resolves.toBe("local server");
  });

  it("rejects bad audio and failed model verification before native inference", async () => {
    const { service, models, runtime } = setup();
    await expect(
      service.transcribe(1, service.begin(1).id, { ...audio, bytes: new Uint8Array([1]) }),
    ).rejects.toThrow("VOICE_AUDIO");
    models.ensure.mockRejectedValueOnce(new Error("VOICE_MODEL_MISSING"));
    await expect(service.transcribe(1, service.begin(1).id, audio)).rejects.toThrow(
      "VOICE_MODEL_MISSING",
    );
    expect(runtime.transcribe).not.toHaveBeenCalled();
  });

  it("reserves model mutations and never loads a model during capture preparation", async () => {
    const { service, runtime, models } = setup();
    let release!: () => void;
    runtime.reset.mockImplementationOnce(
      () =>
        new Promise<void>((resolve) => {
          release = resolve;
        }),
    );
    const install = service.install("whisper:small");
    expect(() => service.begin(1)).toThrow("VOICE_BUSY");
    release();
    await install;
    expect(models.startInstall).toHaveBeenCalledWith("whisper:small");
    const { id } = service.begin(1);
    await expect(service.remove("whisper:small")).rejects.toThrow("VOICE_BUSY");
    expect(runtime.transcribe).not.toHaveBeenCalled();
    await service.cancel(1, id);
  });

  it("keeps the capture lease through recording and encoding, then expires it and cancels on disposal", async () => {
    vi.useFakeTimers();
    const { service, runtime } = setup();
    const { id } = service.begin(1);
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.recordingMs);
    expect(service.recordingFor(1)).toBe(true);
    await expect(service.transcribe(1, id, audio)).resolves.toBe("text");
    const expiring = service.begin(1);
    await vi.advanceTimersByTimeAsync(
      VOICE_LIMITS.preparationMs + VOICE_LIMITS.recordingMs + VOICE_LIMITS.encodingMs - 1,
    );
    expect(service.recordingFor(1)).toBe(true);
    await vi.advanceTimersByTimeAsync(1);
    expect(service.recordingFor(1)).toBe(false);
    await expect(service.transcribe(1, expiring.id, audio)).rejects.toThrow("VOICE_CANCELLED");
    service.begin(1);
    await service.dispose();
    expect(service.recordingFor(1)).toBe(false);
    expect(runtime.reset).toHaveBeenCalled();
    expect(() => service.begin(1)).toThrow("VOICE_BUSY");
  });
});
