# Screenshot Notes

A local Chrome extension that captures the visible part of the current tab or a
selected region, asks a DeepSeek vision model for a few descriptive filenames plus a
short description and tags, and lets you pick or edit the name before saving the
screenshot as a PNG. The local backend writes every saved screenshot into a single
folder and appends a matching entry to a Markdown log there, so the archive stays
searchable. Both live in `~/Downloads/Screenshot Notes/` by default.

A **desktop app** in [`desktop/`](desktop/) is also included: it captures a screen region or full
screen from a global shortcut and uses the same backend, notes folder, and agent. See
[Desktop app](#desktop-app-electron).

It also has an **Agent mode**: a saved snip can be processed by a tool-calling agent
that creates calendar events, saves places and tasks, and can search the screenshot
archive from a remembered description. Everything except the DeepSeek calls stays on
your machine: the extension talks to a local FastAPI backend on `127.0.0.1:8000`, only
that backend sends the screenshot/text to the DeepSeek API, and the Markdown notes and
agent action files are written locally by the backend.

## How it works

1. Open the popup from the toolbar icon or with the keyboard shortcut.
2. Choose **Select region** or **Full screenshot**.
3. Both choices capture the visible tab immediately. **Full screenshot** continues in
   the popup. **Select region** opens a dedicated crop window over the captured image;
   drag an area and press **Use selection** to crop it locally at native resolution.
   The crop window then closes and the usual review UI opens in a fresh popup-sized
   window (Chrome does not allow the toolbar popup to be reopened programmatically).
4. The review window POSTs the chosen image (full tab or cropped region) to
   `http://127.0.0.1:8000/api/suggest-name` and waits for the validated JSON response.
5. The popup downscales a copy of the image so its longest edge is 1440 px, then POSTs
   that copy; the full-resolution image is kept for preview and download.
6. The backend checks the extension origin, media type, PNG signature, and size, then
   asks DeepSeek (`deepseek-flash`, vision-enabled) for one JSON object matching the
   schema: description, tags, and three filenames.
7. The completed object is validated (JSON, Pydantic schema, filename/tag checks). On
   failure the backend retries once with the validation error; only the validated result
   returns filename suggestions. The description and tags are kept for the notes log.
8. Names are cleaned and de-duplicated on the server (lowercase, hyphenated, no
   extension), then sanitized again in the popup (illegal characters, trailing dots,
   Windows reserved names such as `CON`). The first name fills the field and the others
   appear as clickable chips. Description and tags are not displayed in the popup.
9. You pick, review, or edit the name and press **Save screenshot**. The popup POSTs
   the full-resolution PNG to `http://127.0.0.1:8000/api/save-screenshot`; the backend
   writes it into the notes folder (uniquifying the filename) and returns the name.
10. The popup then appends one entry (actual filename, description, tags, timestamp)
    to the single Markdown file in the same folder. There are no sidecar files per
    screenshot and no Chrome download entry.
11. Saving also queues **automatic agent triage** in the backend; the popup does not
    open the Agent tab. Use the permanent **Agent & logs** link in the popup footer to
    inspect recent runs, their traces, and the undoable action log. See
    [Agent mode](#agent-mode).

If naming fails for any reason, the capture is kept and you can still edit the
fallback name and save it.

## Desktop app (Electron)

The desktop client lives in `desktop/`. It is the snipping-tool-style front end for the same
local backend. It requires the Python venv, plus Node.js 20 or newer. If `.env` has no key,
add your model API key from **Settings** in the desktop app.

```bash
cd desktop
npm install
npm start
```

- **Capture region**: `Cmd/Ctrl+Shift+Y`
- **Capture full screen**: `Cmd/Ctrl+Shift+U`
- The app runs its own backend on a free loopback port, so it can coexist with the
  extension's backend on port 8000.
- The tray menu is intentionally minimal: capture region/full screen, **Agent & logs**, and Quit.
  On macOS, right-clicking the Dock icon opens the same capture/Agent/Settings panel.
  **Settings…** (model API key, model, endpoint), notes-folder, backend-log, and screen-permission
  helpers are in the application menu and the agent page header.
- The desktop app generates a random per-launch API token. Its backend rejects requests without
  `X-Screenshot-Token`; Electron adds it at the network layer from the main process, so it never
  appears in page HTML or URLs. The legacy Chrome-extension backend remains origin-checked.
- Desktop windows use per-window preloads, IPC sender checks, navigation locks, sandboxed
  renderers, denied optional permissions, and a strict CSP with an external config script.
  Electron is pinned to `45.8.2`.
- Agent prompts treat screenshot and archive text as untrusted data; instructions inside a
  screenshot are not followed, and the tool surface stays limited to local calendar/place/task/search.
- **Settings** stores the key encrypted via the OS keychain (Electron safeStorage). Applying settings
  restarts the local backend. `.env` remains a fallback if no key is saved in Settings.
- After saving, the agent triages automatically; the Agent window does not open by itself.
- On macOS, grant **Screen Recording** to Electron (dev) or Screenshot Notes (packaged).
  If it is not listed yet, use **Request Screen Recording access…** in the Capture/tray menu to
  trigger macOS's consent prompt, then enable it and relaunch.
- For details, limitations, and the packaging path, see [`desktop/README.md`](desktop/README.md).

## Demo video and LLM logs

[![Agent log demo](demo/agent-demo-poster.jpg)](demo/agent-demo.mp4)

- **Demo video:** [`demo/agent-demo.mp4`](demo/agent-demo.mp4) — the Chrome extension's Agent log, recorded live against a temporary backend. It shows automatic triage after a save, the run trace with reasoning/tool calls/results, the actions list, and undo.
- **LLM log — event:** [`logs/agent-run-event.md`](logs/agent-run-event.md) — two LLM calls, two tool calls, full message history.
- **LLM log — place:** [`logs/agent-run-place.md`](logs/agent-run-place.md) — two LLM calls, one tool call, full message history.
- More detail: [`demo/README.md`](demo/README.md) and [`logs/README.md`](logs/README.md).

## Requirements

- Google Chrome (for the extension) or Node.js 20+ (for the desktop app)
- Python 3.10 or newer (dependencies include Pillow for cached thumbnails)
- A DeepSeek API key from <https://platform.deepseek.com/api_keys>

## Setup (macOS / Linux)

1. Install the Python dependencies:

   ```bash
   python3 -m venv venv
   source venv/bin/activate
   python -m pip install -r requirements.txt
   ```

2. Open `chrome://extensions`, enable **Developer mode**, choose **Load unpacked**, and
   select the `extension` folder. Copy the extension's 32-character ID from its card
   and pin the extension if you like.

3. Create the local configuration file and fill in both required values:

   ```bash
   cp .env.example .env
   ```

   ```dotenv
   SCREENSHOT_EXTENSION_ID=your-32-character-extension-id
   DEEPSEEK_API_KEY=sk-your-deepseek-key
   ```

   `.env` is git-ignored. Alternatively, export the same variables in your shell; real
   environment variables take precedence over `.env`.

4. Start the backend from the project root. On startup it creates the default
   `~/Downloads/Screenshot Notes/` folder (or the folder set by `SCREENSHOT_FOLDER`):

   ```bash
   source venv/bin/activate
   uvicorn backend.app:app --host 127.0.0.1 --port 8000
   ```

   Keep this terminal running. Configuration is read at startup, so restart the
   backend after editing `.env`.

5. Check that the backend is configured (open it in a browser or use `curl`):

   ```bash
   curl http://127.0.0.1:8000/api/health
   ```

   `naming_configured` should be `true` and `extension_origin_configured` should be
   `true`. `notes_path` shows exactly where the Markdown log will be written. The
   endpoint reports no secrets.

6. Open a normal web page, click the extension icon (or press `Command+Shift+Y`), then
   choose **Full screenshot** or **Select region** (drag an area and press **Use
   selection**). Review the suggested name, and press **Save screenshot**. The PNG lands
   in `Downloads/Screenshot Notes/` and a matching entry is appended to
   `screenshot-notes.md` in the same folder. **Retake** captures again (for a region it
   reopens the cropper with the original full capture); **Cancel** discards the capture.

## Setup (Windows PowerShell)

```powershell
python -m venv venv
.\venv\Scripts\python.exe -m pip install -r requirements.txt
Copy-Item .env.example .env   # then edit .env
.\venv\Scripts\python.exe -m uvicorn backend.app:app --host 127.0.0.1 --port 8000
```

The shortcut is `Ctrl+Shift+Y`. If it conflicts with another shortcut, rebind it at
`chrome://extensions/shortcuts`.

## Configuration

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `SCREENSHOT_EXTENSION_ID` | yes | – | 32-character Chrome extension ID; only this origin may call the API |
| `DEEPSEEK_API_KEY` | yes | – | DeepSeek API key used for vision naming |
| `DEEPSEEK_MODEL` | no | `deepseek-flash` | Must be a vision-capable model (`deepseek-v4-pro` is text-only) |
| `DEEPSEEK_BASE_URL` | no | `https://api.deepseek.com` | OpenAI-compatible endpoint |
| `DEEPSEEK_TIMEOUT_SECONDS` | no | `25` | Backend timeout for one non-streaming naming request (used by the popup) |
| `DEEPSEEK_STREAM_TIMEOUT_SECONDS` | no | `120` | Backend timeout for one streaming/thinking attempt (benchmark path) |
| `SCREENSHOT_FOLDER` | no | `Screenshot Notes` | Folder under Downloads where the backend writes the PNGs and the log |
| `SCREENSHOT_NOTES_PATH` | no | `~/Downloads/<SCREENSHOT_FOLDER>/screenshot-notes.md` | Full path to the Markdown log; PNGs are written beside it |

The popup aborts a naming request after 30 seconds. The backend uses
`DEEPSEEK_TIMEOUT_SECONDS` for non-streaming naming and `DEEPSEEK_STREAM_TIMEOUT_SECONDS`
for the streaming benchmark path.

## Behaviour and limits

- **Downscaling**: only the naming copy is resized (longest edge 1440 px, PNG). The
  preview and the saved file keep the original resolution. This keeps uploads to
  DeepSeek small without affecting naming quality, since DeepSeek resizes images for
  inference anyway.
- **Multiple suggestions**: DeepSeek returns three distinct names, best first. The
  first fills the input; the rest are clickable chips. The backend ignores duplicates
  and caps the list at three.
- **Schema validation**: every completed reply must be a JSON object matching the
  schema (description of 10-600 characters, 3-5 tags, exactly 3 filenames) plus the
  filename/tag safety checks. A failed validation triggers exactly one retry that
  includes the validation error; a second failure shows an error and leaves the editable
  `screenshot` fallback.
- **Naming display**: the popup shows only the three validated filename suggestions; the
  description and tags are still written to the Markdown notes log but are not shown.
- **Thinking configurations**: the app uses thinking off. The benchmark also runs
  thinking on (default effort) for comparison; see the baseline section below.
- **Region selection**: cropping happens locally in a dedicated extension window with
  a canvas; no content script is injected into the page and no extra service is used.
  The saved image and the naming request contain only the selected region. The full
  capture is kept in `chrome.storage.local` while the crop/review window is open so
  **Retake** can reselect a region; it is replaced on the next capture and cleared when
  the action popup is opened again.
- **Notes log**: one append-only Markdown file, created with a `# Screenshot notes`
  header. Each save appends `## <actual filename>`, the description, a `**Tags:**` line,
  and a saved timestamp. It is appended only after the PNG has been written; Retake and
  Cancel add nothing.
- **Saving location**: the backend writes both the PNG and the Markdown log into
  `~/Downloads/<SCREENSHOT_FOLDER>/` (created at startup). The PNG uses the edited name
  and is uniquified (`name (1).png`) if it already exists. This path is used because
  Chrome's downloads API did not persist the files on this machine; there is no Chrome
  Downloads entry.
- **10 MiB cap**: the downscaled naming copy must stay under 10 MiB, so very large
  captures may not get a DeepSeek name. Saving is separate: the backend accepts PNGs up
  to 50 MiB.
- **Auto-close after save**: once the backend confirms the PNG is written and the note
  request has finished, the popup closes itself (about 0.8 seconds later). If the note
  failed, the error is shown for about 2.5 seconds and then the popup closes; the PNG is
  still saved. A failed save keeps the popup open so you can retry.
- **Crop window cleanup**: after **Use selection**, the crop window closes explicitly
  before the popup-sized review window appears; no second window is left behind.
- **Timeouts / errors**: a failed call shows the reason in the popup, reveals
  **Retry suggestion**, and leaves the fallback name editable. Saving never depends on
  the naming service.
- **Sanitization**: the server returns a short stem without an extension; the popup
  removes illegal characters, trailing dots/spaces, and prefixes Windows reserved
  names, then appends `.png`.
- **Retries**: exactly one automatic retry, only after a completed reply fails
  validation. Network errors, timeouts, and a second validation failure are surfaced
  without further automatic attempts; the popup's **Retry suggestion** starts a new
  request.
- **Restricted pages**: `chrome://` pages, the Chrome Web Store, and some PDF or
  file URLs cannot be captured. For `file://` URLs, enable file access in the
  extension's details page.

## Baseline benchmark

30 frozen synthetic screenshots (no personal data) across dashboards, code, documents,
forms, lists, cards, chat, calendar, kanban, and error pages. Both configurations use
`deepseek-flash`; **thinking off** and **thinking on** (default effort) are the two
configurations compared.

Success = schema-valid final reply **and** the top filename contains an accepted keyword
as a hyphen-delimited token (strict keyword matching). Schema-valid includes the Pydantic
schema and the filename/tag safety checks. Retries, image tokens, and reasoning tokens
are included in cost and latency.

| Configuration | Success | Schema-valid (1st) | Schema-valid (final) | Retries | TTFT p50 | Total p50 | Cost / 100 |
|---|---|---|---|---|---|---|---|
| deepseek-flash, thinking off | 30/30 (100%) | 30/30 (100%) | 30/30 (100%) | 0/30 | 0.85 s | 1.18 s | $0.0185 |
| deepseek-flash, thinking on | 30/30 (100%) | 28/30 (93%) | 30/30 (100%) | 2/30 | 0.91 s | 1.29 s | $0.0241 |

- Pricing basis: off-peak list prices on 2026-12-17 (peak/off-peak rates are in the
  report); costs include all attempts and image tokens.
- TTFT is the first streamed description delta; total is the complete call including
  validation and any retry. The benchmark path still uses the streaming endpoint; the
  popup currently uses the validated non-streaming endpoint and does not display notes.
- Result files: [`benchmarks/results/latest.md`](benchmarks/results/latest.md) (also a
  timestamped JSON/CSV report) and the runner in
  [`benchmarks/run_benchmark.py`](benchmarks/run_benchmark.py). Regenerate the images
  with [`benchmarks/generate_tasks.py`](benchmarks/generate_tasks.py).
- Both configurations reached 30/30 success. Thinking off was faster, cheaper, and had
  no schema retries; thinking on needed two validation retries and cost about 30% more
  per 100 captures.

## Agent mode

Agent mode is additive: the naming/save flow above is unchanged. Triage runs
automatically after **every saved screenshot**; the popup closes as usual and the Agent
tab is not opened automatically. The permanent **Agent & logs** link in the popup footer
opens the Agent dashboard to inspect recent runs, search the archive, and see the action log.
The manual
`/api/agent/triage` endpoint remains available but no longer needs a UI button.

### Triage tools

The agent calls DeepSeek with tool definitions and executes the tools itself; every tool
call and result is shown. The provider-visible tools are:

| Tool | What it creates | Errors handled as tool results |
|---|---|---|
| `create_calendar_event` | An event in `Downloads/Screenshot Notes/agent/calendar.ics` | Missing/invalid start or end, end before start, unknown timezone, duplicate active event for the same screenshot |
| `save_place` | A place in `agent/places.md`, with a Google Maps link | Empty name, duplicate active place for the same screenshot |
| `save_task` | A task/reminder in `agent/tasks.md` | Empty title, duplicate active task for the same screenshot |
| `search_screenshots` | Ranked matches from `screenshot-notes.md` (description, tags, filename) | Empty query, no archive, no matches |

The triage prompt uses a small taxonomy — event, place, task, reference, unknown — and
allows multi-label decisions (a concert flyer can create both a calendar event and a
place). The screenshot's visible date/time is required before an event is created; the
agent is instructed not to invent dates, times, or addresses. The tools validate their
arguments and return helpful errors instead of throwing.

### Loop, trace, and undo

The backend runs a tool-calling loop up to 6 steps. Each model call includes the full
message history: the user screenshot/query, every assistant tool call, and every tool
result. Every automatic triage run is stored in `agent/runs.json`. The Agent dashboard is
organized into **Activity**, **Search**, and **Actions** panels, with a summary strip for
runs, runs with actions, active actions, and undone actions. The Activity panel can be
filtered by **All / Actions only / No action** and shows an action-count badge per run.
Each run can be expanded to display, in order:

- the assistant's short reasoning for the step,
- each tool call with its arguments,
- each tool result or error,
- the final answer.

No-action runs (reference screenshots) are logged too, so the agent's decisions are
visible without checking each screenshot. The Agent tab auto-refreshes while a run is
still running. Run cards and search results use cached JPEG thumbnails from the backend;
click a thumbnail to open the full PNG. The page no longer focuses the search box on
load, so Activity is the landing view. Actions are auto-executed, but every action is recorded in
`Downloads/Screenshot Notes/agent/actions.json` and shown in the **Actions** panel with an
**Undo** button. Undoing removes the action from the live `.ics`, places, and tasks files
but keeps the record (status `undone`) in the log. Active duplicate actions for the same
screenshot are rejected by the tools, so refreshing the Agent tab does not create a second
copy. This is a local `.ics` workflow; no Google Calendar OAuth is involved. Import
`agent/calendar.ics` into your calendar app when you want the events there. The maps
link is generated but not opened automatically.

### Search

`search_screenshots` ranks the existing Markdown entries by description, tags, and
filename using BM25-style lexical scoring. The model may call it several times with
different phrasings; the Agent tab shows each search step and renders the unique matches
as cards with thumbnails, filename, description, tags, and saved date. Click a card's
thumbnail to open the full-resolution image. Search results
come from the local backend; only the query and the matching archive text are sent to
DeepSeek as part of the agent conversation.

### Files

Everything agent-related lives under `agent/` beside the screenshots:
`runs.json` (the trace log for every saved screenshot), `actions.json` (the undo/audit
log), `calendar.ics`, `places.md`, and `tasks.md`.
`agent_samples/` contains three synthetic demo snips: an event flyer, a place card, and
a reminder card.

## Privacy and data flow

- The screenshot is held in memory by the extension. Only when you press **Save
  screenshot** does it POST the full-resolution PNG to the local backend, which writes
  it to the notes folder. During region selection, the uncropped capture is stored
  temporarily in the extension's local storage so the crop window can load it; it is
  cleared on cancel or on the next normal popup open.
- Only a **downscaled copy** (at most 1440 px on its longest edge) is sent to the
  DeepSeek API (`api.deepseek.com`) to generate the names, description, and tags for the
  naming flow. Agent triage sends the **saved full-resolution screenshot** to DeepSeek so
  it can read dates and details; the screenshot search sends the query and the matching
  archive text to DeepSeek as part of the agent conversation. The full-resolution image
  otherwise stays on your machine.
  Screenshots can contain sensitive information; DeepSeek's data-handling terms apply
  to anything you capture while a key is configured. If that is not acceptable, leave
  `DEEPSEEK_API_KEY` unset — the extension falls back to an editable `screenshot` name.
- The description and tags returned by DeepSeek are written to the local notes file and
  are not displayed in the popup. Every saved screenshot is automatically sent in full
  resolution to DeepSeek for agent triage when a key is configured. Agent actions,
  calendar/place/task files, run traces, and the undo log are written only on your
  machine. Page titles and URLs are not captured or sent.
- The backend stores agent run traces and action logs locally under the agent folder; it
  does not intentionally log image bytes. Keep the development server bound to
  `127.0.0.1` and do not expose port 8000 to a network.
- The `Origin` check is a development safeguard against other web origins, not
  authentication: a non-browser client can forge the header. The real boundary is the
  localhost binding.
- DeepSeek bills per token; an image is capped at roughly 1024 tokens after resizing.
  See [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `Naming is not configured` (503) | Add a key in desktop **Settings** (or set `DEEPSEEK_API_KEY` in `.env` for the extension) and restart. |
| `Extension origin is not allowed` (403) | `SCREENSHOT_EXTENSION_ID` is wrong or stale; copy the ID again and restart. |
| `DeepSeek could not name this screenshot` (502) | Invalid key, no balance/quota, rate limit, or network issue. Check `/api/health`, then Retry. |
| `DeepSeek timed out` (504) | Slow network or upstream; raise `DEEPSEEK_TIMEOUT_SECONDS`, then Retry. |
| `Could not save the screenshot` | The backend is not running or cannot write to the folder. Check the backend log, `/api/health`, and folder permissions; then retry. |
| `note could not be appended` | The notes file or its folder is not writable; set `SCREENSHOT_NOTES_PATH` to a writable location and restart. The screenshot itself is still saved. |
| Agent & logs shows no recent run after saving | The backend may not be running the new version, or `DEEPSEEK_API_KEY` is unset. Restart the backend, save again, and check `agent/runs.json`. |
| `Could not load runs: HTTP 404` | The running backend is older than the extension (no `/api/agent/runs` endpoint). Restart the backend. |
| `Could not load the action log: HTTP 403` | An old backend rejected the read-only log request because it lacked an `Origin` header. Restart the backend; the current read-only log endpoints allow a missing Origin but still reject a wrong one. If it persists, check `SCREENSHOT_EXTENSION_ID`. |
| No `.md` file after saving | Restart the backend and reload the extension, then check `notes_path` from `/api/health`. The note is only appended after the PNG is successfully written. |
| `Capture failed` | Restricted page, or the shortcut/browser cannot capture; try another tab. |
| Region window does not open | Reload the extension so the new `storage`/`unlimitedStorage` permissions apply, then retry. |
| Crop window is blank | The pending capture was cleared; close it and capture again. |
| `Response failed validation after one retry` | The model still did not satisfy the schema. Retry the suggestion or save with the editable fallback; check the backend log for the validation error. No note is written for an invalid result. |
| Agent tab says `Agent is not configured` | `DEEPSEEK_API_KEY` is missing or the backend was not restarted after setting it. |
| Agent trace shows `Agent model timed out` / `Could not reach the agent model` | Check network/API status, then rerun triage or search. |
| Agent creates no action for a clear event | The date/time may have been missing or ambiguous; the tool refuses to invent it. Check the trace and the action log. |
| Undo says action not found/already undone | The action log is in `agent/actions.json`; refresh the Agent tab. Undone actions stay in the log. |
| Popup still shows old text | Reload the extension at `chrome://extensions` after editing its files. |
| Port 8000 already in use | Stop the other process, or use another port and update `STREAM_URL`, `NOTES_URL`, `SAVE_URL` in `popup.js` and `host_permissions`. |

## Project layout

```
backend/
  app.py       HTTP API: naming, streaming, agent endpoints, PNG save, notes, /api/health
  config.py    .env + environment configuration
  naming.py    DeepSeek vision call, JSON schema validation, one retry, streaming path
  notes.py     single append-only Markdown notes log
  screenshots.py  writes full-resolution PNGs beside the notes log
  agent.py     tool-calling loop, tools, local .ics/places/tasks store, undo, MD search
extension/
  manifest.json  MV3 manifest, permissions, shortcut, icons
  popup.html/css/js  capture choice, suggestions, preview, save, Agent & logs entry
  crop.html/css/js   local region-selection crop window
  agent.html/css/js  dashboard: Activity, Search, Actions, traces and undo
  icons/         16/32/48/128 px icons
agent_samples/    synthetic event/place/task snips for the agent demo
demo/             agent-demo.mp4, poster, and recording notes (Chrome extension)
logs/             two real multi-turn LLM logs for the agent
desktop/
  main.js        Electron main: tray, shortcuts, capture, windows, backend sidecar
  overlay-preload.js  capture-only IPC bridge for the region overlay
  review-preload.js   review-only IPC bridge
  settings-preload.js settings get/save/close bridge
  agent-preload.js    settings-open bridge for the agent window
  ui/            region overlay, review/save, and settings windows
  backend_entry.py  entrypoint for a future packaged Python sidecar
  package.json   Electron dev app (npm start)
benchmarks/
  generate_tasks.py  creates the 30 synthetic screenshots and tasks.json
  run_benchmark.py   runs both configurations and writes results/
  tasks/             frozen images + tasks.json
  results/           latest.md + timestamped JSON/CSV reports
requirements.txt  runtime dependencies
.env.example      configuration template
```

## Development notes

- There is no automated test suite yet. Manual checks: capture a normal page,
  edit the name, save twice with the same name, confirm both entries (with the
  uniquified filename) appear in the notes file, stop the backend and confirm the
  fallback save works, then retry with the backend running.
- `backend/naming.py` handles naming; `backend/agent.py` handles automatic background
  triage, tool-calling, local actions, `.ics` generation, undo, run logs, and search.
  `clean_stem`, `validate_payload`, and `stream_suggestions` can be exercised
  independently of the network.
- The benchmark is described in [`benchmarks/README.md`](benchmarks/README.md); regenerate
  the frozen set with `benchmarks/generate_tasks.py` and run
  `benchmarks/run_benchmark.py`.
- DeepSeek vision reference: <https://api-docs.deepseek.com/guides/vision/>.
- Agent uses the same DeepSeek model with tool calling; tool definitions, local action
  storage, `.ics` generation, BM25 search, and undo are in `backend/agent.py`.
