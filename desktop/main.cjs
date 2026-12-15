const { app, BrowserWindow, shell } = require("electron");
const path = require("node:path");
const APP_URL = "https://dimonix-developer.github.io/Chatly-Ai/";
 // Local llama.cpp uses HTTP on the LAN. Permit this app's HTTPS UI to reach that endpoint while leaving CORS checks enabled.
 app.commandLine.appendSwitch("allow-running-insecure-content");
function createWindow() {
  const win = new BrowserWindow({
    width: 1280, height: 850, minWidth: 360, minHeight: 560,
    backgroundColor: "#111318", autoHideMenuBar: true,
    webPreferences: { contextIsolation: true, nodeIntegration: false, sandbox: true }
  });
  win.loadURL(APP_URL);
  win.webContents.setWindowOpenHandler(({ url }) => {
    if (url.startsWith("https://") && !url.includes("dimonix-developer.github.io/Chatly-Ai")) shell.openExternal(url);
    return { action: "deny" };
  });
}
app.whenReady().then(() => { createWindow(); app.on("activate", () => { if (BrowserWindow.getAllWindows().length === 0) createWindow(); }); });
app.on("window-all-closed", () => { if (process.platform !== "darwin") app.quit(); });
