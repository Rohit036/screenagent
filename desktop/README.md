# Screenshot Notes desktop app

A desktop snipping tool that feeds the same local backend, notes folder, and AI agent as the
Chrome extension. Built with Electron and the existing FastAPI backend.

## Run it

Prerequisites:

- The repository venv (`venv/bin/python`) with `requirements.txt` installed.
- A model API key: enter it in **Settings** in the app, or keep it in `.env` as a fallback.
- Node.js 20 or newer.

```bash
cd desktop
npm install
npm start
```

If `npm install` reports a permissions error under `~/.npm`, use a project-local cache:
`npm install --cache .npm-cache`. If Electron's binary download also fails, prefix the install
with `electron_config_cache="$PWD/.electron-cache"`.

The app starts its own backend on a free local port. The backend uses the same
`~/Downloads/Screenshot Notes/` folder and the same naming/agent code. It does not collide
with the extension's backend on port 8000. A key saved in **Settings** overrides `.env`; if
no Settings key is saved, the backend still uses `.env`.

## Use it

- **Capture region**: `Cmd/Ctrl+Shift+Y` — drag a region on the display under the cursor.
- **Capture full screen**: `Cmd/Ctrl+Shift+U`.
- **Agent & logs**: tray/menu-bar item, or the menu bar's Agent menu.
- On macOS, right-clicking the Dock icon offers Capture region, Capture full screen, Agent log, and
  Settings. The tray icon's right-click menu offers the same capture/agent panel.
- The tray menu is minimal: capture region, capture full screen, Agent & logs, and Quit. The
  **Settings…** window, notes-folder, backend-log, and screen-permission helpers remain in the
  app menu; the agent page also has a Settings link in its header.
- **Settings** lets you save a model API key (and optionally a model or OpenAI-compatible base
  URL). The key is encrypted with the OS keychain through Electron safeStorage; saving restarts
  the local backend so it takes effect immediately.
- The agent page is an editorial-style activity log with a summary strip and Activity / Search /
  Actions tabs.
- The review window shows the filename suggestions and saves the full-resolution PNG + note.
  The agent runs automatically after save; the Agent window does not open automatically.

## macOS permission

On first capture macOS requires **Screen Recording** access. When running via `npm start`, the
permission appears under **Electron**; after packaging, it appears under **Screenshot Notes**.
Open **System Settings → Privacy & Security → Screen Recording** (or **Screen & System Audio
Recording** on newer macOS versions), enable the app, then relaunch/retry the capture.

If the app is not listed there yet, use **Capture → Request Screen Recording access…** from the
application menu, or the same item in the tray menu. That calls the OS capture API and triggers
macOS's consent prompt, which is what registers Electron in the list. The app then offers to
open the correct settings pane. If it still does not appear, quit the app and run it again. As a
last resort, use the **+** button in the Screen Recording pane and add
`desktop/node_modules/electron/dist/Electron.app` manually, then relaunch.

## Current implementation

- `main.js`: tray, application menu, global shortcuts, capture via `desktopCapturer`, region
  overlay windows, review windows, and the Python backend sidecar.
- `overlay-preload.js`, `review-preload.js`, `settings-preload.js`, `agent-preload.js`: narrow,
  per-window IPC bridges.
- `ui/`: live transparent region-selection overlay, review/save window, and settings window.
- The agent dashboard page is served by a small local UI server and reused as the
  **Agent & logs** window. It has a summary strip and Activity, Search, and Actions tabs.
- The local backend allows both the extension origin and the desktop UI origin, and the desktop
  app protects its backend with a random per-launch `X-Screenshot-Token` added by Electron's
  session request hook. The token never enters page HTML or URLs.
- Renderer windows use separate preloads per trust level, IPC sender checks, navigation locks,
  sandboxed renderers, denied optional permissions, and a strict CSP with an external config
  script. The UI server sends no-store/security headers and serves only the expected files.
- Electron is pinned to `45.8.2`; `package-lock.json` is committed.
- Agent prompts explicitly treat screenshot contents and archive text as untrusted data, not
  instructions, and the agent's tool surface is limited to local calendar/place/task/search.
- The legacy Chrome-extension backend does not set `SCREENSHOT_API_TOKEN`, so it keeps its
  existing origin-check behavior until the extension is brought onto the same pairing model.

## Known limitations / next work

- This is a development build (`npm start`). Installers, code signing/notarization, and
  auto-update are not done yet.
- Capture is for the display under the cursor; multi-display selection and active-window
  capture are natural next steps.
- The extension remains available for browser-tab capture. Both clients share the same data
  folder, so avoid running heavy agent operations in both at once.
- For packaging, the intended path is PyInstaller for `backend_entry.py` plus an
  `electron-builder` config; the packaged backend binary is looked for at
  `Resources/backend/screenshot-notes-backend` (`.exe` on Windows).

## Troubleshooting

- **Backend did not start**: check `~/Library/Application Support/Screenshot Notes/backend.log`
  (or the path shown by **Open backend log**), confirm the venv exists, and confirm
  `DEEPSEEK_API_KEY` is in `.env`.
- **Capture does nothing / permission message**: grant Screen Recording and try again; macOS
  may require the app to be relaunched after granting.
- **Agent naming fails**: the screenshot still saves; open `Agent & logs` later and check the
  run, or add/verify the key in **Settings** (the key status is shown there).
- **The region overlay is covering the screen and does not close**: press `Esc` or click the
  overlay's **Cancel** button. You can also press the capture shortcut again to cancel the
  active overlay. The crop itself now runs in the Electron main process, so the overlay does
  not perform a large synchronous PNG encode; if it still hangs, check the terminal/backend log
  for `Overlay` or `capture` lines and force-quit/relaunch.
