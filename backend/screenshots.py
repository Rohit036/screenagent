"""Save full-resolution screenshots next to the Markdown notes log."""

import re
import threading
from pathlib import Path

from backend.config import NOTES_PATH

MAX_SAVE_BYTES = 50 * 1024 * 1024
_RESERVED_NAME = re.compile(r"^(con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\.|$)", re.IGNORECASE)
_FILE_LOCK = threading.Lock()


def _clean_name(value: str) -> str:
    """Reduce an incoming name to a safe PNG basename."""
    name = str(value).replace("\\", "/").split("/")[-1].strip()
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f\x7f]', "-", name)
    name = re.sub(r"\.(png)+$", "", name, flags=re.IGNORECASE)
    name = name.strip(" .")[:150] or "screenshot"
    if _RESERVED_NAME.match(name):
        name = f"_{name}"
    return f"{name}.png"


def save_png(data: bytes, requested: str) -> Path:
    """Write one PNG into the notes folder, uniquifying the filename if needed."""
    folder = NOTES_PATH.parent
    folder.mkdir(parents=True, exist_ok=True)
    filename = _clean_name(requested)
    stem = filename[:-4]

    with _FILE_LOCK:
        for index in range(1000):
            candidate = folder / (filename if index == 0 else f"{stem} ({index}).png")
            try:
                with candidate.open("xb") as handle:
                    handle.write(data)
                return candidate
            except FileExistsError:
                continue
    raise OSError("Could not choose a free filename.")
