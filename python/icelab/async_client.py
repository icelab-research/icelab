"""
async client for the ice lab media api.
the public contract matches client.IceLabMedia, with awaitable methods.
"""

from __future__ import annotations

import asyncio
import time
from typing import Any, AsyncIterator, Callable, Optional

import httpx

from ._wire import (
    ALERT_EVENT_MAX_PAGES,
    ASK_PATH,
    AskEventParser,
    check_event_stream,
    SEARCH_WARM_PATH,
    WARM_COOLDOWN_S,
    client_label,
    request_context,
    MonitorEventPager,
    build_alert_monitor_request,
    build_file_ingest_payload,
    compact_dict,
    decode_response,
    incomplete_ask_stream,
    is_retryable_alert_error,
    list_assets_query,
    normalize_ingest_request,
    path_segment,
)
from .errors import (
    IceLabMediaAlertCallbackError,
    IceLabMediaPollTimeoutError,
    IceLabMediaRequestTimeoutError,
)
from .models import (
    AsyncAlertHandle,
    AskRequest,
    AskResponse,
    AskStreamEvent,
    Asset,
    AssetListResponse,
    CreateMonitorRequest,
    IngestRequest,
    IngestResponse,
    ListAssetsParams,
    ListMonitorEventsParams,
    Monitor,
    MonitorEvent,
    MonitorEventListResponse,
    MonitorListResponse,
    PollTaskOptions,
    PrefixListResponse,
    SearchRequest,
    SearchResponse,
    Task,
    UpdateMonitorRequest,
)


class AsyncIceLabMedia:
    """async client for the ice lab media api."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        timeout_ms: int = 30_000,
        user: Optional[dict[str, str]] = None,
        transport: Optional[httpx.AsyncBaseTransport] = None,
    ) -> None:
        """create a configured async ice lab media client."""
        self._started = time.monotonic_ns()
        self._user = dict(user or {})
        self._base_url = base_url.rstrip("/")
        self._timeout_ms = timeout_ms
        self._last_warm = float("-inf")
        self._client = httpx.AsyncClient(
            base_url=self._base_url,
            headers={"Authorization": f"Bearer {api_key}", "X-IceLab-Client": client_label()},
            timeout=timeout_ms / 1000,
            transport=transport,
        )

    async def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        """send one request and decode the response body."""
        kwargs["headers"] = {**kwargs.get("headers", {}), "X-IceLab-Context": request_context(self._started, self._user)}
        try:
            response = await self._client.request(method, path, **kwargs)
        except httpx.TimeoutException as exc:
            raise IceLabMediaRequestTimeoutError(self._timeout_ms) from exc

        return decode_response(response)

    async def ingest(self, request: IngestRequest) -> IngestResponse:
        """submit media for ingestion from a url, s3 key, or file upload."""
        if request["source"] == "file":
            data, files = build_file_ingest_payload(request)
            body = await self._request("POST", "/api/v1/ingest", data=data, files=files)
        else:
            body = await self._request(
                "POST", "/api/v1/ingest", json=normalize_ingest_request(request)
            )

        return IngestResponse.from_dict(body)

    async def get_task(self, task_id: str) -> Task:
        """fetch the current state of an ingestion task."""
        body = await self._request("GET", f"/api/v1/tasks/{path_segment(task_id)}")
        return Task.from_dict(body)

    async def poll_task(
        self,
        task_id: str,
        options: Optional[PollTaskOptions] = None,
    ) -> Task:
        """poll get_task until the task reaches ready or failed."""
        options = options or {}
        interval_ms = options.get("interval_ms", 1500)
        timeout_ms = options.get("timeout_ms", 120_000)
        deadline = time.monotonic() + (timeout_ms / 1000)

        while True:
            task = await self.get_task(task_id)
            if task.is_terminal:
                return task

            remaining_s = deadline - time.monotonic()
            if remaining_s <= 0:
                raise IceLabMediaPollTimeoutError(task_id, timeout_ms)

            sleep_s = min(interval_ms / 1000, remaining_s)
            await asyncio.sleep(sleep_s)

    async def list_assets(
        self,
        params: Optional[ListAssetsParams] = None,
    ) -> AssetListResponse:
        """list all assets in the library, paginated."""
        body = await self._request(
            "GET", "/api/v1/assets", params=list_assets_query(params or {})
        )
        return AssetListResponse.from_dict(body)

    async def get_asset(self, asset_id: str) -> Asset:
        """fetch one asset by asset_id."""
        body = await self._request("GET", f"/api/v1/assets/{path_segment(asset_id)}")
        return Asset.from_dict(body)

    async def update_asset(
        self,
        asset_id: str,
        *,
        filename: Optional[str] = None,
        metadata: Optional[dict[str, Any]] = None,
        tags: Optional[list[str]] = None,
        index: Optional[str] = None,
        project_id: Optional[str] = None,
    ) -> Asset:
        """update an asset's filename, key-value metadata (merge patch; None removes a key), or tags."""
        payload: dict[str, Any] = {}
        if filename is not None:
            payload["filename"] = filename
        if metadata is not None:
            payload["metadata"] = metadata
        if tags is not None:
            payload["tags"] = tags
        params = compact_dict({"index": index, "project_id": project_id})
        body = await self._request(
            "PATCH",
            f"/api/v1/assets/{path_segment(asset_id)}",
            json=payload,
            params=params or None,
        )
        return Asset.from_dict(body)

    async def delete_asset(self, asset_id: str) -> None:
        """soft-delete an asset."""
        await self._request("DELETE", f"/api/v1/assets/{path_segment(asset_id)}")

    async def search(self, request: SearchRequest) -> SearchResponse:
        """run semantic search across indexed media."""
        body = await self._request("POST", "/api/v1/search", json=compact_dict(request))
        return SearchResponse.from_dict(body)

    async def ask(self, request: AskRequest) -> AskResponse:
        """ask for matching moments, a cited answer when requested, and coverage."""
        if request.get("stream") is True:
            raise ValueError("ask() returns JSON; use ask_stream() for stream=True")
        body = await self._request("POST", ASK_PATH, json=compact_dict(request))
        return AskResponse.from_dict(body)

    async def ask_stream(self, request: AskRequest) -> AsyncIterator[AskStreamEvent]:
        """yield matching moments, draft answer text, and the final response.

        the checked answer is in `done`; a stream that ends without it raises.
        """
        headers = {
            "Accept": "text/event-stream",
            "X-IceLab-Context": request_context(self._started, self._user),
        }
        parser = AskEventParser()
        try:
            async with self._client.stream(
                "POST", ASK_PATH, headers=headers, json={**compact_dict(request), "stream": True}
            ) as response:
                if not response.is_success:
                    await response.aread()
                    decode_response(response)
                check_event_stream(response)
                async for line in response.aiter_lines():
                    event = parser.feed(line)
                    if event is not None:
                        yield event
                        if event["event"] == "done":
                            return
                raise incomplete_ask_stream()
        except httpx.TimeoutException as exc:
            raise IceLabMediaRequestTimeoutError(self._timeout_ms) from exc

    async def warm(self) -> bool:
        """wake the gpu search model before an exact search, e.g. when a search box opens.

        answers at once and never charges. sends at most one wake a minute and
        returns false instead of raising when nothing was started.
        """
        now = time.monotonic()
        if now - self._last_warm < WARM_COOLDOWN_S:
            return False
        self._last_warm = now
        try:
            body = await self._request("POST", SEARCH_WARM_PATH)
        except Exception:
            return False
        return isinstance(body, dict) and body.get("warming") is True

    async def list_prefixes(self) -> PrefixListResponse:
        """list native transcript prefixes visible to this api key."""
        body = await self._request("GET", "/api/v1/prefixes")
        return PrefixListResponse.from_dict(body)

    # ------------------------------------------------------------------
    # monitors
    # ------------------------------------------------------------------

    async def create_monitor(self, request: CreateMonitorRequest) -> Monitor:
        """create a new monitor."""
        body = await self._request(
            "POST", "/api/v1/monitors", json=compact_dict(request)
        )
        return Monitor.from_dict(body)

    async def list_monitors(self) -> MonitorListResponse:
        """list all monitors."""
        body = await self._request("GET", "/api/v1/monitors")
        return MonitorListResponse.from_dict(body)

    async def get_monitor(self, monitor_id: str) -> Monitor:
        """fetch one monitor by id."""
        body = await self._request(
            "GET", f"/api/v1/monitors/{path_segment(monitor_id)}"
        )
        return Monitor.from_dict(body)

    async def update_monitor(
        self, monitor_id: str, request: UpdateMonitorRequest
    ) -> Monitor:
        """update a monitor's fields."""
        body = await self._request(
            "PATCH",
            f"/api/v1/monitors/{path_segment(monitor_id)}",
            json=compact_dict(request),
        )
        return Monitor.from_dict(body)

    async def delete_monitor(self, monitor_id: str) -> None:
        """delete a monitor."""
        await self._request("DELETE", f"/api/v1/monitors/{path_segment(monitor_id)}")

    async def list_monitor_events(
        self,
        monitor_id: str,
        params: Optional[ListMonitorEventsParams] = None,
    ) -> MonitorEventListResponse:
        """list events for a monitor, optionally filtering to matches only."""
        body = await self._request(
            "GET",
            f"/api/v1/monitors/{path_segment(monitor_id)}/events",
            params=compact_dict(params or {}),
        )
        return MonitorEventListResponse.from_dict(body)

    async def alert(
        self,
        text: str,
        callback: Callable[[MonitorEvent], None],
        *,
        slug: Optional[str] = None,
        project_id: Optional[str] = None,
        asset_class: Optional[str] = None,
        threshold: Optional[float] = None,
        interval_ms: int = 5000,
    ) -> AsyncAlertHandle:
        """create a monitor and poll for matched events in a background task.

        returns an AsyncAlertHandle whose stop() awaits task and monitor cleanup.
        """
        request = build_alert_monitor_request(
            text,
            slug=slug,
            project_id=project_id,
            asset_class=asset_class,
            threshold=threshold,
        )

        monitor = await self.create_monitor(request)
        checkpoint: Optional[str] = None

        async def _poll() -> None:
            nonlocal checkpoint
            consecutive_failures = 0
            while True:
                try:
                    events, next_checkpoint = await self._collect_new_monitor_events(
                        monitor.id, checkpoint
                    )
                    consecutive_failures = 0
                    for event in events:
                        try:
                            callback(event)
                        except Exception as error:
                            raise IceLabMediaAlertCallbackError(
                                "alert callback failed"
                            ) from error
                    checkpoint = next_checkpoint or checkpoint
                except asyncio.CancelledError:
                    raise
                except Exception as error:
                    consecutive_failures += 1
                    if not is_retryable_alert_error(error) or consecutive_failures >= 3:
                        raise
                await asyncio.sleep(interval_ms / 1000)

        task = asyncio.create_task(_poll())
        stopped = False
        stop_lock = asyncio.Lock()
        stop_error: Optional[BaseException] = None

        async def _stop() -> None:
            nonlocal stopped, stop_error
            async with stop_lock:
                if stopped:
                    if stop_error is not None:
                        raise stop_error
                    return
                stopped = True
                task.cancel()
                task_error: Optional[BaseException] = None
                try:
                    await task
                except asyncio.CancelledError:
                    pass
                except BaseException as error:
                    task_error = error
                try:
                    await self.delete_monitor(monitor.id)
                except BaseException as error:
                    stop_error = error
                stop_error = stop_error or task_error
                if stop_error is not None:
                    raise stop_error

        return AsyncAlertHandle(monitor_id=monitor.id, _stop=_stop)

    async def _collect_new_monitor_events(
        self, monitor_id: str, checkpoint: Optional[str]
    ) -> tuple[list[MonitorEvent], Optional[str]]:
        pager = MonitorEventPager(checkpoint)
        for _ in range(ALERT_EVENT_MAX_PAGES):
            response = await self.list_monitor_events(monitor_id, pager.next_params())
            if pager.consume(response):
                return pager.finish()

        raise RuntimeError(
            f"alert event pagination exceeded {ALERT_EVENT_MAX_PAGES} pages"
        )

    async def close(self) -> None:
        """close the underlying http session."""
        await self._client.aclose()

    async def __aenter__(self) -> "AsyncIceLabMedia":
        """enter an async context manager and return this client."""
        return self

    async def __aexit__(self, *_: Any) -> None:
        """close the client when leaving an async context manager."""
        await self.close()
