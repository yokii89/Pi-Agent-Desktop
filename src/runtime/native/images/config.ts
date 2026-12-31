/**
 * Config + auth resolution for yoki-image-gen.
 *
 * Precedence (highest wins per field):
 *   env YOKI_IMAGE_* → config.json → provider-specific env fallbacks → defaults.
 */

import {
  configPath,
  type GuidanceFields,
  loadJsonConfigWithLegacyFallback,
  readEnvVar,
  saveJsonConfig,
  validateGuidanceFields,
} from "../config/index.js";
import {
  DEFAULT_MODELS,
  defaultBaseUrl,
  type ImageProviderId,
  type ImageQuality,
  type ImageSize,
  isImageProviderId,
  type ResolvedAuth,
  resolveProviderId,
} from "./helpers.js";

export const CONFIG_PATH = configPath("yoki-image-gen");

export interface YokiImageGenConfig {
  /** Master switch — `false` disables generate_image without uninstalling.
   *  Read fresh per call so `/image-gen on|off` takes effect live. */
  enabled?: boolean;
  /** Wire protocol: openai (Images API) or openrouter (chat images). Default auto. */
  provider?: "auto" | "openai" | "openrouter";
  baseUrl?: string;
  apiKey?: string;
  model?: string;
  size?: ImageSize;
  quality?: ImageQuality;
  /** Directory for saved PNGs. Default: <project>/.pi/yoki/artifacts/images */
  outputDir?: string;
  guidance?: GuidanceFields;
}

export function loadConfig(): YokiImageGenConfig {
  return loadJsonConfigWithLegacyFallback<YokiImageGenConfig>("yoki-image-gen");
}

/** Image generation defaults ON. Only an explicit `false` disables. */
export function isEnabled(): boolean {
  return loadConfig().enabled !== false;
}

/** Persist the master switch so `/image-gen on|off` survives restarts. */
export function setEnabled(enabled: boolean): boolean {
  return saveJsonConfig(CONFIG_PATH, { ...loadConfig(), enabled });
}

export function loadGuidance(): GuidanceFields {
  return validateGuidanceFields(loadConfig().guidance);
}

type AuthCandidate = {
  providerHint?: string;
  baseUrl?: string;
  apiKey?: string;
  model?: string;
};

/**
 * Collect auth candidates in precedence order:
 * YOKI_IMAGE_* env → config file → OPENAI_* → NEWAPI_* → OPENROUTER_*.
 */
function collectCandidates(config: YokiImageGenConfig): AuthCandidate[] {
  return [
    {
      providerHint: readEnvVar("YOKI_IMAGE_PROVIDER"),
      baseUrl: readEnvVar("YOKI_IMAGE_BASE_URL"),
      apiKey: readEnvVar("YOKI_IMAGE_API_KEY"),
      model: readEnvVar("YOKI_IMAGE_MODEL"),
    },
    {
      providerHint: config.provider === "auto" ? undefined : config.provider,
      baseUrl: config.baseUrl,
      apiKey: config.apiKey,
      model: config.model,
    },
    {
      providerHint: "openai",
      baseUrl: readEnvVar("OPENAI_BASE_URL"),
      apiKey: readEnvVar("OPENAI_API_KEY"),
      model: readEnvVar("OPENAI_IMAGE_MODEL"),
    },
    {
      providerHint: "openai",
      baseUrl: readEnvVar("NEWAPI_BASE_URL"),
      apiKey: readEnvVar("NEWAPI_API_KEY"),
      model: readEnvVar("NEWAPI_IMAGE_MODEL"),
    },
    {
      providerHint: "openrouter",
      baseUrl: readEnvVar("OPENROUTER_BASE_URL"),
      apiKey: readEnvVar("OPENROUTER_API_KEY"),
      model: readEnvVar("OPENROUTER_IMAGE_MODEL"),
    },
  ];
}

/**
 * Keep credentials paired with their endpoint. Never send another provider's key to a configured proxy.
 */
export function resolveAuth(config: YokiImageGenConfig = loadConfig()): ResolvedAuth | undefined {
  const [env, file, ...providers] = collectCandidates(config);
  const configured = env.apiKey || file.apiKey || env.baseUrl || file.baseUrl;
  const choice: AuthCandidate | undefined = configured
    ? {
        apiKey:
          env.apiKey ?? (env.baseUrl && env.baseUrl !== file.baseUrl ? undefined : file.apiKey),
        baseUrl: env.baseUrl ?? file.baseUrl,
        providerHint: env.providerHint ?? file.providerHint,
        model: env.model ?? file.model,
      }
    : providers.find(
        (c) =>
          c.apiKey &&
          (!c.providerHint ||
            !(env.providerHint ?? file.providerHint) ||
            (env.providerHint ?? file.providerHint) === c.providerHint),
      );
  if (!choice?.apiKey || (choice === providers[1] && !choice.baseUrl)) return;
  const { providerHint, apiKey, baseUrl } = choice;
  const model = env.model ?? file.model ?? choice.model;
  const provider: ImageProviderId = resolveProviderId(
    isImageProviderId(providerHint) ? providerHint : undefined,
    baseUrl,
  );
  const resolvedBase = baseUrl ?? defaultBaseUrl(provider);
  const resolvedModel = model ?? DEFAULT_MODELS[provider];

  return {
    provider,
    baseUrl: resolvedBase,
    apiKey,
    model: resolvedModel,
  };
}

export function resolveDefaultSize(config: YokiImageGenConfig = loadConfig()): ImageSize {
  return config.size ?? "auto";
}

export function resolveDefaultQuality(config: YokiImageGenConfig = loadConfig()): ImageQuality {
  return config.quality ?? "auto";
}
