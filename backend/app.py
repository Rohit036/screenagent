"""Local-only API for naming screenshots and appending their Markdown notes."""

import asyncio
import hmac
import json
import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse, Response, StreamingResponse
from pydantic import BaseModel, Field

from backend import agent, config
from backend.naming import (
    NamingError,
    NamingFailed,
    NamingTimeout,
    NamingUnavailable,
    stream_suggestions,
    suggest,
)
from backend.notes import append_note
from backend.screenshots import MAX_SAVE_BYTES, save_png, thumbnail_bytes

logger = logging.getLogger(__name__)

PNG_SIGNATURE = b"\x89PNG\r\n\x1a\n"


@asynccontextmanager
async def lifespan(_: FastAPI):
    if not config.ALLOWED_ORIGINS:
        logger.warning(
            "No client origin is allowed; requests will be rejected with 403. Set "
            "SCREENSHOT_EXTENSION_ID (extension) or SCREENSHOT_DESKTOP_ORIGIN (desktop)."
        )
    if not config.DEEPSEEK_API_KEY:
        logger.warning(
            "DEEPSEEK_API_KEY is missing; naming requests will return 503 and the extension "
            "will fall back to the editable default name."
        )
    try:
        config.NOTES_PATH.parent.mkdir(parents=True, exist_ok=True)
        agent.ensure_files()
    except OSError:
        logger.exception("Could not create the notes folder %s", config.NOTES_PATH.parent)
    logger.info("Screenshot notes are appended to %s", config.NOTES_PATH)
    yield


app = FastAPI(
    title="Screenshot naming",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=lifespan,
)
app.add_middleware(
    CORSMiddleware,
    allow_origins=config.ALLOWED_ORIGINS,
    allow_methods=["GET", "POST"],
    allow_headers=["Content-Type", "X-Screenshot-Token"],
)


@app.middleware("http")
async def require_local_app_token(request: Request, call_next):
    """Require a per-launch token when the desktop app configured one."""
    if config.API_TOKEN and request.method != "OPTIONS":
        supplied = request.headers.get("x-screenshot-token", "")
        if not hmac.compare_digest(supplied, config.API_TOKEN):
            return JSONResponse(status_code=401, content={"detail": "A local app token is required."})
    return await call_next(request)


class AgentQuery(BaseModel):
    query: str = Field(min_length=1, max_length=500)


class NoteRequest(BaseModel):
    filename: str = Field(min_length=1, max_length=255)
    description: str = Field(min_length=1, max_length=2000)
    tags: list[str] = Field(default_factory=list, max_length=8)


def _require_allowed_origin(request: Request, allow_missing: bool = False) -> None:
    origin = request.headers.get("origin")
    if origin is None and allow_missing:
        return
    if origin not in config.ALLOWED_ORIGINS:
        raise HTTPException(status_code=403, detail="Client origin is not allowed.")


def _screenshot_path(filename: str) -> Path:
    name = Path(filename).name
    if not name.lower().endswith(".png"):
        raise HTTPException(status_code=404, detail="Screenshot not found.")
    path = config.NOTES_PATH.parent / name
    if not path.is_file():
        raise HTTPException(status_code=404, detail="Screenshot not found.")
    return path


async def _read_png(request: Request, max_bytes: int, limit_detail: str) -> bytes:
    if request.headers.get("content-type", "").split(";", 1)[0].strip().lower() != "image/png":
        raise HTTPException(status_code=415, detail="Expected an image/png request body.")
    image = bytearray()
    async for chunk in request.stream():
        if len(image) + len(chunk) > max_bytes:
            raise HTTPException(status_code=413, detail=limit_detail)
        image.extend(chunk)
    if not image.startswith(PNG_SIGNATURE):
        raise HTTPException(status_code=400, detail="Expected a PNG image.")
    return bytes(image)


@app.get("/api/health")
async def health() -> dict[str, object]:
    """Non-secret configuration summary, useful when the popup reports an error."""
    return {
        "status": "ok",
        "naming_configured": bool(config.DEEPSEEK_API_KEY),
        "model": config.DEEPSEEK_MODEL,
        "base_url": config.DEEPSEEK_BASE_URL,
        "extension_origin_configured": bool(config.ALLOWED_ORIGIN),
        "max_image_bytes": config.MAX_IMAGE_BYTES,
        "notes_file": config.NOTES_PATH.name,
        "notes_path": str(config.NOTES_PATH),
        "download_folder": config.SCREENSHOT_FOLDER,
    }


@app.post("/api/suggest-name")
async def suggest_screenshot_name(request: Request) -> dict[str, object]:
    _require_allowed_origin(request)
    image = await _read_png(
        request, config.MAX_IMAGE_BYTES, "Screenshot exceeds the 10 MiB limit."
    )

    try:
        result = await suggest(image)
    except NamingUnavailable as exc:
        raise HTTPException(
            status_code=503,
            detail="Naming is not configured: set DEEPSEEK_API_KEY and restart the backend.",
        ) from exc
    except NamingTimeout as exc:
        raise HTTPException(status_code=504, detail="DeepSeek timed out; try again.") from exc
    except NamingFailed as exc:
        raise HTTPException(status_code=502, detail="DeepSeek could not name this screenshot.") from exc
    except NamingError as exc:
        logger.warning("Unexpected naming failure: %s", exc)
        raise HTTPException(status_code=502, detail="Naming failed; try again.") from exc
    except Exception:
        logger.exception("Unexpected error while naming a screenshot")
        raise HTTPException(status_code=500, detail="Unexpected naming error.") from None

    return {
        "suggested_names": result.filenames,
        "suggested_name": result.filenames[0],
        "description": result.description,
        "tags": result.tags,
        "download_folder": config.SCREENSHOT_FOLDER,
    }


@app.post("/api/stream-name")
async def stream_screenshot_name(request: Request) -> StreamingResponse:
    _require_allowed_origin(request)
    image = await _read_png(
        request, config.MAX_IMAGE_BYTES, "Screenshot exceeds the 10 MiB limit."
    )
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(
            status_code=503,
            detail="Naming is not configured: set DEEPSEEK_API_KEY and restart the backend.",
        )

    async def events():
        async for event in stream_suggestions(image):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@app.post("/api/save-screenshot")
async def save_screenshot(request: Request) -> dict[str, str]:
    _require_allowed_origin(request)
    requested = request.query_params.get("filename", "").strip()
    if not requested:
        raise HTTPException(status_code=422, detail="A filename is required.")
    image = await _read_png(
        request, MAX_SAVE_BYTES, "Screenshot exceeds the 50 MiB save limit."
    )

    try:
        path = await asyncio.to_thread(save_png, image, requested)
    except OSError:
        logger.exception("Could not save a screenshot")
        raise HTTPException(status_code=500, detail="Could not write the screenshot file.") from None

    logger.info("Saved screenshot to %s", path)
    if config.DEEPSEEK_API_KEY:
        try:
            agent.start_background_triage(path.name, image)
        except Exception:
            logger.exception("Could not queue automatic agent triage for %s", path.name)
    return {"filename": path.name, "folder": str(path.parent)}


@app.post("/api/agent/triage")
async def agent_triage(request: Request) -> StreamingResponse:
    _require_allowed_origin(request)
    filename = request.query_params.get("filename", "").strip()
    if not filename:
        raise HTTPException(status_code=422, detail="A screenshot filename is required.")
    path = _screenshot_path(filename)
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(status_code=503, detail="Agent is not configured: set DEEPSEEK_API_KEY.")
    image = await asyncio.to_thread(path.read_bytes)

    async def events():
        async for event in agent.stream_agent(
            "triage", image_bytes=image, filename=path.name
        ):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@app.post("/api/agent/search")
async def agent_search(query: AgentQuery, request: Request) -> StreamingResponse:
    _require_allowed_origin(request)
    if not config.DEEPSEEK_API_KEY:
        raise HTTPException(status_code=503, detail="Agent is not configured: set DEEPSEEK_API_KEY.")

    async def events():
        async for event in agent.stream_agent("search", query=query.query):
            yield json.dumps(event, ensure_ascii=False) + "\n"

    return StreamingResponse(
        events(),
        media_type="application/x-ndjson",
        headers={"Cache-Control": "no-store", "X-Accel-Buffering": "no"},
    )


@app.get("/api/agent/runs")
async def agent_runs(request: Request, limit: int = 20) -> dict[str, object]:
    _require_allowed_origin(request, allow_missing=True)
    return agent.list_runs(max(1, min(limit, 100)))


@app.get("/api/agent/actions")
async def agent_actions(request: Request, limit: int = 50) -> dict[str, object]:
    _require_allowed_origin(request, allow_missing=True)
    return agent.list_actions(max(1, min(limit, 200)))


@app.post("/api/agent/actions/{action_id}/undo")
async def agent_undo(action_id: str, request: Request) -> dict[str, object]:
    _require_allowed_origin(request)
    result = agent.undo_action(action_id)
    if not result.get("ok"):
        detail = str(result.get("error", "Could not undo action."))
        raise HTTPException(status_code=404 if "not found" in detail.lower() else 409, detail=detail)
    return result


@app.get("/api/agent/calendar.ics")
async def agent_calendar() -> FileResponse:
    if not agent.CALENDAR_PATH.exists():
        agent.ensure_files()
    return FileResponse(agent.CALENDAR_PATH, media_type="text/calendar")


@app.get("/api/screenshot")
async def screenshot(filename: str) -> FileResponse:
    path = _screenshot_path(filename)
    return FileResponse(path, media_type="image/png")


@app.get("/api/thumbnail")
async def thumbnail(filename: str, width: int = 400) -> Response:
    path = _screenshot_path(filename)
    width = max(100, min(width, 800))
    try:
        data = await asyncio.to_thread(thumbnail_bytes, path, width)
    except Exception:
        logger.exception("Could not create a thumbnail for %s", filename)
        raise HTTPException(status_code=500, detail="Could not create the thumbnail.") from None
    return Response(content=data, media_type="image/jpeg", headers={"Cache-Control": "max-age=3600"})


@app.post("/api/notes")
async def add_screenshot_note(note: NoteRequest, request: Request) -> dict[str, str]:
    _require_allowed_origin(request)
    try:
        path = await append_note(note.filename, note.description, note.tags)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="A description is required.") from exc
    except OSError:
        logger.exception("Could not append a screenshot note")
        raise HTTPException(status_code=500, detail="Could not append the screenshot note.") from None

    logger.info("Appended note for %s to %s", note.filename, path)
    return {"file": path.name}
