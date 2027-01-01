import { app } from "electron";
import { disposeComputerHost } from "../computer/computerLifecycle";
import { procService } from "../proc/procService";
import { pendingDesktopRefresh } from "../remote/desktopAuth";
import { remoteService } from "../remote/remoteService";
import { disposeVoiceHost } from "../voice/voiceHost";
import { requestProcessQuitPrompt } from "./closePrompt";
import { getQuitProcPolicy, setQuitProcPolicy } from "./quitPolicy";
import { markQuitting } from "./tray";

/** 普通退出与更新共用退出确认。确认后才停止远程连接，避免取消退出时中断手机访问。 */
export function registerQuitLifecycle(): void {
  let waitingForServices = false;
  app.on("before-quit", (event) => {
    if (waitingForServices) {
      event.preventDefault();
      return;
    }
    if (getQuitProcPolicy() === null && procService.listAllAlive().length > 0) {
      event.preventDefault();
      if (!requestProcessQuitPrompt()) {
        // 没有可接管询问的主窗口时保留既有的默认退出策略。
        setQuitProcPolicy("kill");
        app.quit();
      }
      return;
    }
    markQuitting();
    disposeComputerHost();
    // 身份服务可能已经轮换了 refresh token，等正在进行的刷新落盘再退出。
    const refresh = pendingDesktopRefresh();
    const speech = disposeVoiceHost();
    if (!refresh && !speech) return;
    event.preventDefault();
    waitingForServices = true;
    remoteService.stop();
    void Promise.allSettled([refresh, speech]).then(() => {
      waitingForServices = false;
      app.quit();
    });
  });
}
