import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { once } from "node:events";
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import path from "node:path";
import { setTimeout as delay } from "node:timers/promises";

export interface GuideBrowserLayer {
  visible: number;
  windows: number;
  printed?: boolean;
  accentPixels?: number;
  textPixels?: number;
  bounds?: number[];
}

/** DevTools belongs exclusively to a browser started with this run's disposable profile. */
class GuideDevTools {
  private serial = 0;
  private pending = new Map<
    number,
    { resolve: (value: unknown) => void; reject: (error: Error) => void }
  >();
  constructor(private socket: WebSocket) {
    socket.addEventListener("message", (event) => {
      const value = JSON.parse(String(event.data)) as {
        id?: number;
        result?: unknown;
        error?: unknown;
      };
      if (!value.id) return;
      const pending = this.pending.get(value.id);
      if (!pending) return;
      this.pending.delete(value.id);
      if (value.error) pending.reject(new Error("GUIDE_BROWSER_COMMAND"));
      else pending.resolve(value.result);
    });
    const close = () => {
      for (const pending of this.pending.values())
        pending.reject(new Error("GUIDE_BROWSER_CLOSED"));
      this.pending.clear();
    };
    socket.addEventListener("close", close);
    socket.addEventListener("error", close);
  }
  static async connect(url: string) {
    const address = new URL(url);
    assert.equal(address.protocol, "ws:");
    assert.equal(address.hostname, "127.0.0.1");
    const socket = new WebSocket(url);
    await new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => reject(new Error("GUIDE_BROWSER_CONNECT")), 5000);
      socket.addEventListener(
        "open",
        () => {
          clearTimeout(timer);
          resolve();
        },
        { once: true },
      );
      socket.addEventListener(
        "error",
        () => {
          clearTimeout(timer);
          reject(new Error("GUIDE_BROWSER_CONNECT"));
        },
        { once: true },
      );
    });
    return new GuideDevTools(socket);
  }
  async send<T>(method: string, params: object = {}, sessionId?: string): Promise<T> {
    const id = ++this.serial;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error("GUIDE_BROWSER_TIMEOUT"));
      }, 5000);
      this.pending.set(id, {
        resolve: (value) => {
          clearTimeout(timer);
          resolve(value as T);
        },
        reject: (error) => {
          clearTimeout(timer);
          reject(error);
        },
      });
      this.socket.send(JSON.stringify({ id, method, params, sessionId }));
    });
  }
  close() {
    this.socket.close();
  }
}

export async function guideUntil<T>(
  read: () => Promise<T | undefined>,
  label: string,
  timeoutMs = 8000,
): Promise<T> {
  const until = Date.now() + timeoutMs;
  for (;;) {
    const value = await read();
    if (value !== undefined) return value;
    assert.ok(Date.now() < until, label);
    await delay(30);
  }
}

/** A normal installed browser displaying static local documentation, with no test script in the page. */
export async function startGuideBrowser(directory: string, browser: "chrome" | "edge") {
  const prefix = `PiDesk Guide ${path.basename(directory)}`;
  const title = `${prefix} 使用说明`;
  const otherTitle = `${prefix} 备用资料`;
  const server = createServer((request, response) => {
    const route = new URL(request.url ?? "/", "http://127.0.0.1");
    const privacy = route.pathname === "/privacy";
    const name = route.pathname === "/other" ? otherTitle : title;
    response.setHeader("Content-Type", "text/html; charset=utf-8");
    response.setHeader(
      "Content-Security-Policy",
      "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
    );
    response.end(
      '<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>' +
        (privacy ? `${prefix} 隐私说明` : name) +
        "</title>" +
        "<style>body{font:20px/1.8 system-ui;max-width:650px;margin:48px auto;padding:0 24px;color:#202020;background:#fff}summary,a{cursor:pointer}summary{padding:16px;border:1px solid #777}a{display:inline-block;padding:16px}h1{font-size:30px}</style>" +
        (privacy
          ? "<h1>隐私说明</h1><h2>仅共享所选窗口</h2><p>截图和控件文字发送给当前模型，并保存在当前会话中。用户可随时停止共享。</p>"
          : '<h1>PiDesk 使用说明</h1><p>本页介绍如何跟随助手学习应用功能。</p><details id="guide"><summary>桌面引导</summary><p>要结束引导，请点击 PiDesk 顶栏的“停止桌面共享”。操作始终由你自己完成。</p><a id="privacy" href="/privacy">查看隐私说明</a></details>') +
        "</html>",
    );
  });
  server.listen(0, "127.0.0.1");
  await once(server, "listening");
  const address = server.address();
  assert.ok(address && typeof address !== "string");
  const origin = `http://127.0.0.1:${address.port}`;
  const executable = process.env.PIDESK_GUIDE_LAUNCHER;
  assert.ok(executable, "GUIDE_BROWSER_LAUNCHER");
  const profile = path.join(directory, "browser-profile");
  const child = spawn(executable, ["--guide-browser-launch"], {
    windowsHide: true,
    stdio: "pipe",
    env: {
      ...process.env,
      USERPROFILE: process.env.PIDESK_GUIDE_BROWSER_USERPROFILE ?? process.env.USERPROFILE,
      LOCALAPPDATA: process.env.PIDESK_GUIDE_BROWSER_LOCALAPPDATA ?? process.env.LOCALAPPDATA,
      APPDATA: process.env.PIDESK_GUIDE_BROWSER_APPDATA ?? process.env.APPDATA,
      PIDESK_GUIDE_BROWSER_APP: browser,
      PIDESK_GUIDE_BROWSER_URL: `${origin}/`,
      PIDESK_GUIDE_BROWSER_PROFILE: profile,
      PIDESK_GUIDE_ARTIFACT: path.join(directory, "guide-layer.bmp"),
    },
  });
  let launchCode = "UNKNOWN";
  child.stderr.on("data", (chunk: Buffer) => {
    const code = /0x[0-9a-f]{8}/i.exec(chunk.toString())?.[0];
    if (code) launchCode = code;
  });
  let output = "";
  let layer: ((value: GuideBrowserLayer) => void) | undefined;
  child.stdout.setEncoding("utf8");
  child.stdout.on("data", (chunk: string) => {
    output += chunk;
    for (;;) {
      const newline = output.indexOf("\n");
      if (newline < 0) break;
      const line = output.slice(0, newline).trim();
      output = output.slice(newline + 1);
      if (line.startsWith("guide-browser-layer=")) {
        const parsed = JSON.parse(line.slice("guide-browser-layer=".length));
        const { visible, windows, printed, accentPixels, textPixels, bounds } = parsed;
        layer?.({ visible, windows, printed, accentPixels, textPixels, bounds });
      }
    }
  });
  const closeLauncher = () => {
    child.stdin.end("exit\n");
    return guideUntil(
      async () => (child.exitCode !== null ? true : undefined),
      "GUIDE_BROWSER_EXIT",
      5000,
    ).catch(() => child.kill());
  };
  let launchError = false;
  child.on("error", () => {
    launchError = true;
  });
  let cdp: GuideDevTools | undefined;
  try {
    const portFile = await guideUntil(
      async () => {
        if (launchError || child.exitCode !== null)
          throw new Error(`GUIDE_BROWSER_LAUNCH_${launchCode}`);
        return readFile(path.join(profile, "DevToolsActivePort"), "utf8").catch(() => undefined);
      },
      "GUIDE_BROWSER_PORT",
      15000,
    );
    const [port, endpoint] = portFile.trim().split(/\r?\n/);
    assert.ok(/^[0-9]+$/.test(port) && endpoint.startsWith("/devtools/browser/"));
    const client = await GuideDevTools.connect(`ws://127.0.0.1:${port}${endpoint}`);
    cdp = client;
    const command = await client.send<{ arguments: string[] }>("Browser.getBrowserCommandLine");
    assert.ok(command.arguments.includes(`--user-data-dir=${profile}`), "GUIDE_BROWSER_PROFILE");
    const processes = await client.send<{ processInfo: { type: string; id: number }[] }>(
      "SystemInfo.getProcessInfo",
    );
    const browserProcesses = processes.processInfo.filter((process) => process.type === "browser");
    assert.equal(browserProcesses.length, 1);
    const version = await client.send<{ product: string }>("Browser.getVersion");
    const targets = await client.send<{ targetInfos: { targetId: string; url: string }[] }>(
      "Target.getTargets",
    );
    const primary = targets.targetInfos.filter((target) => target.url === `${origin}/`);
    assert.equal(primary.length, 1);
    const targetId = primary[0].targetId;
    const attached = await client.send<{ sessionId: string }>("Target.attachToTarget", {
      targetId,
      flatten: true,
    });
    const sessionId = attached.sessionId;
    const evaluate = async <T>(expression: string): Promise<T> => {
      const result = await client.send<{ result: { value: T }; exceptionDetails?: unknown }>(
        "Runtime.evaluate",
        { expression, returnByValue: true },
        sessionId,
      );
      assert.ok(!result.exceptionDetails, "GUIDE_BROWSER_READBACK");
      return result.result.value;
    };
    await guideUntil(
      async () => ((await evaluate<string>("document.title")) === title ? true : undefined),
      "GUIDE_BROWSER_DOCUMENT",
    );
    const second = await client.send<{ targetId: string }>("Target.createTarget", {
      url: `${origin}/other`,
      newWindow: true,
      background: true,
    });
    const otherWindow = await client.send<{ windowId: number }>("Browser.getWindowForTarget", {
      targetId: second.targetId,
    });
    await client.send("Browser.setWindowBounds", {
      windowId: otherWindow.windowId,
      bounds: { left: 720, top: 120, width: 900, height: 700 },
    });
    return {
      pid: browserProcesses[0].id,
      title,
      otherTitle,
      product: version.product,
      evaluate,
      async snapshotLayer(hwnd: string) {
        assert.ok(/^-?[1-9][0-9]*$/.test(hwnd));
        const value = await new Promise<GuideBrowserLayer>((resolve, reject) => {
          const timer = setTimeout(() => {
            layer = undefined;
            reject(new Error("GUIDE_LAYER_TIMEOUT"));
          }, 3000);
          layer = (result) => {
            clearTimeout(timer);
            layer = undefined;
            resolve(result);
          };
          child.stdin.write(`snapshot ${hwnd}\n`);
        });
        return { value, bitmap: await readFile(path.join(directory, "guide-layer.bmp")) };
      },
      rename: (next: string) => evaluate(`document.title = ${JSON.stringify(next)}`),
      closeOther: () => client.send("Target.closeTarget", { targetId: second.targetId }),
      closeTarget: () => client.send("Target.closeTarget", { targetId }),
      async reset() {
        await client.send("Page.navigate", { url: `${origin}/` }, sessionId);
        await guideUntil(
          async () => ((await evaluate<string>("document.title")) === title ? true : undefined),
          "GUIDE_BROWSER_RESET",
        );
      },
      async click(selector: "#guide > summary" | "#privacy") {
        const point = await evaluate<{ x: number; y: number } | null>(
          "(() => { const element = document.querySelector(" +
            JSON.stringify(selector) +
            "); if (!element) return null; const rect = element.getBoundingClientRect(); return rect.width && rect.height ? { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 } : null; })()",
        );
        assert.ok(point, "GUIDE_BROWSER_CLICK_TARGET");
        await client.send(
          "Input.dispatchMouseEvent",
          { type: "mousePressed", ...point, button: "left", clickCount: 1 },
          sessionId,
        );
        await client.send(
          "Input.dispatchMouseEvent",
          { type: "mouseReleased", ...point, button: "left", clickCount: 1 },
          sessionId,
        );
      },
      async close() {
        await client.send("Browser.close").catch(() => {});
        client.close();
        await closeLauncher();
        server.closeAllConnections();
        await new Promise<void>((resolve) => server.close(() => resolve()));
      },
    };
  } catch (error) {
    await cdp?.send("Browser.close").catch(() => {});
    cdp?.close();
    await closeLauncher();
    server.closeAllConnections();
    await new Promise<void>((resolve) => server.close(() => resolve()));
    throw error;
  }
}
