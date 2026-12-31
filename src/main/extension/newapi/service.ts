import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, unlink, writeFile } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join } from "node:path";
import type { ThinkingLevel } from "@earendil-works/pi-ai";
import type {
  CacheFile,
  CodexImport,
  ModelDef,
  NewApiCatalog,
  NewApiRequest,
  NewApiResult,
  ResolvedNewApiCredentials,
  StoredOAuth,
} from "../../../shared/nativeNewApi";
import type { NewApiApiType } from "../../../shared/newapiHelpers";
import {
  extractApiKeyFromCodexAuth,
  extractTomlString,
  isNewApiApiType,
  mapReasoningEffort,
  mapWireApi,
  normalizeBaseUrl,
  normalizeEndpointTypes,
  stubModelDef,
} from "../../../shared/newapiHelpers";

const PROVIDER_NAME = "newapi";
const ENV_BASE_URL = "NEWAPI_BASE_URL";
const ENV_API_KEY = "NEWAPI_API_KEY";
const CACHE_FILENAME = "newapi-models.json";
const DEFAULT_TIMEOUT_MS = 10_000;
const CACHE_SCHEMA_VERSION = 3;
const DEFAULT_CONTEXT_WINDOW = 1_000_000;
const DEFAULT_MAX_TOKENS = 65_536;
type ModelsListResponse = {
  data?: { id?: string; name?: string; supported_endpoint_types?: unknown }[];
};

/** Application-owned configuration, discovery and atomic cache storage. No SDK is loaded here. */
export function createNewApiService(agentDir: string, env: NodeJS.ProcessEnv = process.env) {
  function fingerprint(value: string): string {
    return createHash("sha256").update(value).digest("hex").slice(0, 16);
  }

  function getCachePath(filename: string = CACHE_FILENAME): string {
    return join(agentDir, filename);
  }

  function getAuthPath(): string {
    return join(agentDir, "auth.json");
  }

  function getCodexDir(): string {
    return join(homedir(), ".codex");
  }

  function getCodexAuthPath(): string {
    return join(getCodexDir(), "auth.json");
  }

  function getCodexConfigPath(): string {
    return join(getCodexDir(), "config.toml");
  }

  function withTimeout(timeoutMs: number, signal?: AbortSignal) {
    const controller = new AbortController();
    const onAbort = () => controller.abort(signal?.reason);
    signal?.addEventListener("abort", onAbort, { once: true });
    const timer = setTimeout(
      () => controller.abort(new Error(`Timed out after ${timeoutMs}ms`)),
      timeoutMs,
    );
    return {
      signal: controller.signal,
      cancel: () => {
        clearTimeout(timer);
        signal?.removeEventListener("abort", onAbort);
      },
    };
  }

  function looksLikeHtml(body: string, contentType: string | null): boolean {
    const ct = (contentType ?? "").toLowerCase();
    if (ct.includes("text/html")) return true;
    const trimmed = body.trimStart().toLowerCase();
    return trimmed.startsWith("<!doctype") || trimmed.startsWith("<html");
  }

  async function fetchJson(
    url: string,
    apiKey: string,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<{ ok: true; data: unknown } | { ok: false; status: number; error: string }> {
    const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
    const { signal, cancel } = withTimeout(timeoutMs, options.signal);
    try {
      const response = await fetch(url, {
        headers: {
          Authorization: `Bearer ${apiKey}`,
          Accept: "application/json",
        },
        signal,
        // Avoid following host redirects into SPA HTML (common on New API frontends).
        redirect: "manual",
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location") ?? "(none)";
        return {
          ok: false,
          status: response.status,
          error: `Redirected to ${location}. Use the API host (not the UI host) as base URL.`,
        };
      }

      const text = await response.text();
      const contentType = response.headers.get("content-type");

      if (!response.ok) {
        const preview = text.slice(0, 200).replace(/\s+/g, " ");
        return {
          ok: false,
          status: response.status,
          error: preview || `HTTP ${response.status}`,
        };
      }

      if (looksLikeHtml(text, contentType)) {
        return {
          ok: false,
          status: response.status,
          error: `Expected JSON from ${url} but received HTML. Check base URL (API root, not UI).`,
        };
      }

      try {
        return { ok: true, data: JSON.parse(text) as unknown };
      } catch {
        const preview = text.slice(0, 120).replace(/\s+/g, " ");
        return {
          ok: false,
          status: response.status,
          error: `Invalid JSON from ${url}: ${preview}`,
        };
      }
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      return { ok: false, status: 0, error: message };
    } finally {
      cancel();
    }
  }

  const VISION_HINT_PATTERN =
    /(?:^|[-_/.:])(?:gpt-4o|gpt-4\.1|gpt-5|claude-3|claude-4|gemini|vision|vl)(?:$|[-_/.:])/i;

  function guessVision(id: string): boolean {
    return VISION_HINT_PATTERN.test(id);
  }

  function mapModel(entry: {
    id?: string;
    name?: string;
    supported_endpoint_types?: unknown;
  }): ModelDef | undefined {
    const id = entry.id?.trim();
    if (!id) return undefined;
    return {
      id,
      name: entry.name?.trim() || id,
      // Fallback for ids absent from pi-ai's built-in catalog: keep Shift+Tab
      // thinking available and keep the vision heuristic below. Composed models
      // use the catalog's reasoning/input/context when the exact id matches
      // (see capabilities.ts).
      reasoning: true,
      input: guessVision(id) ? ["text", "image"] : ["text"],
      cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
      contextWindow: DEFAULT_CONTEXT_WINDOW,
      maxTokens: DEFAULT_MAX_TOKENS,
      supportedEndpointTypes: normalizeEndpointTypes(entry.supported_endpoint_types),
    };
  }

  async function discoverModels(
    baseUrl: string,
    apiKey: string,
    options: { timeoutMs?: number; signal?: AbortSignal } = {},
  ): Promise<ModelDef[]> {
    const base = normalizeBaseUrl(baseUrl);
    const result = await fetchJson(`${base}/v1/models`, apiKey, options);
    if (!result.ok) {
      throw new Error(`/v1/models failed (${result.status || "network"}): ${result.error}`);
    }

    const payload = result.data as ModelsListResponse;
    const list = Array.isArray(payload?.data) ? payload.data : [];
    const models = list.map(mapModel).filter((m): m is ModelDef => m !== undefined);
    if (models.length === 0) {
      throw new Error("/v1/models returned no models. Check API key permissions.");
    }
    return models;
  }

  async function readCache(filename: string = CACHE_FILENAME): Promise<CacheFile | undefined> {
    try {
      const raw = await readFile(getCachePath(filename), "utf8");
      const parsed = JSON.parse(raw) as CacheFile;
      if (
        parsed.schemaVersion !== CACHE_SCHEMA_VERSION ||
        typeof parsed.baseUrl !== "string" ||
        typeof parsed.apiKeyFingerprint !== "string" ||
        typeof parsed.fetchedAt !== "number" ||
        !Array.isArray(parsed.models)
      ) {
        return undefined;
      }
      return parsed;
    } catch {
      return undefined;
    }
  }

  async function writeCacheFile(
    cache: CacheFile,
    filename: string = CACHE_FILENAME,
  ): Promise<void> {
    const path = getCachePath(filename);
    await mkdir(dirname(path), { recursive: true });
    const tmp = `${path}.${randomUUID()}.tmp`;
    await writeFile(
      tmp,
      JSON.stringify({ ...cache, schemaVersion: CACHE_SCHEMA_VERSION }, null, 2),
      "utf8",
    );
    await rename(tmp, path);
  }

  async function readAuthEntry(): Promise<StoredOAuth | undefined> {
    try {
      const raw = await readFile(getAuthPath(), "utf8");
      const parsed = JSON.parse(raw) as Record<string, unknown>;
      const entry = parsed[PROVIDER_NAME] as StoredOAuth | undefined;
      if (entry?.type === "oauth" && typeof entry.access === "string") return entry;
      return undefined;
    } catch {
      return undefined;
    }
  }

  async function resolveCredentials(): Promise<{
    baseUrl?: string;
    apiKey?: string;
    api: NewApiApiType;
    preferredModel?: string;
    preferredThinking?: ThinkingLevel;
    source: string;
  }> {
    const entry = await readAuthEntry();
    if (entry) {
      const preferredThinking =
        typeof entry.preferredThinking === "string"
          ? (mapReasoningEffort(entry.preferredThinking) ??
            (entry.preferredThinking as ThinkingLevel))
          : undefined;
      return {
        baseUrl: entry.baseUrl ? normalizeBaseUrl(entry.baseUrl) : undefined,
        apiKey: entry.access.trim(),
        api: isNewApiApiType(entry.api) ? entry.api : "openai-completions",
        preferredModel: typeof entry.preferredModel === "string" ? entry.preferredModel : undefined,
        preferredThinking,
        source: "auth.json",
      };
    }
    const envBase = env[ENV_BASE_URL]?.trim();
    const envKey = env[ENV_API_KEY]?.trim();
    return {
      baseUrl: envBase ? normalizeBaseUrl(envBase) : undefined,
      apiKey: envKey,
      api: "openai-completions",
      source: envKey || envBase ? "env" : "none",
    };
  }

  async function importFromCodex(): Promise<CodexImport> {
    const authPath = getCodexAuthPath();
    const configPath = getCodexConfigPath();
    let authRaw: string;
    try {
      authRaw = await readFile(authPath, "utf8");
    } catch {
      throw new Error(
        `Codex auth not found at ${authPath}. Run Codex login or configure via CC Switch first.`,
      );
    }

    let authJson: unknown;
    try {
      authJson = JSON.parse(authRaw) as unknown;
    } catch {
      throw new Error(`Invalid JSON in ${authPath}`);
    }

    const apiKey = extractApiKeyFromCodexAuth(authJson);
    if (!apiKey) {
      throw new Error(
        `No API key found in ${authPath}. Expected OPENAI_API_KEY (or tokens.access_token).`,
      );
    }

    let configRaw: string;
    try {
      configRaw = await readFile(configPath, "utf8");
    } catch {
      throw new Error(
        `Codex config not found at ${configPath}. Expected base_url from CC Switch / Codex config.`,
      );
    }

    const modelProvider = extractTomlString(configRaw, "model_provider");
    let baseUrl: string | undefined;
    let wireApi: string | undefined;
    if (modelProvider) {
      const section = `model_providers.${modelProvider}`;
      baseUrl = extractTomlString(configRaw, "base_url", section);
      wireApi = extractTomlString(configRaw, "wire_api", section);
    }
    if (!baseUrl) {
      const sectionMatch = configRaw.match(/\[model_providers\.([^\]]+)\]/g);
      if (sectionMatch) {
        for (const header of sectionMatch) {
          const name = header.slice("[model_providers.".length, -1);
          const section = `model_providers.${name}`;
          baseUrl = extractTomlString(configRaw, "base_url", section);
          if (baseUrl) {
            wireApi = extractTomlString(configRaw, "wire_api", section);
            break;
          }
        }
      }
    }
    if (!baseUrl) {
      baseUrl = extractTomlString(configRaw, "base_url");
    }
    if (!baseUrl?.trim()) {
      throw new Error(
        `No base_url found in ${configPath}. Set [model_providers.<name>].base_url (CC Switch / Codex).`,
      );
    }

    const api = mapWireApi(wireApi);
    const model = extractTomlString(configRaw, "model");
    const thinking = mapReasoningEffort(extractTomlString(configRaw, "model_reasoning_effort"));

    return {
      apiKey,
      baseUrl: normalizeBaseUrl(baseUrl),
      api,
      model: model?.trim() || undefined,
      thinking,
      authPath,
      configPath,
    };
  }

  function writeCache(cache: CacheFile, version = cacheVersion) {
    const write = writes.then(() => {
      if (version === cacheVersion) return writeCacheFile(cache);
    });
    writes = write.catch(() => {});
    return write;
  }
  function discover(baseUrl: string, apiKey: string, timeoutMs?: number, version = cacheVersion) {
    const key = JSON.stringify([
      version,
      normalizeBaseUrl(baseUrl),
      fingerprint(apiKey),
      timeoutMs,
    ]);
    let pending = discoveries.get(key);
    if (!pending) {
      pending = discoverModels(baseUrl, apiKey, { timeoutMs }).finally(() =>
        discoveries.delete(key),
      );
      discoveries.set(key, pending);
    }
    return pending;
  }
  async function catalog(
    resolved: ResolvedNewApiCredentials,
    version: number,
  ): Promise<NewApiCatalog> {
    await writes;
    const candidate = await readCache();
    const cache =
      version === cacheVersion &&
      candidate &&
      resolved.baseUrl &&
      resolved.apiKey &&
      candidate.baseUrl === normalizeBaseUrl(resolved.baseUrl) &&
      candidate.apiKeyFingerprint === fingerprint(resolved.apiKey)
        ? candidate
        : undefined;
    const result: NewApiCatalog = {
      models: [],
      activeBaseUrl: resolved.baseUrl,
      api: resolved.api,
      preferredModel: resolved.preferredModel,
      preferredThinking: resolved.preferredThinking,
    };
    const preferred = (models: ModelDef[]) =>
      resolved.preferredModel && !models.some((model) => model.id === resolved.preferredModel)
        ? [stubModelDef(resolved.preferredModel), ...models]
        : models;
    const age = cache ? Date.now() - cache.fetchedAt : Infinity;
    if (cache && age >= 0 && age < (cache.failure ? 600_000 : 86_400_000))
      return {
        ...result,
        models: preferred(cache.models),
        error: cache.failure ? cache.error : undefined,
      };
    if (!resolved.baseUrl || !resolved.apiKey) return result;
    try {
      const models = preferred(
        await discover(resolved.baseUrl, resolved.apiKey, undefined, version),
      );
      await writeCache(
        {
          baseUrl: normalizeBaseUrl(resolved.baseUrl),
          apiKeyFingerprint: fingerprint(resolved.apiKey),
          fetchedAt: Date.now(),
          models,
        },
        version,
      );
      return { ...result, models };
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      const models = cache?.models ?? [];
      try {
        await writeCache(
          {
            baseUrl: normalizeBaseUrl(resolved.baseUrl),
            apiKeyFingerprint: fingerprint(resolved.apiKey),
            fetchedAt: Date.now(),
            models,
            failure: true,
            error: message,
          },
          version,
        );
      } catch {
        /* Discovery errors remain visible when cache storage is unavailable. */
      }
      return { ...result, models: preferred(models), error: message };
    }
  }
  let writes = Promise.resolve();
  let cacheVersion = 0;
  const discoveries = new Map<string, Promise<ModelDef[]>>();
  const catalogs = new Map<string, Promise<NewApiCatalog>>();
  return {
    async run(request: NewApiRequest): Promise<NewApiResult> {
      switch (request.op) {
        case "auth":
          return readAuthEntry();
        case "credentials":
          return resolveCredentials();
        case "cache":
          await writes;
          return readCache();
        case "catalog": {
          const version = cacheVersion;
          const resolved = await resolveCredentials();
          const key = `${version}:${fingerprint(JSON.stringify(resolved))}`;
          let pending = catalogs.get(key);
          if (!pending) {
            pending = catalog(resolved, version).finally(() => catalogs.delete(key));
            catalogs.set(key, pending);
          }
          return pending;
        }
        case "saveCache":
          await writeCache(request.cache);
          return null;
        case "clearCache": {
          // Calls after invalidation must neither join old discovery nor restore its cache.
          cacheVersion++;
          discoveries.clear();
          catalogs.clear();
          const write = writes.then(async () => {
            try {
              await unlink(getCachePath());
            } catch (error) {
              if ((error as NodeJS.ErrnoException).code !== "ENOENT") throw error;
            }
          });
          writes = write.catch(() => {});
          await write;
          return null;
        }
        case "importCodex":
          return importFromCodex();
        case "discover":
          return discover(request.baseUrl, request.apiKey, request.timeoutMs);
        default:
          throw new Error("Unknown NewAPI operation");
      }
    },
  };
}
