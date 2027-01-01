import type { ChildProcessWithoutNullStreams } from "node:child_process";
import { EventEmitter } from "node:events";
import { join } from "node:path";
import { PassThrough } from "node:stream";
import { afterEach, describe, expect, it, vi } from "vitest";
import {
  COMPUTER_LIMITS,
  type ComputerObservation,
  isComputerResult,
  observationPoint,
  parseComputerMessage,
} from "../../shared/computer/protocol";
import { ComputerFrameDecoder, encodeComputerRequest } from "./framing";
import { ComputerHelperClient } from "./helperClient";
import { computerHelperPath } from "./helperPath";

const hello = {
  protocolVersion: 2,
  phase: "p2",
  epoch: 0,
  capabilities: [
    "windows",
    "windowCapture",
    "uiaRead",
    "holdToTalk",
    "configurableVoice",
    "stop",
    "foregroundInput",
    "takeover",
    "inputGuardian",
    "backgroundUia",
    "uiaLocate",
    "guideOverlay",
  ],
  fixtureInput: false,
  maxRequestBytes: COMPUTER_LIMITS.requestBytes,
  maxResponseBytes: COMPUTER_LIMITS.responseBytes,
};

function fakeHelper() {
  const child = Object.assign(new EventEmitter(), {
    stdin: new PassThrough(),
    stdout: new PassThrough(),
    stderr: new PassThrough(),
    kill: vi.fn(),
  });
  const requests: Record<string, unknown>[] = [];
  const frames = new ComputerFrameDecoder();
  const reply = (id: unknown, data: unknown) =>
    child.stdout.write(encodeComputerRequest({ v: 2, id, ok: true, data }));
  child.stdin.on("data", (chunk: Buffer) => {
    for (const req of frames.push(chunk)) {
      const request = req as Record<string, unknown>;
      requests.push(request);
      if (request.method === "hello") reply(request.id, hello);
    }
  });
  return {
    child,
    requests,
    reply,
    client: new ComputerHelperClient(child as unknown as ChildProcessWithoutNullStreams),
  };
}

afterEach(() => vi.useRealTimers());

describe("computer helper protocol", () => {
  it("requires gesture identities on voice edges and negotiates configurable shortcuts", () => {
    for (const event of ["voicePressed", "voiceReleased", "voiceCancelled"]) {
      expect(() => parseComputerMessage({ v: 2, event, epoch: 1, atMs: 2 })).toThrow();
      expect(parseComputerMessage({ v: 2, event, epoch: 1, atMs: 2, gestureId: 3 })).toMatchObject({
        event,
        gestureId: 3,
      });
    }
    expect(
      isComputerResult("hello", {
        ...hello,
        capabilities: hello.capabilities.filter((c) => c !== "configurableVoice"),
      }),
    ).toBe(false);
    expect(isComputerResult("voiceShortcut", null)).toBe(true);
  });
  it("decodes every split boundary and coalesced frames without accepting invalid lengths or UTF8", () => {
    const value = { v: 1, id: "请求" };
    const bytes = encodeComputerRequest(value);
    for (let split = 1; split < bytes.length; split++) {
      const decoder = new ComputerFrameDecoder();
      expect([
        ...decoder.push(bytes.subarray(0, split)),
        ...decoder.push(bytes.subarray(split)),
      ]).toEqual([value]);
      decoder.end();
    }
    expect(new ComputerFrameDecoder().push(Buffer.concat([bytes, bytes]))).toEqual([value, value]);
    const tooBig = Buffer.alloc(4);
    tooBig.writeUInt32BE(COMPUTER_LIMITS.responseBytes + 1);
    expect(() => new ComputerFrameDecoder().push(tooBig)).toThrow(/frame size/);
    expect(() => new ComputerFrameDecoder().push(Buffer.from([0, 0, 0, 1, 255]))).toThrow();
    const truncated = new ComputerFrameDecoder();
    truncated.push(bytes.subarray(0, -1));
    expect(() => truncated.end()).toThrow(/Truncated/);
    expect(() => encodeComputerRequest({ text: "x".repeat(COMPUTER_LIMITS.requestBytes) })).toThrow(
      /too large/,
    );
  });

  it("requires an exact version and bounded capability/image results", () => {
    expect(isComputerResult("hello", hello)).toBe(true);
    expect(isComputerResult("hello", { ...hello, protocolVersion: 1 })).toBe(false);
    expect(isComputerResult("hello", { ...hello, capabilities: ["stop"] })).toBe(false);
    expect(
      isComputerResult("windows", [
        {
          target: { pid: 5, created: "123456789012345678", hwnd: "-123" },
          title: "fixture",
          bounds: [-1920, 0, 100, 50],
          dpi: 144,
        },
      ]),
    ).toBe(true);
    expect(() =>
      parseComputerMessage({ v: 1, id: "1", ok: false, error: "secret contents" }),
    ).toThrow();
    expect(() => parseComputerMessage({ v: 1, event: "stopped", epoch: 2, atMs: 1 })).toThrow();
    const observation = {
      geometry: { width: 500, height: 250, bounds: [-1920, -200, 1000, 500] },
    } as ComputerObservation;
    expect(observationPoint(observation, 25, 100)).toEqual({ x: -1870, y: 0 });
    expect(() => observationPoint(observation, 500, 0)).toThrow();
    expect(
      computerHelperPath({
        packaged: true,
        appPath: "unused/app.asar",
        resourcesPath: "resources",
      }),
    ).toBe(join("resources", "computer", "pidesk-computer.exe"));
  });

  it("sends stop without waiting for an observation and discards its late reply", async () => {
    const h = fakeHelper();
    try {
      await h.client.ready;
      const observed = h.client.request("windows", undefined);
      const cancelled = expect(observed).rejects.toThrow(/cancelled/);
      await Promise.resolve();
      const observationId = h.requests.at(-1)?.id;
      const stopped = h.client.stop();
      expect(h.requests.at(-1)?.method).toBe("stop");
      h.reply(h.requests.at(-1)?.id, { epoch: 1, stoppedAtMs: 5 });
      await stopped;
      await cancelled;
      h.reply(observationId, []);
      const next = h.client.request("windows", undefined);
      await Promise.resolve();
      expect(h.requests.at(-1)?.epoch).toBe(1);
      h.reply(h.requests.at(-1)?.id, []);
      await expect(next).resolves.toEqual([]);
    } finally {
      h.client.dispose();
    }
  });

  it("propagates AbortSignal into a native stop and invalidates requests on hook stop", async () => {
    const h = fakeHelper();
    try {
      await h.client.ready;
      const abort = new AbortController();
      const work = h.client.request("windows", undefined, abort.signal);
      const rejected = expect(work).rejects.toThrow(/cancelled/);
      await Promise.resolve();
      abort.abort();
      expect(h.requests.at(-1)?.method).toBe("stop");
      h.reply(h.requests.at(-1)?.id, { epoch: 1, stoppedAtMs: 5 });
      await rejected;
      await Promise.resolve();
      await Promise.resolve();
      const next = h.client.request("windows", undefined);
      const cancelled = expect(next).rejects.toThrow(/cancelled/);
      await Promise.resolve();
      await Promise.resolve();
      h.child.stdout.write(encodeComputerRequest({ v: 2, event: "stopped", epoch: 2, atMs: 6 }));
      await cancelled;
    } finally {
      h.client.dispose();
    }
  });

  it("kills an unresponsive helper and settles all pending promises", async () => {
    vi.useFakeTimers();
    const h = fakeHelper();
    try {
      await h.client.ready;
      const work = h.client.request("windows", undefined);
      const rejected = expect(work).rejects.toThrow(/timed out/);
      await Promise.resolve();
      await vi.advanceTimersByTimeAsync(COMPUTER_LIMITS.requestTimeoutMs);
      await rejected;
      expect(h.child.kill).toHaveBeenCalledOnce();
      await expect(h.client.request("windows", undefined)).rejects.toThrow(/closed/);
    } finally {
      h.client.dispose();
    }
  });
});
