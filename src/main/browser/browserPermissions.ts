import type { Session, WebContents } from "electron";
import { t } from "../../shared/i18n";
import type { BrowserPermissionPrompt } from "../../shared/ipc";
import { getBrowserNavigationVersion } from "./browserDocument";

type RequestHandler = NonNullable<Parameters<Session["setPermissionRequestHandler"]>[0]>;
type Permission = Parameters<RequestHandler>[1];
type Details = Parameters<RequestHandler>[3];
const MAX_PENDING = 12;
const REQUEST_TIMEOUT = 60_000;

function webOrigin(url: string): string | null {
  try {
    const parsed = new URL(url);
    if (parsed.protocol === "file:") {
      // 本地预览不能把所有文件折叠成同一个 null 来源。
      parsed.search = "";
      parsed.hash = "";
      return parsed.href;
    }
    return parsed.protocol === "https:" || parsed.protocol === "http:" ? parsed.origin : null;
  } catch {
    return null;
  }
}

function describe(permission: Permission, details: Details) {
  const unknown = { label: t("browser.permission.unknown"), canAllow: false };
  switch (permission) {
    case "media": {
      const types = "mediaTypes" in details ? details.mediaTypes : undefined;
      // Electron 41 的 getDisplayMedia 先发 media + []，这一步不授予任何音视频设备。
      if (types?.length === 0)
        return { label: t("browser.permission.display-capture"), canAllow: true };
      if (!types?.length || types.some((type) => type !== "audio" && type !== "video"))
        return unknown;
      const kind = types.includes("audio") && types.includes("video") ? "both" : types[0];
      return { label: t(`browser.permission.${kind}`), canAllow: true };
    }
    case "fileSystem": {
      if (!("filePath" in details) || !details.filePath || !details.fileAccessType) return unknown;
      return {
        label: t(
          details.fileAccessType === "writable"
            ? "browser.permission.write"
            : "browser.permission.read",
        ),
        target: details.filePath,
        canAllow: true,
      };
    }
    case "openExternal": {
      if (!("externalURL" in details) || !details.externalURL) return unknown;
      return {
        label: t("browser.permission.openExternal"),
        target: details.externalURL,
        canAllow: true,
      };
    }
    case "clipboard-read":
    case "clipboard-sanitized-write":
    case "display-capture":
    case "fullscreen":
    case "geolocation":
    case "idle-detection":
    case "mediaKeySystem":
    case "midi":
    case "midiSysex":
    case "notifications":
    case "pointerLock":
    case "keyboardLock":
    case "speaker-selection":
    case "storage-access":
    case "top-level-storage-access":
    case "window-management":
      return { label: t(`browser.permission.${permission}`), canAllow: true };
    default:
      return unknown;
  }
}

interface Pending {
  wc: WebContents;
  version: number;
  prompt: BrowserPermissionPrompt;
  callback: (allow: boolean) => void;
  checks: string[];
  timer: ReturnType<typeof setTimeout>;
}

/** 请求按到达顺序显示；仅主进程保存回调，权限检查不主动弹出交互栏。 */
export function createBrowserPermissions(
  visible: (wc: WebContents) => boolean,
  publish: (wc: WebContents, prompt: BrowserPermissionPrompt | null) => void,
) {
  let sequence = 0;
  const queue: Pending[] = [];
  const grants = new WeakMap<WebContents, Set<string>>();

  function cancel(wc: WebContents) {
    const pending = queue.filter((item) => item.wc === wc);
    for (const item of pending) finish(item, false);
  }

  function finish(item: Pending, allow: boolean) {
    const index = queue.indexOf(item);
    if (index < 0) return;
    queue.splice(index, 1);
    clearTimeout(item.timer);
    const { wc, prompt, version } = item;
    const approved =
      allow &&
      prompt.canAllow &&
      visible(wc) &&
      version === getBrowserNavigationVersion(wc) &&
      webOrigin(wc.getURL()) === (prompt.embeddedIn ?? prompt.origin);
    if (approved) {
      const keys = grants.get(wc) ?? new Set<string>();
      for (const key of item.checks) keys.add(key);
      grants.set(wc, keys);
    }
    if (!approved) {
      for (const key of item.checks) grants.get(wc)?.delete(key);
    }
    if (index === 0) publish(wc, queue[0]?.prompt ?? null);
    item.callback(approved);
  }

  function install(session: Session) {
    session.setPermissionCheckHandler((wc, permission, origin, details) => {
      if (
        !wc ||
        !visible(wc) ||
        !details.isMainFrame ||
        webOrigin(origin) !== webOrigin(wc.getURL())
      )
        return false;
      const key = permission === "media" ? `media:${details.mediaType}` : permission;
      return grants.get(wc)?.has(key) ?? false;
    });
    session.setPermissionRequestHandler((wc, permission, callback, details) => {
      const origin = webOrigin(details.requestingUrl);
      const top = visible(wc) && webOrigin(wc.getURL());
      if (
        !origin ||
        !top ||
        (details.isMainFrame && top !== origin) ||
        queue.length >= MAX_PENDING
      ) {
        callback(false);
        return;
      }
      const prompt: BrowserPermissionPrompt = {
        requestId: ++sequence,
        origin,
        embeddedIn: details.isMainFrame ? undefined : top,
        ...describe(permission, details),
      };
      // 文件和外部程序的批准仅限本次目标，子框架的批准也不能授予顶层网页。
      const checks =
        !details.isMainFrame || permission === "fileSystem" || permission === "openExternal"
          ? []
          : permission === "media" && "mediaTypes" in details
            ? (details.mediaTypes?.map((type) => `media:${type}`) ?? [])
            : [permission];
      const item: Pending = {
        wc,
        version: getBrowserNavigationVersion(wc),
        prompt,
        callback,
        checks,
        timer: setTimeout(() => finish(item, false), REQUEST_TIMEOUT),
      };
      queue.push(item);
      if (queue.length === 1) publish(wc, prompt);
    });
  }

  function reset(wc: WebContents) {
    grants.delete(wc);
    cancel(wc);
  }

  function respond(requestId: number, allow: boolean) {
    const item = queue[0];
    if (item && item.prompt.requestId === requestId) finish(item, allow === true);
  }
  return { install, respond, reset, cancel };
}
