/**
 * Installation: put the retry loop in front of every provider that can answer with a
 * saturated-model queue rejection or a transient HTTP/transport failure.
 *
 * Both Qoder regions share `qoder-api`. NewAPI uses Pi's shared OpenAI protocols,
 * so select it by provider id to leave other OpenAI-compatible gateways alone.
 *
 * Re-registering a provider merges over the previous registration, so passing only `api`
 * and `streamSimple` keeps the provider's models, OAuth and usage wiring intact. `api` is
 * required by Pi's validation whenever a registration carries `streamSimple`.
 */

import type { ExtensionAPI, ModelRegistry } from "@earendil-works/pi-coding-agent";
import type { BusyRetryDecision, BusyRetryPlanner } from "./policy.js";
import {
  createBusyRetryStreamFn,
  type ProviderStreamSimple,
  waitWithAbort,
} from "./retryStream.js";

type RegisterProvider = Pick<ExtensionAPI, "registerProvider">["registerProvider"];
type ProviderConfigs = Pick<
  ModelRegistry,
  "getRegisteredProviderConfig" | "getRegisteredProviderIds" | "getProvider"
>;

/** Only Pi's built-in dispatcher can be reused across different model APIs. */
const installed = new WeakMap<ProviderStreamSimple, "builtin" | "custom">();

export interface InstallBusyRetryDeps {
  readonly registry: ProviderConfigs;
  readonly model?: { provider: string; api: string };
  readonly register: RegisterProvider;
  readonly plan: BusyRetryPlanner["plan"];
  readonly onWait?: (decision: BusyRetryDecision) => void;
}

/**
 * Wrap every candidate provider that is not already wrapped.
 *
 * Called on session start, run start and model select because the provider extension
 * registers asynchronously: at our own load time its config may not exist yet, and a
 * catalog refresh can replace our wrapper with the original implementation.
 *
 * @returns the provider ids wrapped by this call.
 */
export function installBusyRetryWrapping(deps: InstallBusyRetryDeps): string[] {
  const wrapped: string[] = [];
  for (const providerId of deps.registry.getRegisteredProviderIds()) {
    const config = deps.registry.getRegisteredProviderConfig(providerId);
    const newApi = providerId === "newapi";
    if (!config?.api || (!newApi && config.api !== "qoder-api")) continue;
    const current = config.streamSimple;
    const kind = current && installed.get(current);
    // Pi invokes a registered stream only when its API matches the model. NewAPI's
    // catalog can mix Responses and Chat Completions, each with an explicit API.
    const builtin = newApi && (!current || kind === "builtin");
    const api = builtin && deps.model?.provider === providerId ? deps.model.api : config.api;
    if (current && kind) {
      if (api === config.api) continue;
      deps.register(providerId, { api, streamSimple: current });
    } else {
      // Capture the composed provider before registration. Looking it up during
      // the request would route the retry back into its own wrapper.
      const delegate =
        current ?? (builtin ? deps.registry.getProvider(providerId)?.streamSimple : undefined);
      if (!delegate) continue;
      const streamSimple = createBusyRetryStreamFn({
        delegate,
        plan: deps.plan,
        wait: waitWithAbort,
        onWait: deps.onWait,
      });
      installed.set(streamSimple, builtin ? "builtin" : "custom");
      deps.register(providerId, { api, streamSimple });
    }
    wrapped.push(providerId);
  }
  return wrapped;
}
