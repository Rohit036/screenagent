const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  settings: {
    open: () => ipcRenderer.send("settings:open"),
  },
});
