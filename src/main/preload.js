const { contextBridge, ipcRenderer } = require("electron");
contextBridge.exposeInMainWorld("api", {
  scan: folders => ipcRenderer.invoke("scan", folders),
  launch: game => ipcRenderer.invoke("launch", game),
  pickExe: () => ipcRenderer.invoke("pickExe"),
  pickFolder: () => ipcRenderer.invoke("pickFolder"),
  onPlayed: cb => ipcRenderer.on("played", (_e, r) => cb(r)),
});
