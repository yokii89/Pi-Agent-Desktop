import path from "node:path";
import { StringDecoder } from "node:string_decoder";
import { setTimeout as delay } from "node:timers/promises";
import { stripVTControlCharacters } from "node:util";
import { t } from "../../shared/i18n";

const MAX_DIAGNOSTIC = 2000;
const MAX_SEEN = 128;
// stderr 没有记录分隔符。给同一次 console.error 的续行和独立管道上的 RPC 回包留出合并窗口。
const WARNING_IDLE_MS = 50;

function extensionSummary(record: Record<string, unknown>): string | null {
  if (typeof record.error !== "string") return null;
  const filename =
    typeof record.extensionPath === "string" ? path.win32.basename(record.extensionPath) : "";
  const name = /^[\p{L}\p{N}_.@ -]{1,80}$/u.test(filename) ? filename : "?";
  const event =
    typeof record.event === "string" && /^[\w.-]{1,64}$/.test(record.event) ? record.event : "?";
  // 路径可能含空格，宁可省略余文也不把路径尾部或内联调用栈送到渲染层。
  const summary = stripVTControlCharacters(record.error.slice(0, 1000))
    .split(/[\r\n\u2028\u2029]|\s+at\s+\S+\s*\(/, 1)[0]
    .replace(/(?:file:|[a-z]:[\\/]|[\\/]).*$/i, "…")
    .trim()
    .slice(0, 240);
  return summary ? t("session.diagnostic.extensionError", { name, event, summary }) : null;
}

/** 每个 RPC 子进程独享一个诊断器，短连只消费模型提示，不产生会话事件。 */
export class PiDiagnostics {
  private readonly decoder = new StringDecoder("utf8");
  private readonly seen = new Set<string>();
  private line = "";
  private warning = "";
  private timer?: ReturnType<typeof setTimeout>;
  private modelHint = "";

  constructor(
    private readonly notice?: (message: string) => void,
    private readonly error?: (message: string) => void,
  ) {}

  /** 只接受经过投影的扩展错误，不透传扩展事件或调试对象。 */
  extensionError(record: Record<string, unknown>): void {
    const message = extensionSummary(record);
    if (message) this.report(message);
  }

  /** stderr 按 LF 分行，超长行仍消费到行尾，避免把截断后的余文当新错误。 */
  write(chunk: Buffer): void {
    const lines = this.decoder.write(chunk).split("\n");
    for (const [index, part] of lines.entries()) {
      if (index > 0) this.consumeLine();
      this.line += part.slice(0, MAX_DIAGNOSTIC - this.line.length);
    }
    if (this.warning) {
      clearTimeout(this.timer);
      this.timer = setTimeout(() => this.flush(), WARNING_IDLE_MS);
    }
  }

  /** 正常结束和进程退出都可能先到，重复调用不重复下发。 */
  end(): void {
    this.line += this.decoder.end();
    this.consumeLine();
    this.flush();
  }

  /** 配置重载后重新收集首条提示，同一实例已展示的通知仍去重。 */
  resetModelHint(): void {
    this.flush();
    this.modelHint = "";
  }

  /** 仅空结果等待可能晚到的 stderr；有可用模型时即使回退过也正常返回。 */
  async checkModelList(data: unknown): Promise<unknown> {
    const models = data && typeof data === "object" && "models" in data ? data.models : null;
    if (Array.isArray(models) && models.length > 0) return data;
    await delay(WARNING_IDLE_MS);
    this.flush();
    if (this.modelHint) throw new Error(this.modelHint);
    return data;
  }

  private consumeLine(): void {
    const raw = stripVTControlCharacters(this.line);
    this.line = "";
    const line = raw.trim();
    if (!line) return;
    if (/^Warning:/i.test(line)) {
      this.flush();
      this.warning = line;
    } else if (
      this.warning &&
      !/^(?:\w*Error|Fatal):/i.test(line) &&
      (/^\s/.test(raw) ||
        /^(?:File:|Unknown schema error$|Provider "[^"]+":|Availability refresh:)/i.test(line))
    ) {
      this.warning = `${this.warning}\n${line}`.slice(0, MAX_DIAGNOSTIC);
    } else {
      this.flush();
      this.error?.(line);
    }
  }

  private flush(): void {
    clearTimeout(this.timer);
    const message = this.warning;
    if (!message) return;
    this.warning = "";
    if (
      !this.modelHint &&
      /\b(?:models?|providers?|auth|credentials?|api key|settings\.json)\b/i.test(message)
    ) {
      const detail = message
        .replace(/^Warning:\s*/i, "")
        .split(/\n(?:File:|.*(?:models|providers)\.md$)/im, 1)[0]
        .replace(/\s+See:$/i, "");
      this.modelHint = t("session.diagnostic.models", { detail: detail.slice(0, 500) });
    }
    this.report(message);
  }

  private report(message: string): void {
    if (!this.notice || this.seen.has(message)) return;
    if (this.seen.size >= MAX_SEEN) this.seen.delete(this.seen.values().next().value ?? "");
    this.seen.add(message);
    this.notice(message);
  }
}
