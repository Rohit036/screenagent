"""Append-only Markdown log that records saved screenshots, descriptions, and tags."""

import asyncio
import re
import threading
from datetime import datetime
from pathlib import Path

from backend.config import NOTES_PATH

_FILE_LOCK = threading.Lock()
_HEADER = "# Screenshot notes\n\n"
_MAX_DESCRIPTION_LENGTH = 1500
_MAX_TAGS = 5


def _clean_filename(value: str) -> str:
    name = str(value).replace("\\", "/").split("/")[-1]
    name = re.sub(r"[\r\n\t]+", " ", name).strip()
    return name[:200] or "screenshot.png"


def _clean_description(value: str) -> str:
    text = value.replace("\r\n", "\n").replace("\r", "\n").strip()
    return re.sub(r"\n{3,}", "\n\n", text)[:_MAX_DESCRIPTION_LENGTH].strip()


def _clean_tags(values: list[str]) -> list[str]:
    tags: list[str] = []
    seen: set[str] = set()
    for value in values:
        if not isinstance(value, str):
            continue
        tag = re.sub(r"\s+", " ", value.strip().lstrip("#")).strip()[:40]
        if not tag or tag.casefold() in seen:
            continue
        seen.add(tag.casefold())
        tags.append(tag)
        if len(tags) == _MAX_TAGS:
            break
    return tags


def _format_entry(filename: str, description: str, tags: list[str]) -> str:
    saved_at = datetime.now().astimezone()
    lines = [f"## {filename}", "", description]
    if tags:
        lines += ["", f"**Tags:** {', '.join(tags)}"]
    lines += ["", f"_Saved {saved_at:%Y-%m-%d %H:%M %Z}_", "", ""]
    return "\n".join(lines)


def _append(path: Path, entry: str) -> Path:
    path.parent.mkdir(parents=True, exist_ok=True)
    with _FILE_LOCK:
        fresh = not path.exists() or path.stat().st_size == 0
        with path.open("a", encoding="utf-8") as handle:
            if fresh:
                handle.write(_HEADER)
            handle.write(entry)
    return path


async def append_note(filename: str, description: str, tags: list[str]) -> Path:
    """Append one screenshot entry to the single shared Markdown log."""
    cleaned_description = _clean_description(description)
    if not cleaned_description:
        raise ValueError("Description is required.")
    entry = _format_entry(
        _clean_filename(filename),
        cleaned_description,
        _clean_tags(tags),
    )
    return await asyncio.to_thread(_append, NOTES_PATH, entry)
