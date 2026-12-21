"""Entrypoint for the packaged Electron sidecar backend.

The desktop app passes the chosen loopback port in SCREENSHOT_BACKEND_PORT and its
UI origin in SCREENSHOT_DESKTOP_ORIGIN. In development the same backend is started
with `python -m uvicorn`; PyInstaller builds this file as a standalone executable.
"""

import os

import uvicorn

if __name__ == "__main__":
    uvicorn.run(
        "backend.app:app",
        host="127.0.0.1",
        port=int(os.environ.get("SCREENSHOT_BACKEND_PORT", "8000")),
        log_level="warning",
    )
