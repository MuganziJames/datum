from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles

from datum_api.config import settings
from datum_api.db import init_db
from datum_api.routes import (
    audits_router,
    exports_router,
    issues_router,
    projects_router,
    rules_router,
)
from datum_api.services import cleanup_expired_uploads


async def _ttl_cleanup_loop() -> None:
    while True:
        cleanup_expired_uploads()
        await asyncio.sleep(3600)


@asynccontextmanager
async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
    await init_db()
    cleanup_task = asyncio.create_task(_ttl_cleanup_loop())
    try:
        yield
    finally:
        cleanup_task.cancel()


app = FastAPI(
    title="Datum Structural CI/CD Linter API",
    version="0.1.0",
    description="Open-access structural verification API — zero paywalls, deterministic engine.",
    lifespan=lifespan,
)

app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(projects_router)
app.include_router(audits_router)
app.include_router(issues_router)
app.include_router(rules_router)
app.include_router(exports_router)


@app.get("/api/health")
async def health() -> dict[str, str]:
    return {"status": "ok", "service": "datum-api", "version": "0.1.0"}


_WEB_DIST = Path(__file__).resolve().parents[2] / "web" / "dist"
if _WEB_DIST.exists():
    app.mount("/", StaticFiles(directory=str(_WEB_DIST), html=True), name="web")
