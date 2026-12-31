import type { AgentInput, AgentOutput } from "../shared/agent/protocol";
import { ExtensionUiBridge } from "./extensionUiBridge";
import { closeNativeServiceClient, receiveServiceResult } from "./native/serviceClient";
import { type AgentRuntime, openRuntime } from "./sessionRuntime";
import { runTask } from "./standaloneTasks";

const port = process.parentPort;
const send = (output: AgentOutput) => port.postMessage(output);
const ui = new ExtensionUiBridge(send);
let opening: Promise<AgentRuntime> | undefined;
let task: Promise<void> | undefined;
const cancellation = new AbortController();
let stopping = false;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

async function stop(): Promise<void> {
  if (stopping) return;
  stopping = true;
  ui.close();
  cancellation.abort();
  try {
    await task;
    const runtime = await opening;
    await runtime?.dispose();
    closeNativeServiceClient();
    process.exit(0);
  } catch (error) {
    send({ kind: "error", message: errorMessage(error) });
    process.exit(1);
  }
}

async function invoke({ id, command }: Extract<AgentInput, { kind: "request" }>): Promise<void> {
  let answered = false;
  const respond = (data: unknown) => {
    if (answered || stopping) return;
    send({ kind: "result", id, ok: true, data });
    answered = true;
  };
  try {
    const runtime = await opening;
    if (stopping) return;
    if (!runtime) throw new Error("Agent not initialized");
    respond(await runtime.run(command, respond));
  } catch (error) {
    if (stopping) return;
    const message = errorMessage(error);
    // preflight 已经应答的 prompt 若随后抛错，不可再当作受理失败让用户重发。
    if (answered) send({ kind: "error", message });
    else send({ kind: "result", id, ok: false, error: message });
  }
}

// 不能串行 await 整轮，否则中断、插话和扩展对话框会排在它们要解开的操作之后。
port.on("message", ({ data }: { data: AgentInput }) => {
  if (stopping && data.kind !== "serviceResult") return;
  switch (data.kind) {
    case "serviceResult":
      receiveServiceResult(data);
      break;
    case "task":
      if (opening || task) return;
      task = runTask(data.task, cancellation.signal, (message) =>
        send({ kind: "progress", message }),
      ).then(
        (result) => send({ kind: "result", id: data.id, ok: true, data: result }),
        (error: unknown) =>
          send({ kind: "result", id: data.id, ok: false, error: errorMessage(error) }),
      );
      break;
    case "open":
      if (opening || task) return;
      opening = openRuntime(data.target, ui, send, stop);
      void opening.catch(() => setImmediate(stop));
      break;
    case "request":
      void invoke(data);
      break;
    case "answer":
      ui.answer(data.answer);
      break;
    case "stop":
      void stop();
      break;
  }
});
