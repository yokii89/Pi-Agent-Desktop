import type { PiImageContent, QueueIntent, SessionUiRespondRequest } from "../ipc";
import type { NativeServiceCall, NativeServiceResult } from "../nativeServices";
import type { PromptOrigin } from "./inputOrigin";

/** 仅主进程可确定启动目标；一个端口绑定一个实例，不能用请求跨会话寻址。 */
export type AgentTarget =
  | { kind: "create" }
  | { kind: "resume"; file: string }
  | { kind: "fork"; sourceFile: string; newId: string }
  | { kind: "models" }
  | { kind: "worker"; extensionPaths: string[] };

/** 无会话的一次性任务，参数在启动时绑定，存活会话不接受这些操作。 */
export type AgentTask =
  | { op: "exportFile"; file: string; outputPath: string }
  | { op: "probeMcp" }
  | { op: "package"; action: "install" | "remove"; source: string; local: boolean };

/** 桌面会话操作。这里不引用上游类型，也不接受任意 CLI 参数或方法名。 */
export type AgentCommand =
  | {
      op: "telegram";
      action: "update" | "stop";
      profile?: string;
      update?: unknown;
      batch?: unknown[];
    }
  | { op: "state" | "messages" | "commands" | "stats" | "models" | "thinkingLevels" }
  | {
      op: "prompt";
      message: string;
      images?: PiImageContent[];
      streamingBehavior?: QueueIntent;
      origin?: PromptOrigin;
      requireIdle?: boolean;
    }
  | { op: "abort" | "clearQueue" | "compact" }
  | { op: "guideFeedback"; message: string; inputId: string; callId: string; origin: PromptOrigin }
  | { op: "setModel"; provider: string; modelId: string }
  | { op: "setThinking"; level: string }
  | { op: "rename"; name: string }
  | { op: "exportHtml"; outputPath: string }
  | { op: "reload" };

export type AgentAnswer = Omit<SessionUiRespondRequest, "sessionId">;

/** 对话框应答和停止不排在耗时的初始化、prompt 或压缩后面。 */
export type AgentInput =
  | { kind: "serviceResult"; id: number; ok: true; data: NativeServiceResult }
  | { kind: "serviceResult"; id: number; ok: false; error: string }
  | { kind: "open"; target: AgentTarget }
  | { kind: "task"; id: number; task: AgentTask }
  | { kind: "request"; id: number; command: AgentCommand }
  | { kind: "answer"; answer: AgentAnswer }
  | { kind: "stop" };

/** 扩展可影响的内容在主进程用现有白名单和对话框登记表再次校验。 */
export type AgentOutput =
  | { kind: "computerAccessChanged" }
  | { kind: "service"; id: number; call: NativeServiceCall }
  | { kind: "result"; id: number; ok: true; data: unknown }
  | { kind: "result"; id: number; ok: false; error: string }
  | { kind: "event"; event: unknown }
  | { kind: "ui"; request: unknown }
  | { kind: "dismiss"; id: string; reason: "session" | "timeout" }
  | { kind: "extensionError"; detail: Record<string, unknown> }
  | { kind: "warning" | "error" | "progress"; message: string };

/** 只跨进程传送桌面消费的事件，不传 entry_appended、内部日志和未识别的新事件。 */
export const SESSION_EVENT_TYPES: ReadonlySet<string> = new Set([
  "agent_start",
  "agent_end",
  "agent_settled",
  "queue_update",
  "thinking_level_changed",
  "message_start",
  "message_update",
  "message_end",
  "session_info_changed",
  "tool_execution_start",
  "tool_execution_update",
  "tool_execution_end",
  "auto_retry_start",
  "auto_retry_end",
  "compaction_start",
  "compaction_end",
]);
