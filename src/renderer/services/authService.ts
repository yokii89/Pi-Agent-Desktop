import type {
  PiApiKeyProviderOption,
  PiAuthSnapshot,
  PiAuthUpsertRequest,
  PiCredentialModelsRequest,
  PiModelOption,
} from "../../shared/ipc";
import { unwrap } from "./ipc";
import { pideskApi } from "./pideskApi";

/** 命名凭据（同 provider 可多条）：读写走主进程，列表始终只含掩码。 */
export const authService = {
  list(): Promise<PiAuthSnapshot | null> {
    const api = pideskApi();
    return api ? unwrap(api.pi.auth.list()).catch(() => null) : Promise.resolve(null);
  },
  /** 仅供用户主动查看，不缓存或并入列表快照。 */
  revealApiKey(id: string): Promise<string> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.revealApiKey(id));
  },
  listApiKeyProviders(): Promise<PiApiKeyProviderOption[]> {
    const api = pideskApi();
    return api ? unwrap(api.pi.auth.listApiKeyProviders()).catch(() => []) : Promise.resolve([]);
  },
  /** 拉取当前正在配置的凭据的模型列表（不改激活项）。 */
  getCredentialModels(req: PiCredentialModelsRequest): Promise<PiModelOption[]> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.getModels(req));
  },
  /** 新增 / 更新命名凭据；失败抛错（携带中文 error），供 toast。 */
  upsert(req: PiAuthUpsertRequest): Promise<PiAuthSnapshot | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.upsert(req));
  },
  /** 激活凭据（写入 auth.json 标准键 + pi defaultProvider / defaultModel）。 */
  setActive(id: string): Promise<PiAuthSnapshot | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.setActive(id));
  },
  remove(id: string): Promise<PiAuthSnapshot | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.remove(id));
  },
  /** 导入 auth.json 中已有的 provider（origin=pi，不改写 auth.json）。 */
  import(provider: string): Promise<PiAuthSnapshot | null> {
    const api = pideskApi();
    if (!api) return Promise.reject(new Error("preload 未就绪"));
    return unwrap(api.pi.auth.import(provider));
  },
};
