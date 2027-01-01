import { contextBridge, ipcRenderer } from "electron";

// Registered only by the disposable benchmark host, never by the application.
contextBridge.exposeInMainWorld("prefetchBenchmark", {
  clock: (): Promise<number> => ipcRenderer.invoke("prefetch-bench:clock"),
  mark: (stage: string, rendererMs: number) =>
    ipcRenderer.send("prefetch-bench:mark", stage, rendererMs),
  click: (x: number, y: number): Promise<void> => ipcRenderer.invoke("prefetch-bench:click", x, y),
  type: (text: string): Promise<void> => ipcRenderer.invoke("prefetch-bench:type", text),
});
