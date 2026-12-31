import { EventEmitter } from "node:events";
import { expect, vi } from "vitest";
import type { AgentCommand, AgentInput, AgentOutput } from "../shared/agent/protocol";

/** 只替换 Electron 子进程；请求登记、诊断和关停仍由主进程处理。 */
export function createSdkProcessFixture({ exitOnStop = true } = {}) {
  const events = new EventEmitter();
  const onRequest = vi.fn<(input: Extract<AgentInput, { kind: "request" }>) => void>();
  const exit = (code: number) => events.emit("exit", code);
  const child = Object.assign(events, {
    stdout: { resume: vi.fn() },
    stderr: new EventEmitter(),
    kill: vi.fn(),
    postMessage: vi.fn((input: AgentInput) => {
      if (input.kind === "request") onRequest(input);
      if (input.kind === "stop" && exitOnStop) queueMicrotask(() => exit(0));
    }),
  });
  return {
    child,
    onRequest,
    exit,
    emit: (message: AgentOutput) => child.emit("message", message),
    stderr: (chunk: string) => child.stderr.emit("data", Buffer.from(chunk)),
    requestId(command: AgentCommand): number {
      const input = child.postMessage.mock.lastCall?.[0];
      if (input?.kind !== "request") throw new Error("未收到 SDK 请求");
      expect(input.command).toStrictEqual(command);
      return input.id;
    },
  };
}
