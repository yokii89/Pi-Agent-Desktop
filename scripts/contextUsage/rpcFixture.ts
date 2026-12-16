import { corpus, stats } from "./fixtures";

let serialized = { stats: "", messages: "", commands: "" };
let sizes = { stats: 0, messages: 0, commands: 0 };
export const traffic = { calls: 0, bytes: 0 };

/** 模拟 JSONL 响应解码，不引入磁盘、网络或进程调度延迟。 */
export function configureRpc(turns: number): void {
  const data = corpus(turns);
  serialized = {
    stats: JSON.stringify(stats),
    messages: JSON.stringify({ messages: data.messages }),
    commands: JSON.stringify({ commands: data.commands }),
  };
  const encoder = new TextEncoder();
  sizes = {
    stats: encoder.encode(serialized.stats).byteLength,
    messages: encoder.encode(serialized.messages).byteLength,
    commands: encoder.encode(serialized.commands).byteLength,
  };
  traffic.calls = 0;
  traffic.bytes = 0;
}

function read(key: keyof typeof serialized): unknown {
  traffic.calls += 1;
  traffic.bytes += sizes[key];
  return JSON.parse(serialized[key]);
}

export async function fetchSessionStats(): Promise<unknown> {
  return read("stats");
}
export async function fetchSessionMessages(): Promise<unknown[]> {
  return (read("messages") as { messages: unknown[] }).messages;
}
export async function fetchSlashCommands(): Promise<unknown> {
  return read("commands");
}
export function hasSession(): boolean {
  return true;
}
