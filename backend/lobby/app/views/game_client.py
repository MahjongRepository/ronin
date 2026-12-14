from __future__ import annotations

import asyncio
from dataclasses import dataclass
from http import HTTPStatus
from typing import TYPE_CHECKING, Protocol

import httpx
import structlog
from starlette.exceptions import HTTPException
from starlette.responses import HTMLResponse, Response

if TYPE_CHECKING:
    from pathlib import Path

    from markupsafe import Markup
    from starlette.requests import Request

    from app.i18n import Locale

logger = structlog.get_logger()

GAME_V2_ASSETS_PATH = "/game-assets/v2"
_DEV_SERVER_TIMEOUT_SECONDS = 30.0
_FORWARDED_RESPONSE_HEADERS = ("content-type", "cache-control", "etag")


_PAGE_LANG = '<html lang="en"'
_LOADER_MOUNT = '<div id="page-loader"></div>'


@dataclass(frozen=True)
class GamePageText:
    """
    What the lobby writes into a game page before the client runs: its language and the loader's line, as HTML.
    """

    locale: Locale
    loading: Markup


def localize_game_page(page: str, text: GamePageText) -> str:
    """
    Give the page's ``<html>`` the reader's language and its ``#page-loader`` the loading line it shows.

    A page without exactly one of each anchor is served as it is, logged as an error: its loader shows no line.
    """
    if page.count(_PAGE_LANG) != 1 or page.count(_LOADER_MOUNT) != 1:
        logger.error("game client page lacks its localization anchors", lang=_PAGE_LANG, mount=_LOADER_MOUNT)
        return page

    return page.replace(_PAGE_LANG, f'<html lang="{text.locale}"', 1).replace(
        _LOADER_MOUNT, f'<div id="page-loader" data-loading="{text.loading}"></div>', 1
    )


class GameClient(Protocol):
    async def serve_page(self, text: GamePageText) -> Response: ...


@dataclass(frozen=True)
class BuiltGameClient:
    """
    Serve a game client's production build under ``assets_path``: its ``index.html`` answers every game page.
    """

    directory: Path
    assets_path: str

    async def serve_page(self, text: GamePageText) -> Response:
        index = self.directory / "index.html"
        if not index.is_file():
            raise HTTPException(status_code=503, detail="Game client assets not available")

        page = await asyncio.to_thread(index.read_text, encoding="utf-8")
        return HTMLResponse(localize_game_page(page, text))


@dataclass(frozen=True)
class DevGameClient:
    """
    Proxy a game client's page and files under ``assets_path`` to its Vite dev server, keeping them on the lobby's
    origin.

    The lobby hands a game over through ``sessionStorage``, which only a page on the same origin can read.
    """

    origin: str
    assets_path: str
    transport: httpx.AsyncBaseTransport | None = None

    async def serve_page(self, text: GamePageText) -> Response:
        upstream = await self._fetch(f"{self.assets_path}/", accept="text/html")
        if upstream.status_code != HTTPStatus.OK:
            return _forwarded(upstream)

        return HTMLResponse(localize_game_page(upstream.text, text))

    async def serve_asset(self, request: Request) -> Response:
        path = request.scope["raw_path"].decode("ascii")
        query = request.scope["query_string"].decode("ascii")
        if query:
            path = f"{path}?{query}"

        return await self._forward(path, accept=request.headers.get("accept", "*/*"))

    async def _forward(self, path: str, *, accept: str) -> Response:
        return _forwarded(await self._fetch(path, accept=accept))

    async def _fetch(self, path: str, *, accept: str) -> httpx.Response:
        async with httpx.AsyncClient(
            base_url=self.origin,
            transport=self.transport,
            timeout=_DEV_SERVER_TIMEOUT_SECONDS,
        ) as client:
            try:
                return await client.get(path, headers={"accept": accept})
            except httpx.HTTPError as err:
                logger.exception("game client dev server unreachable", origin=self.origin, path=path)
                raise HTTPException(status_code=502, detail="Game client dev server not reachable") from err


def _forwarded(upstream: httpx.Response) -> Response:
    headers = {name: upstream.headers[name] for name in _FORWARDED_RESPONSE_HEADERS if name in upstream.headers}
    return Response(upstream.content, status_code=upstream.status_code, headers=headers)
