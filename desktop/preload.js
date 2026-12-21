const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  capture: {
    get: () => ipcRenderer.invoke("capture:get"),
    submit: (dataUrl) => ipcRenderer.send("capture:selected", dataUrl),
    cancel: () => ipcRenderer.send("capture:cancel"),
  },
  review: {
    get: () => ipcRenderer.invoke("review:get"),
  },
  settings: {
    open: () => ipcRenderer.send("settings:open"),
    get: () => ipcRenderer.invoke("settings:get"),
    save: (payload) => ipcRenderer.invoke("settings:save", payload),
    close: () => ipcRenderer.send("settings:close"),
  },
});
