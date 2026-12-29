const { contextBridge, ipcRenderer } = require("electron");

contextBridge.exposeInMainWorld("desktop", {
  capture: {
    submit: (selection) => ipcRenderer.send("capture:selected", selection),
    cancel: () => ipcRenderer.send("capture:cancel"),
  },
});
