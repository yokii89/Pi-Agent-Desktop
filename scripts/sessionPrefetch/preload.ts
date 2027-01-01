import { contextBridge, ipcRenderer } from "electron";

// Registered only by the disposable regression host, never by the application.
contextBridge.exposeInMainWorld("sessionStartupCheck", {
  clock: (): Promise<number> => ipcRenderer.invoke("startup-check:clock"),
  mark: (stage: string, rendererMs: number) =>
    ipcRenderer.send("startup-check:mark", stage, rendererMs),
  click: (x: number, y: number): Promise<void> => ipcRenderer.invoke("startup-check:click", x, y),
  type: (text: string): Promise<void> => ipcRenderer.invoke("startup-check:type", text),
  clear: (): Promise<void> => ipcRenderer.invoke("startup-check:clear"),
  check: (stage: string): Promise<void> => ipcRenderer.invoke("startup-check:check", stage),
});
