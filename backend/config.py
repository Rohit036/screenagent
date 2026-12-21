"""Runtime configuration, loaded from the environment and an optional .env file."""

import os
import re
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()

MAX_IMAGE_BYTES = 10 * 1024 * 1024  # Keep in sync with MAX_IMAGE_BYTES in extension/popup.js.

EXTENSION_ID = os.environ.get("SCREENSHOT_EXTENSION_ID", "").strip()
ALLOWED_ORIGIN = (
    f"chrome-extension://{EXTENSION_ID}"
    if re.fullmatch(r"[a-p]{32}", EXTENSION_ID)
    else None
)

# Electron serves its local UI from a loopback HTTP origin. Desktop builds pass
# this in the child-process environment so the same API can be used by the app.
DESKTOP_ORIGIN = os.environ.get("SCREENSHOT_DESKTOP_ORIGIN", "").strip().rstrip("/")
if not re.fullmatch(r"http://(127\.0\.0\.1|localhost):\d+", DESKTOP_ORIGIN or ""):
    DESKTOP_ORIGIN = ""

ALLOWED_ORIGINS = [origin for origin in (ALLOWED_ORIGIN, DESKTOP_ORIGIN) if origin]

DEEPSEEK_API_KEY = os.environ.get("DEEPSEEK_API_KEY", "").strip()
DEEPSEEK_BASE_URL = os.environ.get("DEEPSEEK_BASE_URL", "https://api.deepseek.com").strip().rstrip("/")
DEEPSEEK_MODEL = os.environ.get("DEEPSEEK_MODEL", "deepseek-flash").strip()


def _positive_float(name: str, default: float) -> float:
    try:
        value = float(os.environ.get(name, ""))
    except ValueError:
        return default
    return value if value > 0 else default


DEEPSEEK_TIMEOUT_SECONDS = _positive_float("DEEPSEEK_TIMEOUT_SECONDS", 25.0)
DEEPSEEK_STREAM_TIMEOUT_SECONDS = _positive_float("DEEPSEEK_STREAM_TIMEOUT_SECONDS", 120.0)


def _folder_name(value: str) -> str:
    """Keep a single, Chrome-safe folder name under Downloads."""
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', "", value).strip(" .")
    return cleaned[:60] or "Screenshot Notes"


# Folder under Downloads for both the PNGs and the Markdown log.
SCREENSHOT_FOLDER = _folder_name(os.environ.get("SCREENSHOT_FOLDER", "Screenshot Notes"))

# One append-only Markdown log for every saved screenshot.
NOTES_PATH = Path(
    os.environ.get("SCREENSHOT_NOTES_PATH", "").strip()
    or Path.home() / "Downloads" / SCREENSHOT_FOLDER / "screenshot-notes.md"
).expanduser()
