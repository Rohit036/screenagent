const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  review: {
    get: () => ipcRenderer.invoke("review:get"),
  },
});
