import { afterEach, describe, expect, it, vi } from "vitest";
import { VOICE_LIMITS } from "../../shared/voice";
import { encodeVoiceWav } from "../../shared/voiceWav";
import type { ComputerVoiceBinding } from "../computer/taskBroker";
import { DesktopVoiceController } from "./desktopVoice";

const audio = encodeVoiceWav(new Float32Array(1600));
const controllers: DesktopVoiceController[] = [];
afterEach(() => {
  for (const controller of controllers.splice(0)) controller.disconnect();
  vi.useRealTimers();
});
function fixture() {
  let owner: number | undefined = 7;
  let binding: ComputerVoiceBinding | undefined = {
    sessionId: "original",
    token: {},
    taskId: "task-1",
    target: { pid: 123, hwnd: "10", created: "5" },
    generation: "generation-1",
    title: "Selected app",
    interrupted: false,
  };
  const service = {
    begin: vi.fn(() => ({ id: "clip-1" })),
    transcribe: vi.fn(async () => "中文 instruction"),
    cancel: vi.fn(async () => {}),
  };
  const release = vi.fn();
  const deps = {
    service,
    owner: () => owner,
    binding: () => binding,
    valid: vi.fn(async () => true),
    submit: vi.fn(async () => "started" as const),
    pause: vi.fn(),
    retain: vi.fn(() => release),
    changed: vi.fn(),
  };
  const controller = new DesktopVoiceController(deps);
  controllers.push(controller);
  controller.availability("Control+Shift+Space", "ready");
  controller.ready(7);
  const press = () => {
    controller.press(1);
    const clip = controller.snapshot().clip;
    if (!clip) throw new Error("Missing clip");
    return clip.id;
  };
  const record = () => {
    const id = press();
    controller.started(7, id);
    return id;
  };
  const readyAudio = () => {
    const id = record();
    controller.released(1);
    return id;
  };
  return {
    controller,
    deps,
    service,
    release,
    press,
    record,
    readyAudio,
    binding: () => {
      if (!binding) throw new Error("Missing binding");
      return binding;
    },
    changeBinding: (value: ComputerVoiceBinding | undefined) => {
      binding = value;
    },
    changeOwner: (value: number | undefined) => {
      owner = value;
    },
  };
}

describe("bound desktop voice gestures", () => {
  it("authorizes microphone only after key down and submits to the captured binding exactly once", async () => {
    const f = fixture();
    expect(f.service.begin).not.toHaveBeenCalled();
    const id = f.readyAudio();
    f.controller.press(1);
    f.controller.released(1);
    await f.controller.transcribe(7, id, audio);
    expect(f.service.begin).toHaveBeenCalledExactlyOnceWith(7);
    expect(f.deps.submit).toHaveBeenCalledExactlyOnceWith(f.binding(), "中文 instruction");
    expect(f.controller.snapshot().clip).toBeUndefined();
    expect(f.controller.snapshot().drafts).toEqual([]);
    expect(f.release).toHaveBeenCalledOnce();
    await expect(f.controller.transcribe(7, id, audio)).rejects.toThrow("VOICE_CANCELLED");
    expect(f.deps.submit).toHaveBeenCalledOnce();
  });
  it("cancels a release during permission preparation and rejects its late microphone/audio", async () => {
    const f = fixture();
    const id = f.press();
    f.controller.released(1);
    expect(f.service.cancel).toHaveBeenCalledWith(7, id);
    expect(() => f.controller.started(7, id)).toThrow("VOICE_CANCELLED");
    await expect(f.controller.transcribe(7, id, audio)).rejects.toThrow("VOICE_CANCELLED");
    expect(f.deps.submit).not.toHaveBeenCalled();
  });
  it("ignores stale gestures, duplicate edges, wrong owners and unsolicited audio", async () => {
    const f = fixture();
    const id = f.record();
    f.controller.released(2);
    f.controller.cancelled(2);
    f.controller.cancelFor(8, id);
    expect(f.controller.snapshot().clip?.phase).toBe("recording");
    await expect(f.controller.transcribe(7, id, audio)).rejects.toThrow("VOICE_CANCELLED");
    f.controller.released(1);
    await expect(f.controller.transcribe(8, id, audio)).rejects.toThrow("VOICE_CANCELLED");
    f.controller.cancelFor(7, id);
    expect(f.deps.submit).not.toHaveBeenCalled();
  });
  it("does not record without a trusted collector, a visible owner, a task or an available shortcut", () => {
    const f = fixture();
    f.controller.disconnect();
    f.controller.press(1);
    f.controller.ready(7);
    f.changeOwner(undefined);
    f.controller.press(1);
    f.changeOwner(7);
    f.changeBinding(undefined);
    f.controller.press(1);
    expect(f.service.begin).not.toHaveBeenCalled();
    const g = fixture();
    g.controller.availability("Control+Shift+F9", "conflict");
    g.controller.press(1);
    expect(g.service.begin).not.toHaveBeenCalled();
  });
  it("keeps text in the original draft when the bound task is no longer eligible", async () => {
    const f = fixture();
    const id = f.readyAudio();
    f.deps.valid.mockResolvedValueOnce(false);
    await f.controller.transcribe(7, id, audio);
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts).toEqual([
      { id, sessionId: "original", text: "中文 instruction", interrupted: false },
    ]);
    f.controller.acknowledge("old");
    expect(f.controller.snapshot().drafts).toHaveLength(1);
    f.controller.acknowledge(id);
    f.controller.acknowledge(id);
    expect(f.controller.snapshot().drafts).toEqual([]);
  });
  it("stops desktop input before collecting an instruction during execution, then preserves a draft", async () => {
    const f = fixture();
    f.changeBinding({ ...f.binding(), interrupted: true });
    const id = f.press();
    expect(f.deps.pause).toHaveBeenCalledExactlyOnceWith(f.binding());
    f.controller.started(7, id);
    f.controller.released(1);
    await f.controller.transcribe(7, id, audio);
    expect(f.deps.valid).not.toHaveBeenCalled();
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts[0]).toMatchObject({
      sessionId: "original",
      interrupted: true,
    });
  });
  it("ignores late transcription after cancel, reload, hide or suspend", async () => {
    const f = fixture();
    const id = f.readyAudio();
    let resolve!: (text: string) => void;
    f.service.transcribe.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const result = f.controller.transcribe(7, id, audio);
    f.controller.disconnect();
    resolve("late text");
    await result;
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts).toEqual([]);
  });
  it("cancels independently of a pending binding check", async () => {
    const f = fixture();
    const id = f.readyAudio();
    let resolve!: (valid: boolean) => void;
    f.deps.valid.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const result = f.controller.transcribe(7, id, audio);
    await Promise.resolve();
    f.controller.cancel();
    resolve(true);
    await result;
    expect(f.deps.submit).not.toHaveBeenCalled();
  });
  it("does not retry a failed submission and preserves text for explicit review", async () => {
    const f = fixture();
    const id = f.readyAudio();
    f.deps.submit.mockRejectedValueOnce(new Error("busy"));
    await f.controller.transcribe(7, id, audio);
    expect(f.deps.submit).toHaveBeenCalledOnce();
    expect(f.controller.snapshot().drafts).toHaveLength(1);
  });
  it("produces no prompts for silence or failed transcription and releases a lost key or encoder", async () => {
    vi.useFakeTimers();
    const f = fixture();
    f.record();
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.recordingMs);
    expect(f.controller.snapshot().clip).toBeUndefined();
    const g = fixture();
    g.readyAudio();
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.encodingMs);
    expect(g.controller.snapshot().clip).toBeUndefined();
    const h = fixture();
    const empty = h.readyAudio();
    h.service.transcribe.mockResolvedValueOnce("  \n ");
    await h.controller.transcribe(7, empty, audio);
    expect(h.deps.submit).not.toHaveBeenCalled();
    expect(h.controller.snapshot().notice?.code).toBe("empty");
    const j = fixture();
    const failed = j.readyAudio();
    j.service.transcribe.mockRejectedValueOnce(new Error("private service text"));
    await j.controller.transcribe(7, failed, audio);
    expect(j.deps.submit).not.toHaveBeenCalled();
    expect(j.controller.snapshot().notice?.code).toBe("VOICE_ENGINE");
  });
});
