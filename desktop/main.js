const {
  app,
  BrowserWindow,
  Menu,
  Tray,
  dialog,
  globalShortcut,
  ipcMain,
  nativeImage,
  screen,
  shell,
  systemPreferences,
  desktopCapturer,
  safeStorage,
} = require("electron");
const { spawn } = require("child_process");
const fs = require("fs");
const http = require("http");
const net = require("net");
const os = require("os");
const path = require("path");

app.setName("Screenshot Notes");

const APP_NAME = "Screenshot Notes";
let backendPort = 8000;
let backendUrl = `http://127.0.0.1:${backendPort}`;
const REGION_SHORTCUT = "CommandOrControl+Shift+Y";
const FULL_SHORTCUT = "CommandOrControl+Shift+U";

const projectRoot = app.isPackaged ? process.resourcesPath : path.resolve(__dirname, "..");
const extensionDir = app.isPackaged
  ? path.join(process.resourcesPath, "extension")
  : path.join(projectRoot, "extension");
const uiDir = path.join(__dirname, "ui");
const preloadPath = path.join(__dirname, "preload.js");
const agentPreloadPath = path.join(__dirname, "agent-preload.js");

let settingsWindow = null;
let appSettings = { apiKey: "", model: "", baseUrl: "" };
let uiServer = null;
let uiOrigin = null;
let backendProcess = null;
let backendOwned = false;
let backendLogPath = null;
let backendHealth = null;
let backendExitMessage = null;
let tray = null;
let agentWindow = null;
let quitting = false;
let firstRunWindowOpened = false;
let captureInProgress = false;

const overlayWindows = new Map();
const reviewWindows = new Set();
const reviewPayloads = new Map();

function log(message) {
  const line = `[desktop] ${message}`;
  console.log(line);
  try {
    if (backendLogPath) fs.appendFileSync(backendLogPath, `${line}\n`);
  } catch {
    // Logging must never take down the app.
  }
}

function showError(message, detail = "") {
  dialog.showMessageBoxSync({
    type: "error",
    title: APP_NAME,
    message,
    detail,
    buttons: ["OK"],
  });
}

function httpRequest(url, { method = "GET", headers = {}, timeout = 3000, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const request = http.request(url, { method, headers, timeout }, (response) => {
      let data = "";
      response.setEncoding("utf8");
      response.on("data", (chunk) => {
        data += chunk;
      });
      response.on("end", () => {
        let json = null;
        try {
          json = data ? JSON.parse(data) : null;
        } catch {
          // Keep the raw body available for error messages.
        }
        resolve({ status: response.statusCode || 0, headers: response.headers, body: data, json });
      });
    });
    request.on("timeout", () => request.destroy(new Error("Request timed out.")));
    request.on("error", reject);
    if (body) request.write(body);
    request.end();
  });
}

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function settingsFilePath() {
  return path.join(app.getPath("userData"), "settings.json");
}

async function loadAppSettings() {
  appSettings = { apiKey: "", model: "", baseUrl: "" };
  let saved;
  try {
    saved = JSON.parse(fs.readFileSync(settingsFilePath(), "utf8"));
  } catch (error) {
    if (error.code !== "ENOENT") log(`Could not read settings: ${error.message}`);
    return;
  }
  if (!saved || typeof saved !== "object") return;
  let apiKey = "";
  if (typeof saved.apiKey === "string" && saved.apiKey) {
    if (saved.apiKeyEncrypted) {
      try {
        if (await safeStorage.isAsyncEncryptionAvailable()) {
          const decrypted = await safeStorage.decryptStringAsync(Buffer.from(saved.apiKey, "base64"));
          apiKey = decrypted.result;
        }
      } catch (error) {
        log(`Could not decrypt the saved API key: ${error.message}`);
      }
    } else {
      apiKey = saved.apiKey;
    }
  }
  appSettings = {
    apiKey,
    model: typeof saved.model === "string" ? saved.model : "",
    baseUrl: typeof saved.baseUrl === "string" ? saved.baseUrl : "",
  };
}

async function writeAppSettings() {
  const data = { model: appSettings.model, baseUrl: appSettings.baseUrl };
  if (appSettings.apiKey) {
    if (await safeStorage.isAsyncEncryptionAvailable()) {
      data.apiKey = (await safeStorage.encryptStringAsync(appSettings.apiKey)).toString("base64");
      data.apiKeyEncrypted = true;
    } else {
      data.apiKey = appSettings.apiKey;
      data.apiKeyEncrypted = false;
    }
  }
  try {
    const file = settingsFilePath();
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `${JSON.stringify(data, null, 2)}\n`, { mode: 0o600 });
  } catch (error) {
    throw new Error(`Could not save settings: ${error.message}`);
  }
}

function backendEnvironment() {
  const env = {
    ...process.env,
    PYTHONUNBUFFERED: "1",
    SCREENSHOT_BACKEND_PORT: String(backendPort),
    SCREENSHOT_DESKTOP_ORIGIN: uiOrigin,
  };
  if (appSettings.apiKey) env.DEEPSEEK_API_KEY = appSettings.apiKey;
  if (appSettings.model) env.DEEPSEEK_MODEL = appSettings.model;
  if (appSettings.baseUrl) env.DEEPSEEK_BASE_URL = appSettings.baseUrl;
  return env;
}

async function settingsInfo() {
  return {
    hasKey: Boolean(appSettings.apiKey),
    model: appSettings.model,
    baseUrl: appSettings.baseUrl,
    namingConfigured: Boolean(backendHealth?.naming_configured),
    keySource: appSettings.apiKey ? "settings" : backendHealth?.naming_configured ? "env" : "none",
    encrypted: await safeStorage.isAsyncEncryptionAvailable(),
  };
}

async function restartBackend() {
  stopBackend();
  await wait(250);
  return startBackend();
}

function findFreePort() {
  const configured = Number(process.env.SCREENSHOT_DESKTOP_BACKEND_PORT || "");
  if (Number.isInteger(configured) && configured > 0 && configured < 65536) {
    return Promise.resolve(configured);
  }
  return new Promise((resolve, reject) => {
    const probe = net.createServer();
    probe.once("error", reject);
    probe.listen(0, "127.0.0.1", () => {
      const port = probe.address().port;
      probe.close(() => resolve(port));
    });
  });
}

async function backendIsHealthy() {
  try {
    const response = await httpRequest(`${backendUrl}/api/health`, { timeout: 1000 });
    if (response.status === 200 && response.json?.status === "ok") {
      backendHealth = response.json;
      return true;
    }
  } catch {
    // The backend is not up yet.
  }
  return false;
}

function startUiServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((request, response) => {
      try {
        const url = new URL(request.url || "/", "http://127.0.0.1");
        const pathname = decodeURIComponent(url.pathname);
        let base;
        let relative;
        if (pathname.startsWith("/extension/")) {
          base = extensionDir;
          relative = pathname.slice("/extension/".length);
        } else if (pathname.startsWith("/ui/")) {
          base = uiDir;
          relative = pathname.slice("/ui/".length);
        } else if (pathname === "/") {
          response.writeHead(302, { Location: "/extension/agent.html" });
          response.end();
          return;
        } else {
          response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
          response.end("Not found");
          return;
        }
        if (!relative || relative.includes("\0")) {
          response.writeHead(400);
          response.end("Bad request");
          return;
        }
        const filePath = path.resolve(base, relative);
        if (filePath !== base && !filePath.startsWith(`${base}${path.sep}`)) {
          response.writeHead(403);
          response.end("Forbidden");
          return;
        }
        fs.readFile(filePath, (error, data) => {
          if (error) {
            response.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" });
            response.end("Not found");
            return;
          }
          const types = {
            ".html": "text/html; charset=utf-8",
            ".css": "text/css; charset=utf-8",
            ".js": "text/javascript; charset=utf-8",
            ".json": "application/json; charset=utf-8",
            ".png": "image/png",
            ".svg": "image/svg+xml",
            ".ico": "image/x-icon",
          };
          let payload = data;
          if (path.extname(filePath).toLowerCase() === ".html") {
            let html = data.toString("utf8");
            html = html.replace(/http:\/\/127\.0\.0\.1:8000/g, backendUrl);
            html = html.replace(
              "</head>",
              `<script>window.SCREENSHOT_API_BASE=${JSON.stringify(backendUrl)};</script></head>`,
            );
            payload = Buffer.from(html, "utf8");
          }
          response.writeHead(200, {
            "Content-Type": types[path.extname(filePath).toLowerCase()] || "application/octet-stream",
            "Cache-Control": "no-store",
          });
          response.end(payload);
        });
      } catch (error) {
        response.writeHead(500, { "Content-Type": "text/plain; charset=utf-8" });
        response.end(String(error.message || error));
      }
    });
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      uiServer = server;
      uiOrigin = `http://127.0.0.1:${server.address().port}`;
      resolve(uiOrigin);
    });
  });
}

function backendCommand() {
  if (app.isPackaged) {
    const executable = process.platform === "win32" ? "screenshot-notes-backend.exe" : "screenshot-notes-backend";
    const candidate = path.join(process.resourcesPath, "backend", executable);
    if (fs.existsSync(candidate)) return { command: candidate, args: [], standalone: true };
  }
  const override = process.env.SCREENSHOT_BACKEND_PYTHON;
  if (override) return { command: override, args: [] };
  const venvPython = path.join(
    projectRoot,
    "venv",
    process.platform === "win32" ? "Scripts" : "bin",
    process.platform === "win32" ? "python.exe" : "python",
  );
  if (fs.existsSync(venvPython)) return { command: venvPython, args: [] };
  return { command: process.platform === "win32" ? "python" : "python3", args: [] };
}

function captureBackendOutput(child) {
  const append = (chunk) => {
    const text = chunk.toString();
    process.stdout.write(text);
    try {
      if (backendLogPath) fs.appendFileSync(backendLogPath, text);
    } catch {
      // Ignore log I/O errors.
    }
  };
  child.stdout?.on("data", append);
  child.stderr?.on("data", append);
}

async function startBackend() {
  backendLogPath = path.join(app.getPath("userData"), "backend.log");
  try {
    fs.mkdirSync(path.dirname(backendLogPath), { recursive: true });
    fs.writeFileSync(backendLogPath, `Screenshot Notes backend log\nStarted: ${new Date().toISOString()}\n\n`);
  } catch {
    backendLogPath = null;
  }

  const { command, args, standalone = false } = backendCommand();
  const childArgs = standalone
    ? args
    : [
        ...args,
        "-m",
        "uvicorn",
        "backend.app:app",
        "--host",
        "127.0.0.1",
        "--port",
        String(backendPort),
        "--log-level",
        "warning",
      ];
  backendProcess = spawn(command, childArgs, {
    cwd: projectRoot,
    env: backendEnvironment(),
    windowsHide: true,
    stdio: ["ignore", "pipe", "pipe"],
  });
  backendOwned = true;
  backendExitMessage = null;
  backendProcess.on("error", (error) => {
    backendExitMessage = `Could not launch ${command}: ${error.message}`;
  });
  backendProcess.on("exit", (code, signal) => {
    backendOwnerExit(code, signal);
  });
  captureBackendOutput(backendProcess);

  const started = Date.now();
  while (Date.now() - started < 30000) {
    if (backendExitMessage) throw new Error(backendExitMessage);
    if (backendProcess.exitCode !== null) {
      throw new Error(`The backend exited with code ${backendProcess.exitCode}.`);
    }
    if (await backendIsHealthy()) {
      log(`Backend ready at ${new Date().toISOString()}`);
      return true;
    }
    await wait(300);
  }
  throw new Error("Timed out waiting for the local backend to start.");
}

function backendOwnerExit(code, signal) {
  if (!backendOwned || quitting) return;
  log(`Backend exited (${signal || code}).`);
  if (agentWindow && !agentWindow.isDestroyed()) {
    agentWindow.webContents.send("backend-exit-info", { code, signal });
  }
}

function stopBackend() {
  backendHealth = null;
  if (backendProcess && backendOwned) {
    try {
      backendProcess.kill("SIGTERM");
    } catch {
      // Already exited.
    }
    backendProcess = null;
    backendOwned = false;
  }
}

async function waitForBackendStartupOrQuit() {
  try {
    await startBackend();
    return true;
  } catch (error) {
    showError(
      "Could not start the local Screenshot Notes backend.",
      `${error.message}\n\nCheck that the venv exists, the selected backend port is free, and the backend log is readable.`,
    );
    log(error.stack || String(error));
    return false;
  }
}

function createWindowOptions(extra = {}) {
  return {
    show: false,
    icon: path.join(extensionDir, "icons", "icon128.png"),
    backgroundColor: "#f7f8f3",
    webPreferences: {
      contextIsolation: true,
      nodeIntegration: false,
    },
    ...extra,
  };
}

function openAgentWindow() {
  if (agentWindow && !agentWindow.isDestroyed()) {
    agentWindow.show();
    agentWindow.focus();
    return;
  }
  agentWindow = new BrowserWindow(
    createWindowOptions({
      width: 1080,
      height: 840,
      minWidth: 720,
      minHeight: 560,
      title: "Agent log · Screenshot Notes",
      webPreferences: {
        preload: agentPreloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    }),
  );
  agentWindow.loadURL(`${uiOrigin}/extension/agent.html`);
  agentWindow.once("ready-to-show", () => agentWindow.show());
  agentWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (/^https?:/i.test(url)) shell.openExternal(url);
    return { action: "deny" };
  });
  agentWindow.on("closed", () => {
    agentWindow = null;
  });
}

function openSettingsWindow() {
  if (!uiOrigin) return;
  if (settingsWindow && !settingsWindow.isDestroyed()) {
    settingsWindow.show();
    settingsWindow.focus();
    return;
  }
  settingsWindow = new BrowserWindow(
    createWindowOptions({
      width: 520,
      height: 680,
      minWidth: 420,
      minHeight: 560,
      title: "Settings · Screenshot Notes",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    }),
  );
  settingsWindow.loadURL(`${uiOrigin}/ui/settings.html`);
  settingsWindow.once("ready-to-show", () => settingsWindow.show());
  settingsWindow.on("closed", () => {
    settingsWindow = null;
  });
}

function openNotesFolder() {
  httpRequest(`${backendUrl}/api/health`, { timeout: 2000 })
    .then((response) => {
      const notesPath = response.json?.notes_path;
      if (notesPath) shell.showItemInFolder(notesPath);
      else throw new Error("The backend health response did not include a notes path.");
    })
    .catch((error) => showError("Could not open the notes folder.", error.message));
}

function openBackendLog() {
  if (!backendLogPath || !fs.existsSync(backendLogPath)) {
    showError("No backend log has been written yet.");
    return;
  }
  shell.openPath(backendLogPath);
}

function openEnvFile() {
  const envPath = path.join(projectRoot, ".env");
  if (!fs.existsSync(envPath)) {
    showError("The .env settings file was not found.", `Expected at ${envPath}`);
    return;
  }
  shell.openPath(envPath);
}

function appMenuTemplate() {
  return [
    ...(process.platform === "darwin"
      ? [
          {
            label: APP_NAME,
            submenu: [
              { role: "about" },
              { type: "separator" },
              { label: "Settings…", accelerator: "CommandOrControl+,", click: openSettingsWindow },
              { type: "separator" },
              { role: "quit" },
            ],
          },
        ]
      : []),
    {
      label: "Capture",
      submenu: [
        { label: "Capture region", accelerator: REGION_SHORTCUT, click: () => captureRegion().catch(reportCaptureError) },
        { label: "Capture full screen", accelerator: FULL_SHORTCUT, click: () => captureFullScreen().catch(reportCaptureError) },
        { type: "separator" },
        { label: "Request Screen Recording access…", click: () => requestScreenPermission() },
      ],
    },
    {
      label: "Agent",
      submenu: [
        ...(process.platform === "darwin"
          ? []
          : [{ label: "Settings…", accelerator: "CommandOrControl+,", click: openSettingsWindow }]),
        ...(process.platform === "darwin" ? [] : [{ type: "separator" }]),
        { label: "Agent & logs", click: openAgentWindow },
        { label: "Open notes folder", click: openNotesFolder },
        { label: "Open backend log", click: openBackendLog },
      ],
    },
    {
      label: "Edit",
      submenu: [{ role: "undo" }, { role: "redo" }, { type: "separator" }, { role: "cut" }, { role: "copy" }, { role: "paste" }, { role: "selectAll" }],
    },
    {
      label: "Window",
      submenu: [{ role: "minimize" }, { role: "close" }],
    },
  ];
}

function setupMenus() {
  Menu.setApplicationMenu(Menu.buildFromTemplate(appMenuTemplate()));
  const icon = nativeImage.createFromPath(path.join(extensionDir, "icons", "icon16.png"));
  tray = new Tray(icon);
  tray.setToolTip("Screenshot Notes — ⌘⇧Y region, ⌘⇧U full screen");
  tray.setContextMenu(
    Menu.buildFromTemplate([
      { label: "Capture region", accelerator: REGION_SHORTCUT, click: () => captureRegion().catch(reportCaptureError) },
      { label: "Capture full screen", accelerator: FULL_SHORTCUT, click: () => captureFullScreen().catch(reportCaptureError) },
      { type: "separator" },
      { label: "Agent & logs", click: openAgentWindow },
      { type: "separator" },
      { label: "Quit Screenshot Notes", click: quitApp },
    ]),
  );
  tray.on("double-click", openAgentWindow);
  tray.on("click", () => {
    if (process.platform === "darwin") tray.popUpContextMenu();
    else openAgentWindow();
  });
}

function registerShortcuts() {
  const region = globalShortcut.register(REGION_SHORTCUT, () => captureRegion().catch(reportCaptureError));
  const full = globalShortcut.register(FULL_SHORTCUT, () => captureFullScreen().catch(reportCaptureError));
  if (!region) log(`Could not register ${REGION_SHORTCUT}.`);
  if (!full) log(`Could not register ${FULL_SHORTCUT}.`);
}

function screenPermissionError() {
  const error = new Error("Screen Recording permission is required to capture the screen.");
  error.code = "SCREEN_PERMISSION";
  return error;
}

function reportCaptureError(error) {
  if (error?.code === "SCREEN_PERMISSION") {
    screenPermissionHelp();
    return;
  }
  showError("Could not capture the screen.", error.message || String(error));
}

function screenPermissionHelp() {
  if (process.platform !== "darwin") return;
  const response = dialog.showMessageBoxSync({
    type: "warning",
    title: APP_NAME,
    message: "Screen Recording permission is required.",
    detail:
      "Screenshot Notes needs Screen Recording access to see the screen for capture. " +
      `Open System Settings → Privacy & Security → Screen Recording, enable ${app.isPackaged ? "Screenshot Notes" : "Electron"}, ` +
      "then try the capture again (a relaunch may be required). If it is not listed there, " +
      "choose Capture → Request Screen Recording access… to trigger macOS's prompt.",
    buttons: ["Open System Settings", "Cancel"],
    defaultId: 0,
    cancelId: 1,
  });
  if (response === 0) {
    shell.openExternal("x-apple.systempreferences:com.apple.preference.security?Privacy_ScreenCapture");
  }
}

function macScreenAuthorized() {
  return process.platform !== "darwin" || systemPreferences.getMediaAccessStatus("screen") === "granted";
}

async function requestScreenPermission() {
  if (process.platform !== "darwin") return;
  // Calling getSources is what makes macOS register the app and show its
  // Screen Recording consent prompt. Do not short-circuit on a stored "denied"
  // status, or a fresh app may never appear in System Settings.
  try {
    await desktopCapturer.getSources({ types: ["screen"], thumbnailSize: { width: 16, height: 16 } });
  } catch (error) {
    log(`Screen Recording request: ${error.message}`);
  }
  if (macScreenAuthorized()) {
    dialog.showMessageBoxSync({
      type: "info",
      title: APP_NAME,
      message: "Screen Recording is enabled.",
      detail: "Use Capture region or Capture full screen when you are ready.",
      buttons: ["OK"],
    });
    return;
  }
  screenPermissionHelp();
}

function displayUnderCursor() {
  return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
}

function hideOwnWindowsForCapture() {
  const hidden = [];
  for (const window of [agentWindow, ...reviewWindows]) {
    if (window && !window.isDestroyed() && window.isVisible()) {
      window.hide();
      hidden.push(window);
    }
  }
  return hidden;
}

function restoreOwnWindows(windows) {
  for (const window of windows) {
    if (window && !window.isDestroyed()) window.showInactive();
  }
}

async function captureDisplay(display) {
  const scale = display.scaleFactor || 1;
  const thumbnailSize = {
    width: Math.max(1, Math.round(display.bounds.width * scale)),
    height: Math.max(1, Math.round(display.bounds.height * scale)),
  };
  let sources;
  try {
    sources = await desktopCapturer.getSources({ types: ["screen"], thumbnailSize });
  } catch (error) {
    if (process.platform === "darwin" && !macScreenAuthorized()) {
      throw screenPermissionError();
    }
    throw error;
  }
  if (!sources.length) {
    if (process.platform === "darwin" && !macScreenAuthorized()) throw screenPermissionError();
    throw new Error("No screen source was found.");
  }
  const source =
    sources.find((item) => item.display_id === String(display.id)) ||
    (sources.length === 1 ? sources[0] : null) ||
    sources[0];
  if (!source || source.thumbnail.isEmpty()) {
    if (process.platform === "darwin" && !macScreenAuthorized()) throw screenPermissionError();
    if (!source) throw new Error("No screen source was found.");
    throw new Error("The screen capture was empty. Check screen-recording settings and try again.");
  }
  return {
    dataUrl: source.thumbnail.toDataURL(),
    width: source.thumbnail.getSize().width,
    height: source.thumbnail.getSize().height,
    displayId: String(display.id),
  };
}

function closeAllOverlays() {
  for (const item of overlayWindows.values()) {
    if (!item.restored) {
      restoreOwnWindows(item.hiddenWindows || []);
      item.restored = true;
    }
    if (item.window && !item.window.isDestroyed()) item.window.close();
  }
  overlayWindows.clear();
}

async function captureRegion() {
  if (overlayWindows.size) {
    closeAllOverlays();
    return;
  }
  if (captureInProgress) return;
  captureInProgress = true;
  let hidden = [];
  let transferred = false;
  try {
    const display = displayUnderCursor();
    hidden = hideOwnWindowsForCapture();
    if (hidden.length) await wait(120);
    const capture = await captureDisplay(display);
    openOverlay(display, capture, hidden);
    transferred = true;
  } finally {
    if (!transferred) restoreOwnWindows(hidden);
    captureInProgress = false;
  }
}

async function captureFullScreen() {
  if (overlayWindows.size) {
    closeAllOverlays();
    return;
  }
  if (captureInProgress) return;
  captureInProgress = true;
  let hidden = [];
  try {
    const display = displayUnderCursor();
    hidden = hideOwnWindowsForCapture();
    if (hidden.length) await wait(120);
    const capture = await captureDisplay(display);
    openReview(capture.dataUrl, capture.displayId);
  } finally {
    restoreOwnWindows(hidden);
    captureInProgress = false;
  }
}

function openOverlay(display, capture, hiddenWindows) {
  const window = new BrowserWindow(
    createWindowOptions({
      x: display.bounds.x,
      y: display.bounds.y,
      width: display.bounds.width,
      height: display.bounds.height,
      frame: false,
      transparent: true,
      hasShadow: false,
      resizable: false,
      movable: false,
      minimizable: false,
      maximizable: false,
      fullscreenable: false,
      skipTaskbar: true,
      alwaysOnTop: true,
      backgroundColor: "#00000000",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    }),
  );
  const contentsId = window.webContents.id;
  const item = { window, capture, display, hiddenWindows, restored: false };
  overlayWindows.set(contentsId, item);
  window.setAlwaysOnTop(true, "floating");
  if (process.platform === "darwin") {
    window.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  }
  window.webContents.on("console-message", (_event, details) => {
    if (details?.message) log(`overlay console: ${details.message}`);
  });
  window.webContents.on("render-process-gone", (_event, details) => {
    log(`overlay renderer exited: ${details.reason}`);
    closeAllOverlays();
  });
  window.webContents.on("did-fail-load", (_event, code, description) => {
    log(`overlay failed to load: ${code} ${description}`);
    closeAllOverlays();
  });
  window.on("unresponsive", () => {
    log("Overlay window is unresponsive; closing it.");
    setTimeout(() => {
      if (!window.isDestroyed()) window.destroy();
    }, 1500);
  });
  const safetyTimer = setTimeout(() => {
    log("Overlay timed out; cancelling capture.");
    closeAllOverlays();
  }, 5 * 60 * 1000);
  window.loadURL(`${uiOrigin}/ui/overlay.html`);
  window.once("ready-to-show", () => {
    app.focus({ steal: true });
    window.focus();
    window.show();
    log("Overlay opened.");
  });
  window.on("closed", () => {
    clearTimeout(safetyTimer);
    if (!item.restored) {
      restoreOwnWindows(item.hiddenWindows);
      item.restored = true;
    }
    overlayWindows.delete(contentsId);
    log("Overlay closed.");
  });
}

function closeReview(window) {
  if (window && !window.isDestroyed()) window.close();
}

function openReview(dataUrl, filenameHint = "screenshot", options = {}) {
  const window = new BrowserWindow(
    createWindowOptions({
      width: 400,
      height: 650,
      minWidth: 360,
      minHeight: 560,
      title: "Review screenshot · Screenshot Notes",
      webPreferences: {
        preload: preloadPath,
        contextIsolation: true,
        nodeIntegration: false,
      },
    }),
  );
  const contentsId = window.webContents.id;
  reviewWindows.add(window);
  reviewPayloads.set(contentsId, { dataUrl, filenameHint });
  window.loadURL(`${uiOrigin}/ui/review.html`);
  window.once("ready-to-show", () => {
    if (options.show !== false) window.show();
  });
  window.on("closed", () => {
    reviewWindows.delete(window);
    reviewPayloads.delete(contentsId);
  });
  return window;
}

function setupIpc() {
  ipcMain.handle("capture:get", (event) => {
    const item = overlayWindows.get(event.sender.id);
    return item ? { ...item.capture, displayId: item.capture.displayId } : null;
  });
  ipcMain.on("capture:selected", (event, selection) => {
    const item = overlayWindows.get(event.sender.id);
    closeAllOverlays();
    if (!item) return;
    try {
      const x = Math.round(Number(selection?.x));
      const y = Math.round(Number(selection?.y));
      const width = Math.round(Number(selection?.width));
      const height = Math.round(Number(selection?.height));
      if (![x, y, width, height].every(Number.isFinite) || width < 1 || height < 1) {
        throw new Error("The selection did not produce a valid region.");
      }
      const image = nativeImage.createFromDataURL(item.capture.dataUrl);
      const size = image.getSize();
      if (!size.width || !size.height) throw new Error("The screen capture image was empty.");
      const bounds = item.display.bounds;
      const localLeft = Math.max(0, Math.min(bounds.width, x - bounds.x));
      const localTop = Math.max(0, Math.min(bounds.height, y - bounds.y));
      const localRight = Math.max(localLeft, Math.min(bounds.width, x + width - bounds.x));
      const localBottom = Math.max(localTop, Math.min(bounds.height, y + height - bounds.y));
      const scaleX = size.width / bounds.width;
      const scaleY = size.height / bounds.height;
      const sx = Math.max(0, Math.min(size.width - 1, Math.round(localLeft * scaleX)));
      const sy = Math.max(0, Math.min(size.height - 1, Math.round(localTop * scaleY)));
      const sw = Math.max(1, Math.min(size.width - sx, Math.round((localRight - localLeft) * scaleX)));
      const sh = Math.max(1, Math.min(size.height - sy, Math.round((localBottom - localTop) * scaleY)));
      const cropped = image.crop({ x: sx, y: sy, width: sw, height: sh });
      if (cropped.isEmpty()) throw new Error("The screenshot crop produced an empty image.");
      log(`Region selected: ${sw}x${sh} at ${sx},${sy} (screen ${x},${y} ${width}x${height}).`);
      openReview(cropped.toDataURL(), item.capture.displayId || "screenshot");
    } catch (error) {
      log(`Could not crop the selection: ${error.stack || error}`);
      reportCaptureError(error);
    }
  });
  ipcMain.on("capture:cancel", () => closeAllOverlays());
  ipcMain.handle("review:get", (event) => reviewPayloads.get(event.sender.id) || null);
  ipcMain.handle("settings:get", () => settingsInfo());
  ipcMain.handle("settings:save", async (_event, payload) => {
    try {
      const keyInput = typeof payload?.apiKey === "string" ? payload.apiKey.trim() : "";
      const model = typeof payload?.model === "string" ? payload.model.trim() : appSettings.model;
      const baseInput = typeof payload?.baseUrl === "string" ? payload.baseUrl.trim() : appSettings.baseUrl;
      const baseUrl = baseInput.replace(/\/+$/, "");
      if (keyInput.length > 5000) throw new Error("The API key is too long.");
      if (model.length > 120) throw new Error("The model name is too long.");
      if (baseUrl) {
        let parsed;
        try {
          parsed = new URL(baseUrl);
        } catch {
          throw new Error("The API base URL is not a valid URL.");
        }
        if (!/^https?:$/.test(parsed.protocol)) throw new Error("The API base URL must start with http:// or https://.");
      }
      const previous = { ...appSettings };
      appSettings = {
        apiKey: payload?.clearKey ? "" : keyInput || appSettings.apiKey,
        model,
        baseUrl,
      };
      try {
        await writeAppSettings();
      } catch (error) {
        appSettings = previous;
        throw error;
      }
      await restartBackend();
      return { ok: true, ...(await settingsInfo()) };
    } catch (error) {
      return { ok: false, error: error.message, ...(await settingsInfo()) };
    }
  });
  ipcMain.on("settings:open", () => openSettingsWindow());
  ipcMain.on("settings:close", (event) => {
    const window = BrowserWindow.fromWebContents(event.sender);
    if (window) window.close();
  });
}

function quitApp() {
  quitting = true;
  for (const { window } of overlayWindows.values()) window.close();
  for (const window of reviewWindows) window.close();
  if (agentWindow && !agentWindow.isDestroyed()) agentWindow.close();
  stopBackend();
  app.quit();
}

if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on("second-instance", () => openAgentWindow());
  app.whenReady().then(async () => {
    setupIpc();
    await loadAppSettings();
    if (process.platform === "darwin" && app.dock) {
      app.dock.setIcon(path.join(extensionDir, "icons", "icon128.png"));
    }
    try {
      await startUiServer();
      log(`Desktop UI at ${uiOrigin}`);
      backendPort = await findFreePort();
      backendUrl = `http://127.0.0.1:${backendPort}`;
    } catch (error) {
      showError("Could not start the desktop UI server.", error.message);
      app.quit();
      return;
    }
    if (!(await waitForBackendStartupOrQuit())) {
      app.quit();
      return;
    }
    if (process.env.SCREENSHOT_DESKTOP_SMOKE === "1") {
      try {
        setupMenus();
        registerShortcuts();
        const screenStatus =
          process.platform === "darwin" ? systemPreferences.getMediaAccessStatus("screen") : "not-required";
        log(`SMOKE tray/menu/shortcuts created; screenPermission=${screenStatus}`);
        const bridgeWindow = new BrowserWindow({
          show: false,
          webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
        });
        await bridgeWindow.loadURL(`${uiOrigin}/ui/overlay.html`);
        const bridge = await bridgeWindow.webContents.executeJavaScript(
          "({ desktop: typeof window.desktop, capture: typeof window.desktop?.capture, submit: typeof window.desktop?.capture?.submit, cancel: typeof window.desktop?.capture?.cancel })",
        );
        bridgeWindow.close();
        log(`SMOKE preload bridge=${JSON.stringify(bridge)}`);
        const sampleImage = nativeImage.createFromPath(path.join(projectRoot, "agent_samples", "cafe-lumen.png"));
        const cropSize = sampleImage.crop({ x: 10, y: 10, width: 100, height: 80 }).getSize();
        log(`SMOKE nativeCrop=${cropSize.width}x${cropSize.height}`);
        const sampleDataUrl = `data:image/png;base64,${fs
          .readFileSync(path.join(projectRoot, "agent_samples", "cafe-lumen.png"))
          .toString("base64")}`;
        const reviewWindow = openReview(sampleDataUrl, "smoke", { show: false });
        await new Promise((resolve) => reviewWindow.webContents.once("did-finish-load", resolve));
        await wait(500);
        const reviewState = await reviewWindow.webContents.executeJavaScript(
          "({ base: window.SCREENSHOT_API_BASE, hasImage: document.querySelector('#preview')?.src?.startsWith('data:image/png'), filename: document.querySelector('#filename')?.value, hasDeskBridge: typeof window.desktop?.review?.get })",
        );
        log(`SMOKE reviewWindow=${JSON.stringify(reviewState)}`);
        reviewWindow.close();
        const settingsWindowTest = new BrowserWindow({
          show: false,
          webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false },
        });
        await settingsWindowTest.loadURL(`${uiOrigin}/ui/settings.html`);
        await wait(300);
        const settingsState = await settingsWindowTest.webContents.executeJavaScript(
          "({ bridge: typeof window.desktop?.settings?.get, save: typeof window.desktop?.settings?.save, status: document.querySelector('#status-text')?.textContent, hasKeyField: !!document.querySelector('#api-key') })",
        );
        log(`SMOKE settingsWindow=${JSON.stringify(settingsState)}`);
        const settingsSave = await settingsWindowTest.webContents.executeJavaScript(
          "window.desktop.settings.save({ apiKey: '', model: '', baseUrl: '' })",
        );
        log(`SMOKE settingsSave=${JSON.stringify({ ok: settingsSave.ok, error: settingsSave.error })}`);
        settingsWindowTest.close();
        const agentWindowTest = new BrowserWindow({
          show: false,
          webPreferences: { preload: agentPreloadPath, contextIsolation: true, nodeIntegration: false },
        });
        await agentWindowTest.loadURL(`${uiOrigin}/extension/agent.html`);
        await wait(500);
        const agentState = await agentWindowTest.webContents.executeJavaScript(
          "({ settingsVisible: document.querySelector('#open-settings')?.hidden === false, activeTab: document.querySelector('.tab.active')?.textContent.trim(), runsPanelVisible: document.querySelector('#panel-runs')?.hidden === false })",
        );
        log(`SMOKE agentWindow=${JSON.stringify(agentState)}`);
        agentWindowTest.close();
        if (process.env.SCREENSHOT_DESKTOP_SMOKE_SCREENSHOT) {
          const screenshotWindow = new BrowserWindow({
            show: false,
            width: 1280,
            height: 1000,
            webPreferences: { contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
          });
          const hash = process.env.SCREENSHOT_DESKTOP_SMOKE_HASH
            ? `#${process.env.SCREENSHOT_DESKTOP_SMOKE_HASH}`
            : "";
          await screenshotWindow.loadURL(`${uiOrigin}/extension/agent.html${hash}`);
          await wait(1200);
          const screenshot = await screenshotWindow.webContents.capturePage();
          fs.writeFileSync(process.env.SCREENSHOT_DESKTOP_SMOKE_SCREENSHOT, screenshot.toPNG());
          screenshotWindow.close();
          log(`SMOKE screenshot saved to ${process.env.SCREENSHOT_DESKTOP_SMOKE_SCREENSHOT}`);
        }
        if (process.env.SCREENSHOT_DESKTOP_SMOKE_SETTINGS_SCREENSHOT) {
          const settingsScreenshotWindow = new BrowserWindow({
            show: false,
            width: 620,
            height: 760,
            webPreferences: { preload: preloadPath, contextIsolation: true, nodeIntegration: false, backgroundThrottling: false },
          });
          await settingsScreenshotWindow.loadURL(`${uiOrigin}/ui/settings.html`);
          await wait(500);
          const settingsScreenshot = await settingsScreenshotWindow.webContents.capturePage();
          fs.writeFileSync(process.env.SCREENSHOT_DESKTOP_SMOKE_SETTINGS_SCREENSHOT, settingsScreenshot.toPNG());
          settingsScreenshotWindow.close();
          log(`SMOKE settings screenshot saved to ${process.env.SCREENSHOT_DESKTOP_SMOKE_SETTINGS_SCREENSHOT}`);
        }
        const review = await httpRequest(`${uiOrigin}/ui/review.html`);
        const agent = await httpRequest(`${uiOrigin}/extension/agent.html`);
        const health = await httpRequest(`${backendUrl}/api/health`);
        const originCheck = await httpRequest(`${backendUrl}/api/agent/runs?limit=1`, {
          headers: { Origin: uiOrigin },
        });
        const injected = agent.body.includes(backendUrl) && agent.body.includes("SCREENSHOT_API_BASE");
        log(
          `SMOKE review=${review.status} agent=${agent.status} agentInjected=${injected} backend=${health.status} ` +
            `desktopOrigin=${originCheck.status} backendPort=${backendPort} uiOrigin=${uiOrigin} ` +
            `notes=${health.json?.notes_path || "unknown"}`,
        );
        if (
          review.status !== 200 ||
          agent.status !== 200 ||
          health.status !== 200 ||
          originCheck.status !== 200 ||
          bridge.desktop !== "object" ||
          bridge.capture !== "object" ||
          bridge.submit !== "function" ||
          bridge.cancel !== "function" ||
          cropSize.width !== 100 ||
          cropSize.height !== 80 ||
          reviewState.base !== backendUrl ||
          reviewState.hasImage !== true ||
          reviewState.hasDeskBridge !== "function" ||
          settingsState.bridge !== "function" ||
          settingsState.save !== "function" ||
          settingsState.hasKeyField !== true ||
          settingsSave.ok !== true ||
          agentState.settingsVisible !== true ||
          agentState.runsPanelVisible !== true ||
          !injected
        ) {
          process.exitCode = 1;
        }
      } catch (error) {
        log(`SMOKE failed: ${error.stack || error}`);
        process.exitCode = 1;
      } finally {
        quitting = true;
        stopBackend();
        app.quit();
      }
      return;
    }
    setupMenus();
    registerShortcuts();
    if (!app.isPackaged && !firstRunWindowOpened) {
      firstRunWindowOpened = true;
      openAgentWindow();
    }
  });
}

app.on("activate", () => {
  if (agentWindow && !agentWindow.isDestroyed()) {
    agentWindow.show();
  } else if (uiOrigin) {
    openAgentWindow();
  }
});

app.on("window-all-closed", () => {
  // Keep the tray/menu-bar capture shortcuts alive.
});

app.on("before-quit", () => {
  quitting = true;
  stopBackend();
});

app.on("will-quit", () => {
  globalShortcut.unregisterAll();
  stopBackend();
  if (uiServer) {
    try {
      uiServer.close();
    } catch {
      // Already closed.
    }
  }
});

process.on("exit", () => {
  stopBackend();
});
