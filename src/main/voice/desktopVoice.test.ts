import { afterEach, describe, expect, it, vi } from "vitest";
import type { DictationUpdate } from "../../shared/dictation";
import { VOICE_LIMITS } from "../../shared/voice";
import type { ComputerVoiceBinding } from "../computer/taskBroker";
import { DesktopVoiceController } from "./desktopVoice";

const controllers: DesktopVoiceController[] = [];
afterEach(() => {
  for (const c of controllers.splice(0)) c.disconnect();
  vi.useRealTimers();
});
const tick = async () => {
  for (let i = 0; i < 30; i++) await Promise.resolve();
};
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
  let changed!: (update: DictationUpdate) => void;
  let sequence = 0;
  const recognize = (text: string, extra: Partial<DictationUpdate> = {}) =>
    changed({ id: "pipeline", sequence: ++sequence, text, ...extra });
  const dictation = {
    start: vi.fn(async () => ({ id: "pipeline" })),
    batch: vi.fn(async () => {}),
    finish: vi.fn(async () => {
      recognize("中文 instruction");
    }),
    cancel: vi.fn(async () => {}),
  };
  const release = vi.fn();
  const deps = {
    dictation: (receive: typeof changed) => {
      changed = receive;
      return dictation;
    },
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
  const record = async () => {
    const id = press();
    await tick();
    controller.started(7, id);
    return id;
  };
  const readyAudio = async () => {
    const id = await record();
    controller.released(1);
    return id;
  };
  return {
    controller,
    deps,
    dictation,
    release,
    press,
    record,
    readyAudio,
    recognize,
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
  it("reserves only on key down, drains the tail and submits once to the original binding", async () => {
    const f = fixture();
    expect(f.dictation.start).not.toHaveBeenCalled();
    const id = await f.record();
    f.recognize("first part");
    f.recognize("second part");
    expect(f.controller.snapshot().clip?.transcript).toBe("first part second part");
    expect(f.deps.submit).not.toHaveBeenCalled();
    await f.controller.batch(7, { id, sequence: 1, samples: new Float32Array(128) });
    expect(f.dictation.batch).toHaveBeenCalledWith(
      7,
      expect.objectContaining({ id: "pipeline", sequence: 1 }),
    );
    f.controller.released(1);
    f.controller.released(1);
    f.controller.press(1);
    await f.controller.transcribe(7, id);
    expect(f.dictation.start).toHaveBeenCalledExactlyOnceWith(7);
    expect(f.deps.submit).toHaveBeenCalledExactlyOnceWith(
      f.binding(),
      "first part second part 中文 instruction",
    );
    expect(f.controller.snapshot().clip).toBeUndefined();
    expect(f.controller.snapshot().drafts).toEqual([]);
    expect(f.release).toHaveBeenCalledOnce();
    await expect(f.controller.transcribe(7, id)).rejects.toThrow("VOICE_CANCELLED");
  });
  it("cancels an early release and rejects late preparation or microphone acquisition", async () => {
    const f = fixture();
    let resolve!: (value: { id: string }) => void;
    f.dictation.start.mockReturnValueOnce(
      new Promise((yes) => {
        resolve = yes;
      }),
    );
    const id = f.press();
    expect(f.controller.snapshot().clip?.captureReady).toBe(false);
    f.controller.released(1);
    resolve({ id: "pipeline" });
    await tick();
    expect(f.dictation.cancel).toHaveBeenCalledWith(7, "pipeline");
    expect(() => f.controller.started(7, id)).toThrow("VOICE_CANCELLED");
    expect(f.deps.submit).not.toHaveBeenCalled();
  });
  it("ignores stale gestures, duplicate edges, wrong owners and unsolicited completion", async () => {
    const f = fixture();
    const id = await f.record();
    f.controller.released(2);
    f.controller.cancelled(2);
    f.controller.cancelFor(8, id);
    expect(f.controller.snapshot().clip?.phase).toBe("recording");
    await expect(f.controller.transcribe(7, id)).rejects.toThrow("VOICE_CANCELLED");
    await expect(
      f.controller.batch(8, { id, sequence: 1, samples: new Float32Array(128) }),
    ).rejects.toThrow("VOICE_CANCELLED");
    f.controller.released(1);
    await expect(f.controller.transcribe(8, id)).rejects.toThrow("VOICE_CANCELLED");
    f.controller.cancelFor(7, id);
    expect(f.deps.submit).not.toHaveBeenCalled();
  });
  it("requires a trusted collector, visible owner, original task and available shortcut", () => {
    const f = fixture();
    f.controller.disconnect();
    f.controller.press(1);
    f.controller.ready(7);
    f.changeOwner(undefined);
    f.controller.press(1);
    f.changeOwner(7);
    f.changeBinding(undefined);
    f.controller.press(1);
    expect(f.dictation.start).not.toHaveBeenCalled();
  });
  it("retains the complete original draft when the task changes or a once-only submission fails", async () => {
    const f = fixture();
    const id = await f.readyAudio();
    f.deps.valid.mockResolvedValueOnce(false);
    await f.controller.transcribe(7, id);
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts).toEqual([
      { id, sessionId: "original", text: "中文 instruction", interrupted: false },
    ]);
    f.controller.acknowledge("old");
    expect(f.controller.snapshot().drafts).toHaveLength(1);
    f.controller.acknowledge(id);
    expect(f.controller.snapshot().drafts).toEqual([]);
    const g = fixture();
    const failed = await g.readyAudio();
    g.deps.submit.mockRejectedValueOnce(new Error("busy"));
    await g.controller.transcribe(7, failed);
    expect(g.deps.submit).toHaveBeenCalledOnce();
    expect(g.controller.snapshot().drafts).toHaveLength(1);
  });
  it("stops desktop input before microphone preparation during execution and only preserves text", async () => {
    const f = fixture();
    f.changeBinding({ ...f.binding(), interrupted: true });
    const id = f.press();
    expect(f.deps.pause).toHaveBeenCalledExactlyOnceWith(f.binding());
    await tick();
    f.controller.started(7, id);
    f.controller.released(1);
    await f.controller.transcribe(7, id);
    expect(f.deps.valid).not.toHaveBeenCalled();
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts[0]).toMatchObject({
      sessionId: "original",
      interrupted: true,
    });
  });
  it("keeps recognized words on cancellation and rejects late recognition and final delivery", async () => {
    const f = fixture();
    const id = await f.readyAudio();
    f.recognize("visible words");
    let resolve!: () => void;
    f.dictation.finish.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const result = f.controller.transcribe(7, id);
    f.controller.disconnect();
    f.recognize("late words");
    resolve();
    await result;
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts[0]).toMatchObject({
      sessionId: "original",
      text: "visible words",
    });
  });
  it("cancels independently of a pending final binding check", async () => {
    const f = fixture();
    const id = await f.readyAudio();
    let resolve!: (valid: boolean) => void;
    f.deps.valid.mockImplementationOnce(
      () =>
        new Promise((yes) => {
          resolve = yes;
        }),
    );
    const result = f.controller.transcribe(7, id);
    await tick();
    f.controller.cancel();
    resolve(true);
    await result;
    expect(f.deps.submit).not.toHaveBeenCalled();
    expect(f.controller.snapshot().drafts).toHaveLength(1);
  });
  it("holds beyond 30 seconds without submitting and still bounds preparation and tail transport", async () => {
    vi.useFakeTimers();
    const f = fixture();
    await f.record();
    await vi.advanceTimersByTimeAsync(95_000);
    expect(f.controller.snapshot().clip?.phase).toBe("recording");
    expect(f.deps.submit).not.toHaveBeenCalled();
    f.controller.released(1);
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.encodingMs);
    expect(f.controller.snapshot().clip).toBeUndefined();
    const g = fixture();
    g.press();
    await vi.advanceTimersByTimeAsync(VOICE_LIMITS.preparationMs);
    expect(g.controller.snapshot().clip).toBeUndefined();
  });
  it("reports silence and recognition failure without submitting, retaining earlier confirmed words", async () => {
    const f = fixture();
    const id = await f.readyAudio();
    f.dictation.finish.mockResolvedValueOnce();
    await f.controller.transcribe(7, id);
    expect(f.controller.snapshot().notice?.code).toBe("empty");
    expect(f.deps.submit).not.toHaveBeenCalled();
    const g = fixture();
    await g.record();
    g.recognize("kept");
    g.recognize("", { done: true, error: "VOICE_DISK_SPACE" });
    expect(g.controller.snapshot().notice?.code).toBe("VOICE_DISK_SPACE");
    expect(g.controller.snapshot().drafts[0].text).toBe("kept");
    expect(g.deps.submit).not.toHaveBeenCalled();
  });
});
