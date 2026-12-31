/** SDK provider and session controls backed by the application NewAPI service. */
import { createHash } from "node:crypto";
import type { CacheFile, ModelDef, StoredOAuth } from "../../../shared/nativeNewApi";
import { callNewApi } from "./serviceClient";

export type { CodexImport, StoredOAuth } from "../../../shared/nativeNewApi";

import type {
  Api,
  AssistantMessage,
  Model,
  OAuthCredentials,
  OAuthLoginCallbacks,
  ThinkingLevel,
} from "@earendil-works/pi-ai";
import type {
  ExtensionAPI,
  ExtensionCommandContext,
  SessionEntry,
} from "@earendil-works/pi-coding-agent";
import { sdk } from "../sdk";
import { GLYPH_ERROR, GLYPH_SUCCESS } from "../ui";
import {
  builtinCapabilitiesFor,
  ensureBuiltinCapabilityIndex,
  resolveContextWindow,
} from "./capabilities.js";
import {
  credentialSignature,
  extractApiKeyFromCodexAuth,
  extractTomlString,
  isDegenerateGatewayResponse,
  isNewApiApiType,
  mapReasoningEffort,
  mapWireApi,
  type NewApiApiType,
  normalizeBaseUrl,
  pickApiForModel,
  stubModelDef,
} from "./helpers.js";
import {
  formatCacheAge,
  formatStatusPlain,
  maskKey,
  type NewApiStatusInfo,
  openNewApiModelPicker,
  openNewApiPanel,
  type PanelActionId,
  type PanelActionResult,
  type PickerItem,
  parseNewApiArgs,
} from "./panel.js";

export type { NewApiApiType };
export {
  extractApiKeyFromCodexAuth,
  extractTomlString,
  isNewApiApiType,
  mapReasoningEffort,
  mapWireApi,
  normalizeBaseUrl,
  stubModelDef,
};

const PROVIDER_NAME = "newapi";
const DISPLAY_NAME = "New API";
const ENV_API_KEY = "NEWAPI_API_KEY";
const LOGIN_TIMEOUT_MS = 15_000;
const DEFAULT_TIMEOUT_MS = 10_000;
const PERMANENT_EXPIRES = Number.MAX_SAFE_INTEGER;
const DEFAULT_CONTEXT_WINDOW = 1_000_000;
const DEFAULT_MAX_TOKENS = 65_536;

/** Last /v1/models discovery failure, surfaced via the panel and session start. */
let lastDiscoveryError: string | undefined;

/** Credential signature the last registerProxyProvider call was built from. */
let lastRegisteredSignature: string | undefined;

const readAuthEntry = () => callNewApi({ op: "auth" });
const resolveCredentials = () => callNewApi({ op: "credentials" });
const readCache = () => callNewApi({ op: "cache" });
const writeCache = (cache: CacheFile) => callNewApi({ op: "saveCache", cache });
export const importFromCodex = () => callNewApi({ op: "importCodex" });
export async function discoverModels(
  baseUrl: string,
  apiKey: string,
  options: { timeoutMs?: number; signal?: AbortSignal } = {},
) {
  return callNewApi(
    { op: "discover", baseUrl, apiKey, timeoutMs: options.timeoutMs },
    options.signal,
  );
}
function fingerprint(value: string): string {
  return createHash("sha256").update(value).digest("hex").slice(0, 16);
}
function isCacheValid(cache: CacheFile, baseUrl: string, apiKey: string) {
  const age = Date.now() - cache.fetchedAt;
  return (
    cache.baseUrl === normalizeBaseUrl(baseUrl) &&
    cache.apiKeyFingerprint === fingerprint(apiKey) &&
    age >= 0 &&
    age < (cache.failure ? 600_000 : 86_400_000)
  );
}

function credentialsFromContext(credential: unknown): {
  baseUrl?: string;
  apiKey?: string;
  api: NewApiApiType;
  preferredModel?: string;
  preferredThinking?: ThinkingLevel;
} {
  if (!credential || typeof credential !== "object") {
    return { api: "openai-completions" };
  }
  const entry = credential as StoredOAuth;
  if (entry.type === "oauth" && typeof entry.access === "string") {
    const preferredThinking =
      typeof entry.preferredThinking === "string"
        ? (mapReasoningEffort(entry.preferredThinking) ??
          (entry.preferredThinking as ThinkingLevel))
        : undefined;
    return {
      baseUrl: typeof entry.baseUrl === "string" ? normalizeBaseUrl(entry.baseUrl) : undefined,
      apiKey: entry.access.trim(),
      api: isNewApiApiType(entry.api) ? entry.api : "openai-completions",
      preferredModel: typeof entry.preferredModel === "string" ? entry.preferredModel : undefined,
      preferredThinking,
    };
  }
  const apiKeyEntry = entry as unknown as { key?: string };
  if (entry.type === "api_key" && typeof apiKeyEntry.key === "string") {
    return {
      apiKey: apiKeyEntry.key.trim(),
      api: "openai-completions",
    };
  }
  return { api: "openai-completions" };
}

function ensurePreferredInList(models: ModelDef[], preferredModel?: string): ModelDef[] {
  if (!preferredModel) return models;
  if (models.some((m) => m.id === preferredModel)) return models;
  return [stubModelDef(preferredModel), ...models];
}

async function loginManual(callbacks: OAuthLoginCallbacks): Promise<StoredOAuth> {
  const previous = await readAuthEntry();
  const previousApi = isNewApiApiType(previous?.api) ? previous.api : "openai-completions";

  let baseUrl = "";
  let apiKey = "";
  let api: NewApiApiType = previousApi;

  for (;;) {
    if (!baseUrl) {
      const rawBase = (
        await callbacks.onPrompt({
          message: "Enter New API base URL (no trailing /v1):",
          placeholder: "https://api.example.com",
        })
      ).trim();
      if (!rawBase) throw new Error("Base URL is required");
      baseUrl = normalizeBaseUrl(rawBase);

      apiKey = (await callbacks.onPrompt({ message: "Enter API key (sk-...):" })).trim();
      if (!apiKey) throw new Error("API key is required");

      const apiChoice = await callbacks.onSelect({
        message: `API type (previous: ${previousApi})`,
        options: [
          { id: "openai-completions", label: "openai-completions (chat)" },
          { id: "openai-responses", label: "openai-responses" },
        ],
      });
      api =
        apiChoice === "openai-responses" || apiChoice === "openai-completions"
          ? apiChoice
          : previousApi;
    }

    callbacks.onProgress?.("Discovering models via /v1/models...");
    try {
      const models = await discoverModels(baseUrl, apiKey, {
        timeoutMs: LOGIN_TIMEOUT_MS,
        signal: callbacks.signal,
      });

      await writeCache({
        baseUrl,
        apiKeyFingerprint: fingerprint(apiKey),
        fetchedAt: Date.now(),
        models,
      });
      callbacks.onProgress?.(`New API: discovered ${models.length} models (api=${api})`);

      return {
        access: apiKey,
        refresh: "",
        expires: PERMANENT_EXPIRES,
        baseUrl,
        api,
      };
    } catch (error) {
      if (callbacks.signal?.aborted) throw error;
      lastDiscoveryError = error instanceof Error ? error.message : String(error);
      const recovery = await callbacks.onSelect({
        message: `Model discovery failed: ${lastDiscoveryError}`,
        options: [
          { id: "retry", label: "Retry discovery" },
          { id: "reenter", label: "Re-enter base URL / key" },
          { id: "abort", label: "Abort login" },
        ],
      });
      if (recovery === "reenter") {
        baseUrl = "";
        continue;
      }
      if (recovery !== "retry") {
        throw new Error(`Model discovery failed: ${lastDiscoveryError}`);
      }
    }
  }
}

async function loginFromCodex(callbacks: OAuthLoginCallbacks): Promise<StoredOAuth> {
  callbacks.onProgress?.("Reading Codex credentials from ~/.codex ...");
  const imported = await importFromCodex();

  callbacks.onProgress?.(
    `Importing base_url=${imported.baseUrl} api=${imported.api}` +
      (imported.model ? ` model=${imported.model}` : "") +
      ` (from ${imported.configPath})...`,
  );

  const models = await discoverModels(imported.baseUrl, imported.apiKey, {
    timeoutMs: LOGIN_TIMEOUT_MS,
    signal: callbacks.signal,
  });
  const withPreferred = ensurePreferredInList(models, imported.model);

  await writeCache({
    baseUrl: imported.baseUrl,
    apiKeyFingerprint: fingerprint(imported.apiKey),
    fetchedAt: Date.now(),
    models: withPreferred,
  });
  callbacks.onProgress?.(
    `New API: imported ${withPreferred.length} models` +
      (imported.model ? `; preferred model ${imported.model}` : ""),
  );

  const cred: StoredOAuth = {
    access: imported.apiKey,
    refresh: "",
    expires: PERMANENT_EXPIRES,
    baseUrl: imported.baseUrl,
    api: imported.api,
  };
  if (imported.model) cred.preferredModel = imported.model;
  if (imported.thinking) cred.preferredThinking = imported.thinking;
  return cred;
}

async function loginNewApi(callbacks: OAuthLoginCallbacks): Promise<StoredOAuth> {
  const mode = await callbacks.onSelect({
    message: "New API login method",
    options: [
      { id: "manual", label: "Manual" },
      { id: "codex", label: "Import from Codex" },
    ],
  });

  if (mode === "codex") {
    return loginFromCodex(callbacks);
  }
  if (mode === "manual") {
    return loginManual(callbacks);
  }
  throw new Error("Login cancelled");
}

async function refreshStoredOAuth(credentials: OAuthCredentials): Promise<OAuthCredentials> {
  return credentials;
}

function getApiKey(credentials: OAuthCredentials): string {
  return credentials.access;
}

function modifyModels(models: Model<Api>[], credentials: OAuthCredentials): Model<Api>[] {
  const baseUrl =
    typeof credentials.baseUrl === "string" ? normalizeBaseUrl(credentials.baseUrl) : undefined;
  if (!baseUrl) return models;
  const v1 = `${baseUrl}/v1`;
  // Only refresh the gateway base URL; `api` is chosen per model by toProviderModels
  // from `supported_endpoint_types` and must survive credential refreshes.
  return models.map((model) =>
    model.provider === PROVIDER_NAME ? { ...model, baseUrl: v1 } : model,
  );
}

function toProviderModels(models: ModelDef[], baseUrl?: string, api?: NewApiApiType) {
  const v1 = baseUrl ? `${normalizeBaseUrl(baseUrl)}/v1` : undefined;
  const resolvedApi = api ?? "openai-completions";
  return models.map((m) => {
    const capabilities = builtinCapabilitiesFor(m.id);
    return {
      id: m.id,
      name: m.name,
      api: pickApiForModel(m.supportedEndpointTypes, resolvedApi) as Api,
      // Exact-id catalog match overrides the cached fallbacks. `reasoning` and
      // `input` are API-agnostic; `contextWindow` only drops when every catalog
      // candidate agrees (see capabilities.ts). Thinking maps/compat/cost stay
      // provider-specific and are intentionally not inherited.
      reasoning: capabilities?.reasoning ?? m.reasoning,
      input: capabilities?.input ?? m.input,
      cost: m.cost,
      contextWindow: resolveContextWindow(m.contextWindow, capabilities),
      maxTokens: m.maxTokens,
      ...(v1 ? { baseUrl: v1 } : {}),
    };
  });
}

const PLACEHOLDER_MODELS: ModelDef[] = [
  {
    id: "run-login-newapi",
    name: "Run /login newapi",
    reasoning: true,
    input: ["text"],
    cost: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
    contextWindow: DEFAULT_CONTEXT_WINDOW,
    maxTokens: DEFAULT_MAX_TOKENS,
  },
];

async function loadModels() {
  const catalog = await callNewApi({ op: "catalog" });
  lastDiscoveryError = catalog.error;
  return catalog;
}

async function registerProxyProvider(
  pi: ExtensionAPI,
  models: ModelDef[],
  activeBaseUrl?: string,
  api: NewApiApiType = "openai-completions",
) {
  await ensureBuiltinCapabilityIndex();
  const hasModels = models.length > 0;
  const providerBaseUrl = activeBaseUrl
    ? `${normalizeBaseUrl(activeBaseUrl)}/v1`
    : "https://newapi.invalid/v1";

  // With a stored oauth credential, register OAuth-only: pi's composer only
  // fabricates the "Sign in with an API key" login method when an apiKey is
  // configured alongside oauth, and that extra method makes /login <provider>
  // show a "Select authentication method" step. Without a stored credential,
  // keep the env-var key so NEWAPI_BASE_URL/NEWAPI_API_KEY still authenticate.
  const storedOAuth = await readAuthEntry();
  const preferredModel =
    typeof storedOAuth?.preferredModel === "string" ? storedOAuth.preferredModel : undefined;

  const config: import("@earendil-works/pi-coding-agent").ProviderConfig = {
    name: DISPLAY_NAME,
    baseUrl: providerBaseUrl,
    api,
    // Always keep the preferred model findable (real entry or stub) so
    // applyPreferredModel can short-circuit instead of re-running discovery.
    models: toProviderModels(
      ensurePreferredInList(hasModels ? models : PLACEHOLDER_MODELS, preferredModel),
      activeBaseUrl,
      api,
    ),
    oauth: {
      name: DISPLAY_NAME,
      login: loginNewApi,
      refreshToken: refreshStoredOAuth,
      getApiKey,
      modifyModels,
    },
    refreshModels: async (context) => {
      await ensureBuiltinCapabilityIndex();
      const fromCred = credentialsFromContext(context.credential);
      const resolved = await resolveCredentials();
      const baseUrl = fromCred.baseUrl ?? resolved.baseUrl ?? activeBaseUrl;
      const apiKey = fromCred.apiKey ?? resolved.apiKey ?? process.env[ENV_API_KEY]?.trim();
      const resolvedApi = fromCred.apiKey ? fromCred.api : resolved.api;

      if (!baseUrl || !apiKey) {
        const cache = await readCache();
        if (cache?.models?.length) {
          return toProviderModels(
            ensurePreferredInList(cache.models, resolved.preferredModel),
            cache.baseUrl,
            resolvedApi,
          );
        }
        return toProviderModels(PLACEHOLDER_MODELS, undefined, resolvedApi);
      }

      if (!context.allowNetwork) {
        const cache = await readCache();
        if (cache && isCacheValid(cache, baseUrl, apiKey)) {
          return toProviderModels(
            ensurePreferredInList(cache.models, fromCred.preferredModel ?? resolved.preferredModel),
            baseUrl,
            resolvedApi,
          );
        }
      }

      const next = await discoverModels(baseUrl, apiKey, {
        timeoutMs: DEFAULT_TIMEOUT_MS,
        signal: context.signal,
      });
      const preferred = fromCred.preferredModel ?? resolved.preferredModel;
      const withPreferred = ensurePreferredInList(next, preferred);
      await writeCache({
        baseUrl: normalizeBaseUrl(baseUrl),
        apiKeyFingerprint: fingerprint(apiKey),
        fetchedAt: Date.now(),
        models: withPreferred,
      });
      return toProviderModels(withPreferred, baseUrl, resolvedApi);
    },
  };
  if (!storedOAuth && activeBaseUrl) config.apiKey = `$${ENV_API_KEY}`;

  // Re-register from scratch: registerProvider merges defined values over the
  // previous registration, so omitting apiKey later could never clear it.
  try {
    pi.unregisterProvider(PROVIDER_NAME);
  } catch {
    // not registered yet
  }
  pi.registerProvider(PROVIDER_NAME, config);
  lastRegisteredSignature = storedOAuth ? credentialSignature(storedOAuth) : "env";
}

async function applyPreferredModel(
  pi: ExtensionAPI,
  ctx: {
    modelRegistry: { find: (provider: string, modelId: string) => Model<Api> | undefined };
    ui: { notify: (message: string, level?: "info" | "warning" | "error") => void };
    model?: Model<Api>;
  },
): Promise<void> {
  const resolved = await resolveCredentials();
  if (!resolved.preferredModel || resolved.source !== "auth.json") return;

  // Reuse the current registration when the credentials behind it are
  // unchanged; only a login / key / gateway change needs the heavy path.
  const entry = await readAuthEntry();
  const registrationStale = !entry || credentialSignature(entry) !== lastRegisteredSignature;
  let model = ctx.modelRegistry.find(PROVIDER_NAME, resolved.preferredModel);
  if (!model || registrationStale) {
    const loaded = await loadModels();
    await registerProxyProvider(pi, loaded.models, loaded.activeBaseUrl, loaded.api);
    model = ctx.modelRegistry.find(PROVIDER_NAME, resolved.preferredModel);
  }
  if (!model) {
    ctx.ui.notify(
      `New API: preferred model ${PROVIDER_NAME}/${resolved.preferredModel} not registered`,
      "error",
    );
    return;
  }

  try {
    const ok = await pi.setModel(model);
    if (!ok) {
      ctx.ui.notify(
        `New API: could not select ${PROVIDER_NAME}/${resolved.preferredModel} (auth not ready)`,
        "error",
      );
      return;
    }
    if (resolved.preferredThinking && model.reasoning) {
      pi.setThinkingLevel(resolved.preferredThinking);
    }
    ctx.ui.notify(
      `New API: selected ${PROVIDER_NAME}/${resolved.preferredModel}` +
        (resolved.preferredThinking ? ` thinking=${resolved.preferredThinking}` : ""),
      "info",
    );
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    ctx.ui.notify(`New API: setModel failed: ${message}`, "error");
  }
}

// ---------------------------------------------------------------------------
// /newapi runtime control panel
// ---------------------------------------------------------------------------

async function gatherStatus(
  pi: ExtensionAPI,
  ctx: ExtensionCommandContext,
): Promise<NewApiStatusInfo> {
  const resolved = await resolveCredentials();
  const cache = await readCache();
  return {
    configured: Boolean(resolved.baseUrl && resolved.apiKey),
    endpoint: resolved.baseUrl,
    api: resolved.api,
    source: resolved.source as NewApiStatusInfo["source"],
    keyMask: resolved.apiKey ? maskKey(resolved.apiKey) : undefined,
    modelCount: cache && !cache.failure ? cache.models.length : 0,
    cacheAge: cache && !cache.failure ? formatCacheAge(cache.fetchedAt, Date.now()) : undefined,
    current: ctx.model ? `${ctx.model.provider}/${ctx.model.id}` : undefined,
    thinking: pi.getThinkingLevel?.(),
    lastError: lastDiscoveryError,
  };
}

async function runRefresh(pi: ExtensionAPI): Promise<PanelActionResult> {
  const resolved = await resolveCredentials();
  if (!resolved.baseUrl || !resolved.apiKey) {
    return { ok: false, message: "No credentials — run /newapi login first" };
  }
  const started = Date.now();
  try {
    const models = await discoverModels(resolved.baseUrl, resolved.apiKey);
    await writeCache({
      baseUrl: normalizeBaseUrl(resolved.baseUrl),
      apiKeyFingerprint: fingerprint(resolved.apiKey),
      fetchedAt: Date.now(),
      models,
    });
    await registerProxyProvider(
      pi,
      ensurePreferredInList(models, resolved.preferredModel),
      resolved.baseUrl,
      resolved.api,
    );
    lastDiscoveryError = undefined;
    return {
      ok: true,
      message: `Refreshed ${models.length} models (${((Date.now() - started) / 1000).toFixed(1)}s)`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastDiscoveryError = message;
    return { ok: false, message };
  }
}

async function runTest(): Promise<PanelActionResult> {
  const resolved = await resolveCredentials();
  if (!resolved.baseUrl || !resolved.apiKey) {
    return { ok: false, message: "No credentials — run /newapi login first" };
  }
  const started = Date.now();
  try {
    const models = await discoverModels(resolved.baseUrl, resolved.apiKey);
    lastDiscoveryError = undefined;
    return {
      ok: true,
      message: `${resolved.baseUrl} · ${models.length} models · ${Date.now() - started}ms`,
    };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    lastDiscoveryError = message;
    return { ok: false, message };
  }
}

async function runClear(): Promise<PanelActionResult> {
  try {
    await callNewApi({ op: "clearCache" });
    return { ok: true, message: "Model cache cleared" };
  } catch {
    return { ok: true, message: "No model cache to clear" };
  }
}

async function runPanelAction(pi: ExtensionAPI, id: PanelActionId): Promise<PanelActionResult> {
  switch (id) {
    case "refresh":
      return runRefresh(pi);
    case "test":
      return runTest();
    case "clear":
      return runClear();
    default:
      return { ok: false, message: `Unsupported panel action: ${id}` };
  }
}

async function runPicker(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const registry = ctx.modelRegistry as
    | { getAvailable: () => Model<Api>[] | Promise<Model<Api>[]> }
    | undefined;
  if (!registry?.getAvailable) {
    ctx.ui.notify("New API: model registry unavailable", "error");
    return;
  }
  const available = await Promise.resolve(registry.getAvailable());
  const items: PickerItem[] = available
    .filter((m) => m.provider === PROVIDER_NAME)
    .map((m) => ({ id: m.id, name: m.name ?? m.id }));

  const chosen = await openNewApiModelPicker(pi, ctx, items);
  if (!chosen) return;

  const model = available.find((m) => m.provider === PROVIDER_NAME && m.id === chosen);
  if (!model) {
    ctx.ui.notify(`New API: model ${chosen} not found`, "error");
    return;
  }
  const ok = await pi.setModel(model);
  if (!ok) {
    ctx.ui.notify(
      `New API: could not switch to ${PROVIDER_NAME}/${chosen} (auth not ready)`,
      "error",
    );
    return;
  }
  ctx.ui.notify(`${GLYPH_SUCCESS} Model: ${PROVIDER_NAME}/${chosen}`, "info");
}

/**
 * Run the New API login flow from the extension itself, bypassing pi's
 * intermediate "Select authentication method" step: the first dialog is
 * directly "New API login method" (Manual / Import from Codex). Credentials
 * persist through the runtime's AuthStorage — the same path as /login.
 */
async function runInteractiveLogin(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  const runtime: unknown = Reflect.get(ctx.modelRegistry, "runtime");
  if (!(runtime instanceof sdk.ModelRuntime)) throw new Error("New API: no model runtime");
  try {
    await runtime.login(PROVIDER_NAME, "oauth", {
      signal: ctx.signal,
      async prompt(prompt) {
        const signal = prompt.signal ?? ctx.signal;
        let value: string | undefined;
        if (prompt.type === "select") {
          const selected = await ctx.ui.select(
            prompt.message,
            prompt.options.map((o) => o.label),
            { signal },
          );
          value = prompt.options.find((o) => o.label === selected)?.id;
        } else value = await ctx.ui.input(prompt.message, prompt.placeholder, { signal });
        if (value === undefined) throw new Error("Login cancelled");
        return value;
      },
      notify(event) {
        if ("message" in event) ctx.ui.notify(event.message, "info");
      },
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    if (message !== "Login cancelled") {
      ctx.ui.notify(`${GLYPH_ERROR} New API login failed: ${message}`, "error");
    }
    return;
  }

  (ctx.modelRegistry as { refresh?: () => void }).refresh?.();

  // Credential is now stored — re-register OAuth-only so /login newapi goes
  // straight to our flow for the rest of this session too.
  const loaded = await loadModels();
  await registerProxyProvider(pi, loaded.models, loaded.activeBaseUrl, loaded.api);

  ctx.ui.notify(`${GLYPH_SUCCESS} Logged in to New API`, "info");
  try {
    // Codex imports carry a preferred model — apply it right away.
    await applyPreferredModel(pi, {
      modelRegistry: ctx.modelRegistry,
      ui: ctx.ui,
      model: ctx.model,
    });
  } catch {
    // Preferred-model application is best-effort; login itself succeeded.
  }
}

function notifyStatus(pi: ExtensionAPI, ctx: ExtensionCommandContext): Promise<void> {
  return gatherStatus(pi, ctx).then((info) => {
    for (const line of formatStatusPlain(info)) {
      ctx.ui.notify(line, info.configured ? "info" : "warning");
    }
  });
}

async function handleNewApiCommand(
  pi: ExtensionAPI,
  args: string,
  ctx: ExtensionCommandContext,
): Promise<void> {
  const interactive = Boolean(ctx.hasUI);

  switch (parseNewApiArgs(args)) {
    case "panel": {
      if (!interactive) {
        await notifyStatus(pi, ctx);
        ctx.ui.notify(
          "Interactive panel needs TUI mode; subcommands: /newapi status|model|refresh|test|clear",
          "info",
        );
        return;
      }
      const follow = await openNewApiPanel(pi, ctx, {
        getInfo: () => gatherStatus(pi, ctx),
        runAction: (id) => runPanelAction(pi, id),
      });
      if (follow === "model") await runPicker(pi, ctx);
      if (follow === "login") await runInteractiveLogin(pi, ctx);
      return;
    }
    case "status":
      await notifyStatus(pi, ctx);
      return;
    case "model": {
      if (!interactive) {
        ctx.ui.notify("The model picker requires interactive TUI mode.", "warning");
        return;
      }
      await runPicker(pi, ctx);
      return;
    }
    case "refresh": {
      const result = await runRefresh(pi);
      ctx.ui.notify(
        `${result.ok ? GLYPH_SUCCESS : GLYPH_ERROR} ${result.message}`,
        result.ok ? "info" : "error",
      );
      return;
    }
    case "test": {
      const result = await runTest();
      ctx.ui.notify(
        `${result.ok ? GLYPH_SUCCESS : GLYPH_ERROR} ${result.message}`,
        result.ok ? "info" : "error",
      );
      return;
    }
    case "clear": {
      const result = await runClear();
      ctx.ui.notify(`${GLYPH_SUCCESS} ${result.message}`, "info");
      return;
    }
    case "login":
      if (!ctx.hasUI) {
        ctx.ui.notify("Run /login newapi — Manual or Import from Codex.", "info");
        return;
      }
      await runInteractiveLogin(pi, ctx);
      return;
    case "usage":
      ctx.ui.notify("Usage: /newapi [panel|status|model|refresh|test|clear|login]", "info");
      return;
  }
}

/** Last assistant message on the active branch (walks past trailing context_edit entries). */
function findLastAssistantMessage(entries: SessionEntry[]): AssistantMessage | undefined {
  for (let i = entries.length - 1; i >= 0; i -= 1) {
    const entry = entries[i];
    if (entry.type === "message" && entry.message.role === "assistant") return entry.message;
  }
  return undefined;
}

export async function register(pi: ExtensionAPI) {
  const loaded = await loadModels();
  await registerProxyProvider(pi, loaded.models, loaded.activeBaseUrl, loaded.api);

  // Apply Codex preferred model when setModel is available (session_start + first agent_start after login).
  let appliedPreferredKey: string | undefined;
  async function maybeApplyPreferred(ctx: {
    modelRegistry: { find: (provider: string, modelId: string) => Model<Api> | undefined };
    ui: { notify: (message: string, level?: "info" | "warning" | "error") => void };
    model?: Model<Api>;
  }): Promise<void> {
    const entry = await readAuthEntry();
    const preferred = entry?.preferredModel;
    if (!preferred) return;
    const key = `${preferred}|${entry?.preferredThinking ?? ""}|${entry?.access?.slice(0, 8) ?? ""}`;
    const current = ctx.model;
    // A session the host moved to another provider is the host's choice: this hook
    // only keeps newapi's own preferred model sticky, it must not steal the turn.
    if (current && current.provider !== PROVIDER_NAME) return;
    if (
      appliedPreferredKey === key &&
      current?.provider === PROVIDER_NAME &&
      current.id === preferred
    ) {
      return;
    }
    await applyPreferredModel(pi, ctx);
    appliedPreferredKey = key;
  }
  pi.on("session_start", async (_event, ctx) => {
    await maybeApplyPreferred(ctx);
    if (lastDiscoveryError) {
      ctx.ui.notify(
        `New API: model discovery failed (${lastDiscoveryError}) — /newapi to inspect or retry.`,
        "warning",
      );
      lastDiscoveryError = undefined;
    }
  });
  pi.on("agent_start", async (_event, ctx) => {
    await maybeApplyPreferred(ctx);
  });

  // 网关退化响应（content 空/out=1 却报 incomplete.max_output_tokens）会被 pi 的
  // recoverable-length 启发式误判成上下文压力：丢掉该响应后真压缩一次，把大半历史
  // 摘要掉（实测 73.4k → 30.1k）。这里用一次"空压缩"顶掉误判路径——firstKeptEntryId
  // 取分支首条 → 全部条目保留、不调用摘要 LLM，pi 仍会照常自动重试。
  // 判据来自上面对网关响应的实测采样，锚点语义见本模块 isDegenerateGatewayResponse。
  pi.on("session_before_compact", (event) => {
    if (event.reason !== "overflow" || !event.willRetry) return;
    const last = findLastAssistantMessage(event.branchEntries);
    if (!last || !isDegenerateGatewayResponse(last)) return;
    const firstKeptEntryId = event.branchEntries[0]?.id;
    if (!firstKeptEntryId) return;
    return {
      compaction: {
        summary: "（网关退化响应：已跳过本次自动压缩，历史保持原样）",
        firstKeptEntryId,
        tokensBefore: event.preparation.tokensBefore,
        details: { kind: "pidesk.noop-compaction", reason: "degenerate-gateway-response" },
      },
    };
  });

  pi.registerCommand("login", {
    description: "/login newapi",
    async handler(args, ctx) {
      if (args.trim().toLowerCase() !== "newapi") {
        ctx.ui.notify("/login newapi", "info");
        return;
      }
      await runInteractiveLogin(pi, ctx);
    },
  });
  pi.registerCommand("newapi", {
    description: "New API control panel: status, model switch, refresh, test, cache",
    handler: async (args, ctx) => {
      await handleNewApiCommand(pi, args, ctx);
    },
  });

  // The renderer allocates an independent desktop session when this exact built-in owns /clear.
  pi.registerCommand("clear", {
    description: "Start a new desktop session",
    async handler(_args, ctx) {
      ctx.ui.notify("Use /clear in the PiDesk input.", "info");
    },
  });
}
