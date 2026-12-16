import { app, BrowserWindow } from "electron";

app.disableHardwareAcceleration();
app.commandLine.appendSwitch("disable-renderer-backgrounding");
const deadline = setTimeout(() => {
  console.error("Context usage renderer benchmark exceeded 45 seconds");
  app.exit(1);
}, 45000);

/** 不在 ESM 顶层等待 ready，否则 Electron 会等待模块求值而互锁。 */
async function main(): Promise<void> {
  await app.whenReady();
  const window = new BrowserWindow({
    show: false,
    width: 1000,
    height: 1000,
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });
  window.webContents.on("console-message", (_event, level, message) => {
    if (level === 3) console.error(message);
  });
  try {
    const file = process.env.PIDESK_CONTEXT_BENCH_HTML;
    if (!file) throw new Error("Missing benchmark HTML");
    await window.loadFile(file);
    const warm = await window.webContents.executeJavaScript("window.runContextUsageBenchmark()");
    if (!warm?.samples?.length) throw new Error("Renderer warmup failed");
    const result = await window.webContents.executeJavaScript("window.runContextUsageBenchmark()");
    console.log(
      `PIDESK_CONTEXT_BENCH:${JSON.stringify({ ...result, electron: process.versions.electron, chromium: process.versions.chrome })}`,
    );
  } finally {
    window.destroy();
  }
}

void main().then(
  () => {
    clearTimeout(deadline);
    app.exit(0);
  },
  (error: unknown) => {
    console.error(error);
    clearTimeout(deadline);
    app.exit(1);
  },
);
