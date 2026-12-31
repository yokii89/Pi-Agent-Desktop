import { t } from "../../../shared/i18n";
import { publicUrl, WebError } from "./address";
import { requestText, type SearchRequest } from "./network";

const keyNames = {
  brave: "BRAVE_SEARCH_API_KEY",
  tavily: "TAVILY_API_KEY",
  serper: "SERPER_API_KEY",
  exa: "EXA_API_KEY",
  youcom: "YOUCOM_API_KEY",
  jina: "JINA_API_KEY",
  firecrawl: "FIRECRAWL_API_KEY",
  perplexity: "PERPLEXITY_API_KEY",
  searxng: "SEARXNG_API_KEY",
  ollama: "OLLAMA_API_KEY",
} as const;

type Provider = keyof typeof keyNames;
export const providerNames = Object.keys(keyNames) as Provider[];
interface ProviderConfig {
  name: Provider;
  key: string;
  endpoint?: URL;
}

const localhost = new Set(["localhost", "127.0.0.1", "[::1]", "0.0.0.0"]);

function invalidProvider() {
  return new WebError(t("nativeWeb.invalidProvider"));
}

function selfHostedUrl(value: string, key: string): URL {
  if (!URL.canParse(value) || value.length > 4096) throw invalidProvider();
  const url = new URL(value);
  if (
    (url.protocol !== "https:" && url.protocol !== "http:") ||
    url.username ||
    url.password ||
    url.search ||
    url.hash ||
    (url.protocol === "http:" && key && !localhost.has(url.hostname))
  )
    throw invalidProvider();
  return url;
}

/** 自动模式按列表顺序选首个已配置服务，不探测本机端口，也不在失败时向其他服务重发搜索词。 */
export function resolveProvider(selection: string, env: NodeJS.ProcessEnv): ProviderConfig {
  const name =
    selection === "auto"
      ? providerNames.find((id) => {
          if (id === "searxng") return env.SEARXNG_URL?.trim();
          return env[keyNames[id]]?.trim() || (id === "ollama" && env.OLLAMA_HOST?.trim());
        })
      : providerNames.find((id) => selection === id);
  if (!name) {
    if (selection !== "auto") throw invalidProvider();
    throw new WebError(t("nativeWeb.noProvider"));
  }
  const key = env[keyNames[name]]?.trim() ?? "";
  const missing = (variable: string) => new WebError(t("nativeWeb.missing", { name: variable }));
  if (name === "searxng") {
    const url = env.SEARXNG_URL?.trim();
    if (!url) throw missing("SEARXNG_URL");
    return { name, key, endpoint: selfHostedUrl(url, key) };
  }
  if (name === "ollama" && env.OLLAMA_HOST?.trim()) {
    return { name, key, endpoint: selfHostedUrl(env.OLLAMA_HOST.trim(), key) };
  }
  if (!key) throw missing(keyNames[name]);
  return { name, key };
}

/** 搜索请求只使用指定服务的凭据；调用参数不能指定 API 地址。 */
export function searchRequest(config: ProviderConfig, query: string, count: number): SearchRequest {
  const { name, key, endpoint } = config;
  const bearer: Record<string, string> = key ? { Authorization: `Bearer ${key}` } : {};
  const post = (url: string, params: object, headers = bearer): SearchRequest => ({
    url: new URL(url),
    headers,
    body: JSON.stringify(params),
    selfHosted: !!endpoint,
  });
  const input = { query, max_results: count };
  switch (name) {
    case "brave": {
      const url = new URL("https://api.search.brave.com/res/v1/web/search");
      url.searchParams.set("q", query);
      url.searchParams.set("count", String(count));
      return { url, headers: { "X-Subscription-Token": key } };
    }
    case "tavily":
      return post("https://api.tavily.com/search", input);
    case "serper":
      return post(
        "https://google.serper.dev/search",
        { q: query, num: count },
        { "X-API-KEY": key },
      );
    case "exa":
      return post(
        "https://api.exa.ai/search",
        { query, numResults: count, contents: { text: { maxCharacters: 300 } } },
        { "x-api-key": key },
      );
    case "youcom":
      return post("https://ydc-index.io/v1/search", { query, count }, { "X-API-Key": key });
    case "jina": {
      const url = new URL(`https://s.jina.ai/${encodeURIComponent(query)}`);
      url.searchParams.set("num", String(count));
      return { url, headers: bearer };
    }
    case "firecrawl":
      return post("https://api.firecrawl.dev/v1/search", { query, limit: count });
    case "perplexity":
      return post("https://api.perplexity.ai/search", input);
    case "searxng": {
      if (!endpoint) throw invalidProvider();
      const url = new URL(endpoint);
      url.pathname = `${url.pathname.replace(/\/$/, "")}/search`;
      url.searchParams.set("q", query);
      url.searchParams.set("format", "json");
      return { url, headers: bearer, selfHosted: true };
    }
    case "ollama": {
      const url = new URL(endpoint ?? "https://ollama.com");
      const path = localhost.has(url.hostname) ? "/api/experimental/web_search" : "/api/web_search";
      url.pathname = url.pathname.replace(/\/$/, "") + path;
      return post(url.href, input);
    }
  }
}

function record(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function text(value: unknown, length: number): string {
  return typeof value === "string" ? value.slice(0, length).replace(/\s+/g, " ").trim() : "";
}

/** 仅保留可展示的结果字段，不回传厂商的原始响应、调试信息或可能回显的密钥。 */
export function searchResults(config: ProviderConfig, payload: unknown, count: number) {
  const raw = record(payload);
  let rows = raw.results;
  switch (config.name) {
    case "brave":
      rows = record(raw.web).results;
      break;
    case "serper":
      rows = raw.organic;
      break;
    case "youcom":
      rows = record(raw.results).web;
      break;
    case "jina":
      rows = Array.isArray(raw.data) ? raw.data : record(raw.data).results;
      break;
    case "firecrawl":
      rows = raw.data;
      break;
  }
  if (raw.error || raw.success === false || !Array.isArray(rows))
    throw new WebError(t("nativeWeb.failed"));
  const results: { title: string; url: string; snippet: string }[] = [];
  for (const value of rows.slice(0, 100)) {
    const item = record(value);
    const link = item.url ?? item.link;
    if (typeof link !== "string" || link.length > 2048) continue;
    let url: URL;
    try {
      url = publicUrl(link);
    } catch {
      continue;
    }
    const title = text(item.title, 200) || url.hostname;
    const snippet = text(
      (Array.isArray(item.snippets) && item.snippets[0]) ||
        item.snippet ||
        item.description ||
        item.content ||
        item.text,
      800,
    );
    if (
      config.key &&
      [title, snippet, url.href].some(
        (field) => field.includes(config.key) || field.includes(encodeURIComponent(config.key)),
      )
    )
      continue;
    results.push({ title, url: url.href, snippet });
    if (results.length >= count) break;
  }
  return results;
}

/** 单次查询的 provider 覆盖不修改桌面配置。 */
export async function searchWeb(
  selection: string,
  query: string,
  maxResults: number | undefined,
  signal: AbortSignal,
) {
  const config = resolveProvider(selection, process.env);
  query = query.trim();
  if (!query || query.length > 2048) throw new WebError(t("nativeWeb.invalidQuery"));
  const count = Math.min(10, Math.max(1, Math.trunc(maxResults ?? 5)));
  const { text } = await requestText(searchRequest(config, query, count), signal);
  const results = searchResults(config, JSON.parse(text), count);
  return { query, backend: config.name, resultCount: results.length, results };
}
