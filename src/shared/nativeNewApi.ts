import type { OAuthCredentials, ThinkingLevel } from "@earendil-works/pi-ai";
import type { NewApiApiType } from "./newapiHelpers";

export type ModelDef = {
  id: string;
  name: string;
  /** Cached fallback; registration overrides it from pi-ai's catalog by exact id. */
  reasoning: boolean;
  input: Array<"text" | "image">;
  cost: { input: number; output: number; cacheRead: number; cacheWrite: number };
  contextWindow: number;
  maxTokens: number;
  /** Gateway `supported_endpoint_types`; picks the wire api per model. */
  supportedEndpointTypes?: string[];
};

export type CacheFile = {
  /** Written by writeCache; validated by readCache. */
  schemaVersion?: number;
  baseUrl: string;
  apiKeyFingerprint: string;
  fetchedAt: number;
  models: ModelDef[];
  /** Discovery failed as of fetchedAt; models are last-known or placeholders. */
  failure?: boolean;
  error?: string;
};

export type StoredOAuth = OAuthCredentials & {
  type?: string;
  baseUrl?: string;
  /** Provider wire API: openai-completions or openai-responses. */
  api?: NewApiApiType;
  /** Codex/import preferred model id; applied once via setModel. */
  preferredModel?: string;
  /** Codex model_reasoning_effort mapped to pi thinking level. */
  preferredThinking?: ThinkingLevel;
};

export type CodexImport = {
  apiKey: string;
  baseUrl: string;
  api: NewApiApiType;
  model?: string;
  thinking?: ThinkingLevel;
  authPath: string;
  configPath: string;
};

export interface ResolvedNewApiCredentials {
  baseUrl?: string;
  apiKey?: string;
  api: NewApiApiType;
  preferredModel?: string;
  preferredThinking?: ThinkingLevel;
  source: string;
}
export interface NewApiOperations {
  catalog: { request: { op: "catalog" }; result: NewApiCatalog };
  auth: { request: { op: "auth" }; result: StoredOAuth | undefined };
  credentials: { request: { op: "credentials" }; result: ResolvedNewApiCredentials };
  discover: {
    request: { op: "discover"; baseUrl: string; apiKey: string; timeoutMs?: number };
    result: ModelDef[];
  };
  cache: { request: { op: "cache" }; result: CacheFile | undefined };
  saveCache: { request: { op: "saveCache"; cache: CacheFile }; result: null };
  clearCache: { request: { op: "clearCache" }; result: null };
  importCodex: { request: { op: "importCodex" }; result: CodexImport };
}
export interface NewApiCatalog {
  models: ModelDef[];
  activeBaseUrl?: string;
  api: NewApiApiType;
  preferredModel?: string;
  preferredThinking?: ThinkingLevel;
  error?: string;
}
export type NewApiRequest = NewApiOperations[keyof NewApiOperations]["request"];
export type NewApiResult = NewApiOperations[keyof NewApiOperations]["result"];
