# Screenshot Notes

A local Chrome extension that captures the visible part of the current tab or a
selected region, asks a DeepSeek vision model for a few descriptive filenames plus a
short description and tags, and lets you pick or edit the name before saving the
screenshot as a PNG. The local backend writes every saved screenshot into a single
folder and appends a matching entry to a Markdown log there, so the archive stays
searchable. Both live in `~/Downloads/Screenshot Notes/` by default.

Everything except the naming call stays on your machine: the extension talks to a
local FastAPI backend on `127.0.0.1:8000`, only that backend sends the screenshot to
the DeepSeek API, and the Markdown notes file is written locally by the backend.

## How it works

1. Open the popup from the toolbar icon or with the keyboard shortcut.
2. Choose **Select region** or **Full screenshot** with the two icon buttons.
3. Both choices capture the visible tab immediately. **Full screenshot** continues in
   the popup. **Select region** opens a dedicated crop window over the captured image;
   drag an area and press **Use selection** to crop it locally at native resolution.
   The crop window then closes and the usual review UI opens in a fresh popup-sized
   window (Chrome does not allow the toolbar popup to be reopened programmatically).
4. The review window POSTs the chosen image (full tab or cropped region) to
   `http://127.0.0.1:8000/api/stream-name` and reads a newline-delimited stream of events.
5. The popup downscales a copy of the image so its longest edge is 1440 px, then POSTs
   that copy; the full-resolution image is kept for preview and download.
6. The backend checks the extension origin, media type, PNG signature, and size, then
   asks DeepSeek (`deepseek-flash`, vision-enabled) for one JSON object matching the
   schema: description, tags, and three filenames. Description tokens stream into the
   popup's read-only AI NOTE panel as they arrive.
7. When the object is complete it is validated (JSON, Pydantic schema, filename/tag
   checks). On failure the backend retries once with the validation error and streams
   the retry; tags and filename chips are filled only from the validated result.
8. Names are cleaned and de-duplicated on the server (lowercase, hyphenated, no
   extension), then sanitized again in the popup (illegal characters, trailing dots,
   Windows reserved names such as `CON`). The first name fills the field and the others
   appear as clickable chips. The description and tags are displayed read-only.
9. You pick, review, or edit the name and press **Save screenshot**. The popup POSTs
   the full-resolution PNG to `http://127.0.0.1:8000/api/save-screenshot`; the backend
   writes it into the notes folder (uniquifying the filename) and returns the name.
10. The popup then appends one entry (actual filename, description, tags, timestamp)
    to the single Markdown file in the same folder. There are no sidecar files per
    screenshot and no Chrome download entry.

If naming fails for any reason, the capture is kept and you can still edit the
fallback name and save it.

## Requirements

- Google Chrome
- Python 3.10 or newer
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
| `DEEPSEEK_TIMEOUT_SECONDS` | no | `25` | Backend timeout for one legacy non-streaming naming request |
| `DEEPSEEK_STREAM_TIMEOUT_SECONDS` | no | `120` | Backend timeout for one streaming/thinking attempt |
| `SCREENSHOT_FOLDER` | no | `Screenshot Notes` | Folder under Downloads where the backend writes the PNGs and the log |
| `SCREENSHOT_NOTES_PATH` | no | `~/Downloads/<SCREENSHOT_FOLDER>/screenshot-notes.md` | Full path to the Markdown log; PNGs are written beside it |

The popup aborts the stream after 60 seconds. The backend uses
`DEEPSEEK_STREAM_TIMEOUT_SECONDS` for streaming requests and `DEEPSEEK_TIMEOUT_SECONDS`
for the legacy non-streaming endpoint.

## Behaviour and limits

- **Downscaling**: only the naming copy is resized (longest edge 1440 px, PNG). The
  preview and the saved file keep the original resolution. This keeps uploads to
  DeepSeek small without affecting naming quality, since DeepSeek resizes images for
  inference anyway.
- **Multiple suggestions**: DeepSeek returns three distinct names, best first. The
  first fills the input; the rest are clickable chips. The backend ignores duplicates
  and caps the list at three.
- **Streaming AI note**: description deltas are rendered in a read-only AI NOTE panel
  while the model is still generating. Tags and filename chips appear when the validated
  payload is complete. Partial text from a failed attempt is cleared before the retry.
- **Demo pacing**: for recordings, `DEMO_PACING` at the top of `extension/popup.js` is
  enabled by default and reveals the streamed description at about 70 chars/second. Set
  `enabled: false` (or lower `charsPerSecond`) and reload the extension to restore normal
  speed. This is a display-only delay; the backend stream and benchmark are unchanged.
- **Schema validation**: every completed reply must be a JSON object matching the
  schema (description of 10-600 characters, 3-5 tags, exactly 3 filenames) plus the
  filename/tag safety checks. A failed validation triggers exactly one retry that
  includes the validation error; a second failure shows an error and leaves the editable
  `screenshot` fallback.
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
  validation and any retry.
- Result files: [`benchmarks/results/latest.md`](benchmarks/results/latest.md) (also a
  timestamped JSON/CSV report) and the runner in
  [`benchmarks/run_benchmark.py`](benchmarks/run_benchmark.py). Regenerate the images
  with [`benchmarks/generate_tasks.py`](benchmarks/generate_tasks.py).
- Both configurations reached 30/30 success. Thinking off was faster, cheaper, and had
  no schema retries; thinking on needed two validation retries and cost about 30% more
  per 100 captures.

## Privacy and data flow

- The screenshot is held in memory by the extension. Only when you press **Save
  screenshot** does it POST the full-resolution PNG to the local backend, which writes
  it to the notes folder. During region selection, the uncropped capture is stored
  temporarily in the extension's local storage so the crop window can load it; it is
  cleared on cancel or on the next normal popup open.
- Only a **downscaled copy** (at most 1440 px on its longest edge) is sent to the
  DeepSeek API (`api.deepseek.com`) to generate the names, description, and tags. The
  full-resolution image stays on your machine.
  Screenshots can contain sensitive information; DeepSeek's data-handling terms apply
  to anything you capture while a key is configured. If that is not acceptable, leave
  `DEEPSEEK_API_KEY` unset — the extension falls back to an editable `screenshot` name.
- The description and tags returned by DeepSeek are streamed into a read-only AI NOTE
  panel and written to the local notes file; they are not editable. Page titles and URLs
  are not captured or sent.
- The backend does not intentionally log image bytes, descriptions, or tags. Keep the
  development server bound to `127.0.0.1` and do not expose port 8000 to a network.
- The `Origin` check is a development safeguard against other web origins, not
  authentication: a non-browser client can forge the header. The real boundary is the
  localhost binding.
- DeepSeek bills per token; an image is capped at roughly 1024 tokens after resizing.
  See [Models & Pricing](https://api-docs.deepseek.com/quick_start/pricing/).

## Troubleshooting

| Symptom | Likely cause / fix |
| --- | --- |
| `Naming is not configured` (503) | `DEEPSEEK_API_KEY` missing or not loaded; set it in `.env` and restart. |
| `Extension origin is not allowed` (403) | `SCREENSHOT_EXTENSION_ID` is wrong or stale; copy the ID again and restart. |
| `DeepSeek could not name this screenshot` (502) | Invalid key, no balance/quota, rate limit, or network issue. Check `/api/health`, then Retry. |
| `DeepSeek timed out` (504) | Slow network or upstream; raise `DEEPSEEK_TIMEOUT_SECONDS`, then Retry. |
| `Could not save the screenshot` | The backend is not running or cannot write to the folder. Check the backend log, `/api/health`, and folder permissions; then retry. |
| `note could not be appended` | The notes file or its folder is not writable; set `SCREENSHOT_NOTES_PATH` to a writable location and restart. The screenshot itself is still saved. |
| No `.md` file after saving | Restart the backend and reload the extension, then check `notes_path` from `/api/health`. The note is only appended after the PNG is successfully written. |
| `Capture failed` | Restricted page, or the shortcut/browser cannot capture; try another tab. |
| Region window does not open | Reload the extension so the new `storage`/`unlimitedStorage` permissions apply, then retry. |
| Crop window is blank | The pending capture was cleared; close it and capture again. |
| `Response failed validation after one retry` | The model still did not satisfy the schema. Retry the suggestion or save with the editable fallback; check the backend log for the validation error. No note is written for an invalid result. |
| Popup still shows old text | Reload the extension at `chrome://extensions` after editing its files. |
| Port 8000 already in use | Stop the other process, or use another port and update `STREAM_URL`, `NOTES_URL`, `SAVE_URL` in `popup.js` and `host_permissions`. |

## Project layout

```
backend/
  app.py       HTTP API: naming, streaming, PNG save, notes append, /api/health
  config.py    .env + environment configuration
  naming.py    DeepSeek vision call, JSON schema validation, one retry, streaming
  notes.py     single append-only Markdown notes log
  screenshots.py  writes full-resolution PNGs beside the notes log
extension/
  manifest.json  MV3 manifest, permissions, shortcut, icons
  popup.html/css/js  capture choice, streaming note, suggestion, preview, save
  crop.html/css/js   local region-selection crop window
  icons/         16/32/48/128 px icons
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
- `backend/naming.py` is the only place that talks to DeepSeek; `clean_stem`,
  `validate_payload`, and `stream_suggestions` can be exercised independently of the
  network.
- The benchmark is described in [`benchmarks/README.md`](benchmarks/README.md); regenerate
  the frozen set with `benchmarks/generate_tasks.py` and run
  `benchmarks/run_benchmark.py`.
- DeepSeek vision reference: <https://api-docs.deepseek.com/guides/vision/>.
