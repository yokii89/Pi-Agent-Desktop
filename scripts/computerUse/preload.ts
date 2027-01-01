import { contextBridge, ipcRenderer } from "electron";

contextBridge.exposeInMainWorld("voiceProbe", {
  submit: async (audio: unknown) => {
    const result: unknown = await ipcRenderer.invoke("pidesk:p0Voice:submit", audio);
    if (!result || typeof result !== "object" || !("ok" in result) || result.ok !== true)
      throw new Error("P0 voice probe failed");
  },
});
