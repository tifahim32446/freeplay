"use strict";
const { app, BrowserWindow, ipcMain, dialog, shell } = require("electron");
const path = require("path"), fs = require("fs"), { spawn } = require("child_process");
const { scanAll } = require("./scanner");
let win = null;

function createWindow() {
  win = new BrowserWindow({
    width: 1280, height: 800, minWidth: 900, minHeight: 600, backgroundColor: "#060a14", autoHideMenuBar: true,
    title: "Freeplay",
    webPreferences: { preload: path.join(__dirname, "preload.js"), contextIsolation: true, nodeIntegration: false, sandbox: true },
  });
  win.setMenuBarVisibility(false);
  win.loadFile(path.join(__dirname, "..", "renderer", "index.html"));
  win.webContents.setWindowOpenHandler(({ url }) => { if (/^https:\/\//.test(url)) shell.openExternal(url); return { action: "deny" }; });
  win.webContents.on("will-navigate", e => e.preventDefault());
  win.webContents.on("before-input-event", (e, i) => {
    if (i.type === "keyDown" && i.key === "F11") { win.setFullScreen(!win.isFullScreen()); e.preventDefault(); }
  });
}

ipcMain.handle("scan", async (_e, folders) => ({
  games: await scanAll(Array.isArray(folders) ? folders.filter(f => typeof f === "string") : []),
}));
ipcMain.handle("pickExe", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openFile"], filters: [{ name: "Game (.exe)", extensions: ["exe"] }] });
  return r.canceled ? "" : r.filePaths[0];
});
ipcMain.handle("pickFolder", async () => {
  const r = await dialog.showOpenDialog(win, { properties: ["openDirectory"] });
  return r.canceled ? "" : r.filePaths[0];
});
ipcMain.handle("launch", (_e, g) => new Promise(res => {
  const t = g && g.target;
  if (typeof t !== "string" || !t) return res({ ok: false, error: "No launch target saved for this game. Remove it and use Add game to pick its .exe." });
  if (/^steam:\/\/rungameid\/\d+$/.test(t)) {
    shell.openExternal(t).then(() => res({ ok: true }), x => res({ ok: false, error: String(x.message || x) }));
    return;
  }
  if (!path.isAbsolute(t) || !/\.exe$/i.test(t) || !fs.existsSync(t)) return res({ ok: false, error: "Game file not found: " + t });
  const start = Date.now(); let c;
  try { c = spawn(t, [], { cwd: path.dirname(t), stdio: "ignore" }); } catch (x) { return res({ ok: false, error: x.message }); }
  c.once("error", x => res({ ok: false, error: x.message }));
  c.once("spawn", () => res({ ok: true }));
  c.once("exit", () => {
    const h = (Date.now() - start) / 36e5;
    if (h >= 1 / 60 && win && !win.isDestroyed()) win.webContents.send("played", { name: g.name, hours: h });
  });
}));

if (!app.requestSingleInstanceLock()) app.quit();
else {
  app.on("second-instance", () => { if (win) { if (win.isMinimized()) win.restore(); win.focus(); } });
  app.whenReady().then(createWindow);
  app.on("window-all-closed", () => app.quit());
}
