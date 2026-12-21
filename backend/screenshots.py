"""Save full-resolution screenshots next to the Markdown notes log."""

import re
import threading
from functools import lru_cache
from io import BytesIO
from pathlib import Path

from PIL import Image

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


@lru_cache(maxsize=128)
def _render_thumbnail(path_text: str, mtime_ns: int, width: int) -> bytes:
    with Image.open(path_text) as image:
        image.load()
        if image.mode in ("RGBA", "LA", "P"):
            rgba = image.convert("RGBA")
            background = Image.new("RGB", rgba.size, "white")
            background.paste(rgba, mask=rgba.split()[-1])
            image = background
        else:
            image = image.convert("RGB")
        image.thumbnail((width, width), Image.Resampling.LANCZOS)
        buffer = BytesIO()
        image.save(buffer, format="JPEG", quality=82, optimize=True)
        return buffer.getvalue()


def thumbnail_bytes(path: Path, width: int) -> bytes:
    """Return a cached JPEG thumbnail for a screenshot."""
    stat = path.stat()
    return _render_thumbnail(str(path), stat.st_mtime_ns, width)
