import { request as httpRequest, type IncomingMessage } from "node:http";
import { request as httpsRequest } from "node:https";
import { addAbortSignal } from "node:stream";
import { t } from "../../../shared/i18n";
import { publicLookup, publicUrl, WebError } from "./address";

const MAX_BYTES = 2 * 1024 * 1024;
const MAX_REDIRECTS = 4;
const MAX_TIME_MS = 20_000;

export interface SearchRequest {
  url: URL;
  headers: Record<string, string>;
  body?: string;
  selfHosted?: boolean;
}

/** 搜索和网页读取共用单次总预算，所有跳转与响应流均受同一信号约束。 */
export async function withDeadline<T>(
  caller: AbortSignal | undefined,
  run: (signal: AbortSignal) => Promise<T>,
): Promise<T> {
  const deadline = AbortSignal.timeout(MAX_TIME_MS);
  const signal = caller ? AbortSignal.any([caller, deadline]) : deadline;
  try {
    signal.throwIfAborted();
    return await run(signal);
  } catch (error) {
    if (caller?.aborted) throw new Error(t("nativeWeb.aborted"));
    if (deadline.aborted) throw new Error(t("nativeWeb.timeout"));
    if (error instanceof WebError) throw error;
    throw new Error(t("nativeWeb.failed"));
  }
}

function open(url: URL, signal: AbortSignal, search?: SearchRequest): Promise<IncomingMessage> {
  return new Promise((resolve, reject) => {
    const request = url.protocol === "https:" ? httpsRequest : httpRequest;
    const req = request(
      url,
      {
        signal,
        agent: false,
        lookup: search?.selfHosted ? undefined : publicLookup,
        method: search?.body ? "POST" : "GET",
        headers: {
          "User-Agent": "PiDesk/1.0",
          "Accept-Encoding": "identity",
          Accept: search
            ? "application/json"
            : "text/html,application/xhtml+xml,text/plain,application/json,text/*;q=0.8",
          ...(search?.body && { "Content-Type": "application/json" }),
          ...search?.headers,
        },
      },
      resolve,
    );
    req.once("error", reject);
    req.end(search?.body);
  });
}

async function readText(response: IncomingMessage, signal: AbortSignal) {
  const header = response.headers["content-type"] ?? "";
  const contentType = header.split(";", 1)[0].trim().toLowerCase();
  const encoding = response.headers["content-encoding"]?.toLowerCase();
  if (
    (encoding && encoding !== "identity") ||
    !/^(?:text\/[\w.+-]+|application\/(?:[\w.-]+\+)?(?:json|xml|javascript|markdown))$/.test(
      contentType,
    )
  ) {
    throw new WebError(t("nativeWeb.notText"));
  }
  const tooLarge = () => new WebError(t("nativeWeb.tooLarge"));
  if (Number(response.headers["content-length"]) > MAX_BYTES) throw tooLarge();
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of addAbortSignal(signal, response)) {
    size += chunk.length;
    if (size > MAX_BYTES) throw tooLarge();
    chunks.push(chunk);
  }
  const charset = /;\s*charset\s*=\s*["']?([\w-]+)/i.exec(header)?.[1];
  const text = new TextDecoder(charset).decode(Buffer.concat(chunks));
  if (text.includes("\0")) throw new WebError(t("nativeWeb.notText"));
  return { text, contentType, contentLength: size };
}

/** 搜索凭据只发送给初始服务，绝不随重定向转发。网页访问没有请求头或目标地址覆盖入口。 */
export async function requestText(target: string | SearchRequest, signal: AbortSignal) {
  const search = typeof target === "string" ? undefined : target;
  let url = typeof target === "string" ? publicUrl(target) : target.url;
  if (search && !search.selfHosted) url = publicUrl(url.href);
  for (let redirects = 0; ; redirects++) {
    signal.throwIfAborted();
    const response = await open(url, signal, search);
    try {
      const status = response.statusCode ?? 0;
      if (!search && [301, 302, 303, 307, 308].includes(status) && response.headers.location) {
        if (redirects >= MAX_REDIRECTS) throw new WebError(t("nativeWeb.redirects"));
        url = publicUrl(response.headers.location, url);
        continue;
      }
      if (status < 200 || status >= 300) throw new WebError(t("nativeWeb.httpError", { status }));
      return await readText(response, signal);
    } finally {
      response.destroy();
    }
  }
}
