"""
sync client for the ice lab media api.
create one client and reuse it across requests.
"""

from __future__ import annotations

import threading
import time
from typing import Any, Iterator, Callable, Optional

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
    AlertHandle,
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


class IceLabMedia:
    """synchronous client for the ice lab media api."""

    def __init__(
        self,
        *,
        base_url: str,
        api_key: str,
        timeout_ms: int = 30_000,
        user: Optional[dict[str, str]] = None,
        transport: Optional[httpx.BaseTransport] = None,
    ) -> None:
        """create a configured ice lab media client."""
        self._started = time.monotonic_ns()
        self._user = dict(user or {})
        self._base_url = base_url.rstrip("/")
        self._timeout_ms = timeout_ms
        self._last_warm = float("-inf")
        self._warm_lock = threading.Lock()
        self._client = httpx.Client(
            base_url=self._base_url,
            headers={"Authorization": f"Bearer {api_key}", "X-IceLab-Client": client_label()},
            timeout=timeout_ms / 1000,
            transport=transport,
        )

    def _request(self, method: str, path: str, **kwargs: Any) -> Any:
        """send one request and decode the response body."""
        kwargs["headers"] = {**kwargs.get("headers", {}), "X-IceLab-Context": request_context(self._started, self._user)}
        try:
            response = self._client.request(method, path, **kwargs)
        except httpx.TimeoutException as exc:
            raise IceLabMediaRequestTimeoutError(self._timeout_ms) from exc

        return decode_response(response)

    def ingest(self, request: IngestRequest) -> IngestResponse:
        """submit media for ingestion from a url, s3 key, or file upload."""
        if request["source"] == "file":
            data, files = build_file_ingest_payload(request)
            body = self._request("POST", "/api/v1/ingest", data=data, files=files)
        else:
            body = self._request(
                "POST", "/api/v1/ingest", json=normalize_ingest_request(request)
            )

        return IngestResponse.from_dict(body)

    def get_task(self, task_id: str) -> Task:
        """fetch the current state of an ingestion task."""
        body = self._request("GET", f"/api/v1/tasks/{path_segment(task_id)}")
        return Task.from_dict(body)

    def poll_task(
        self, task_id: str, options: Optional[PollTaskOptions] = None
    ) -> Task:
        """poll get_task until the task reaches ready or failed."""
        options = options or {}
        interval_ms = options.get("interval_ms", 1500)
        timeout_ms = options.get("timeout_ms", 120_000)
        deadline = time.monotonic() + (timeout_ms / 1000)

        while True:
            task = self.get_task(task_id)
            if task.is_terminal:
                return task

            remaining_s = deadline - time.monotonic()
            if remaining_s <= 0:
                raise IceLabMediaPollTimeoutError(task_id, timeout_ms)

            sleep_s = min(interval_ms / 1000, remaining_s)
            time.sleep(sleep_s)

    def list_assets(
        self,
        params: Optional[ListAssetsParams] = None,
    ) -> AssetListResponse:
        """list all assets in the library, paginated."""
        body = self._request("GET", "/api/v1/assets", params=list_assets_query(params or {}))
        return AssetListResponse.from_dict(body)

    def get_asset(self, asset_id: str) -> Asset:
        """fetch one asset by asset_id."""
        body = self._request("GET", f"/api/v1/assets/{path_segment(asset_id)}")
        return Asset.from_dict(body)

    def update_asset(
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
        body = self._request(
            "PATCH",
            f"/api/v1/assets/{path_segment(asset_id)}",
            json=payload,
            params=params or None,
        )
        return Asset.from_dict(body)

    def delete_asset(self, asset_id: str) -> None:
        """soft-delete an asset."""
        self._request("DELETE", f"/api/v1/assets/{path_segment(asset_id)}")

    def search(self, request: SearchRequest) -> SearchResponse:
        """run semantic search across indexed media."""
        body = self._request("POST", "/api/v1/search", json=compact_dict(request))
        return SearchResponse.from_dict(body)

    def ask(self, request: AskRequest) -> AskResponse:
        """ask for matching moments, a cited answer when requested, and coverage."""
        if request.get("stream") is True:
            raise ValueError("ask() returns JSON; use ask_stream() for stream=True")
        body = self._request("POST", ASK_PATH, json=compact_dict(request))
        return AskResponse.from_dict(body)

    def ask_stream(self, request: AskRequest) -> Iterator[AskStreamEvent]:
        """yield matching moments, draft answer text, and the final response.

        the checked answer is in `done`; a stream that ends without it raises.
        """
        headers = {
            "Accept": "text/event-stream",
            "X-IceLab-Context": request_context(self._started, self._user),
        }
        parser = AskEventParser()
        try:
            with self._client.stream(
                "POST", ASK_PATH, headers=headers, json={**compact_dict(request), "stream": True}
            ) as response:
                if not response.is_success:
                    response.read()
                    decode_response(response)
                check_event_stream(response)
                for line in response.iter_lines():
                    event = parser.feed(line)
                    if event is not None:
                        yield event
                        if event["event"] == "done":
                            return
                raise incomplete_ask_stream()
        except httpx.TimeoutException as exc:
            raise IceLabMediaRequestTimeoutError(self._timeout_ms) from exc

    def warm(self) -> bool:
        """wake the gpu search model before an exact search, e.g. when a search box opens.

        answers at once and never charges. sends at most one wake a minute and
        returns false instead of raising when nothing was started.
        """
        # check and claim the slot together, so two threads can't both send;
        # the lock is released before any network i/o.
        with self._warm_lock:
            now = time.monotonic()
            if now - self._last_warm < WARM_COOLDOWN_S:
                return False
            self._last_warm = now
        try:
            body = self._request("POST", SEARCH_WARM_PATH)
        except Exception:
            return False
        return isinstance(body, dict) and body.get("warming") is True

    def list_prefixes(self) -> PrefixListResponse:
        """list native transcript prefixes visible to this api key."""
        body = self._request("GET", "/api/v1/prefixes")
        return PrefixListResponse.from_dict(body)

    # ------------------------------------------------------------------
    # monitors
    # ------------------------------------------------------------------

    def create_monitor(self, request: CreateMonitorRequest) -> Monitor:
        """create a new monitor."""
        body = self._request("POST", "/api/v1/monitors", json=compact_dict(request))
        return Monitor.from_dict(body)

    def list_monitors(self) -> MonitorListResponse:
        """list all monitors."""
        body = self._request("GET", "/api/v1/monitors")
        return MonitorListResponse.from_dict(body)

    def get_monitor(self, monitor_id: str) -> Monitor:
        """fetch one monitor by id."""
        body = self._request("GET", f"/api/v1/monitors/{path_segment(monitor_id)}")
        return Monitor.from_dict(body)

    def update_monitor(self, monitor_id: str, request: UpdateMonitorRequest) -> Monitor:
        """update a monitor's fields."""
        body = self._request(
            "PATCH",
            f"/api/v1/monitors/{path_segment(monitor_id)}",
            json=compact_dict(request),
        )
        return Monitor.from_dict(body)

    def delete_monitor(self, monitor_id: str) -> None:
        """delete a monitor."""
        self._request("DELETE", f"/api/v1/monitors/{path_segment(monitor_id)}")

    def list_monitor_events(
        self,
        monitor_id: str,
        params: Optional[ListMonitorEventsParams] = None,
    ) -> MonitorEventListResponse:
        """list events for a monitor, optionally filtering to matches only."""
        body = self._request(
            "GET",
            f"/api/v1/monitors/{path_segment(monitor_id)}/events",
            params=compact_dict(params or {}),
        )
        return MonitorEventListResponse.from_dict(body)

    def alert(
        self,
        text: str,
        callback: Callable[[MonitorEvent], None],
        *,
        slug: Optional[str] = None,
        project_id: Optional[str] = None,
        asset_class: Optional[str] = None,
        threshold: Optional[float] = None,
        interval_ms: int = 5000,
    ) -> AlertHandle:
        """create a monitor and poll for matched events in a background thread.

        returns an AlertHandle whose stop() method tears everything down.
        """
        request = build_alert_monitor_request(
            text,
            slug=slug,
            project_id=project_id,
            asset_class=asset_class,
            threshold=threshold,
        )

        monitor = self.create_monitor(request)
        stop_event = threading.Event()
        failure: list[BaseException] = []
        checkpoint: Optional[str] = None

        def _poll() -> None:
            nonlocal checkpoint
            consecutive_failures = 0
            while not stop_event.is_set():
                try:
                    events, next_checkpoint = self._collect_new_monitor_events(
                        monitor.id, checkpoint
                    )
                    consecutive_failures = 0
                    for event in events:
                        if stop_event.is_set():
                            return
                        try:
                            callback(event)
                        except Exception as error:
                            raise IceLabMediaAlertCallbackError(
                                "alert callback failed"
                            ) from error
                    checkpoint = next_checkpoint or checkpoint
                except Exception as error:
                    consecutive_failures += 1
                    if not is_retryable_alert_error(error) or consecutive_failures >= 3:
                        failure.append(error)
                        return
                stop_event.wait(interval_ms / 1000)

        thread = threading.Thread(target=_poll, daemon=True)
        thread.start()

        stop_lock = threading.Lock()
        stopped = False
        stop_error: list[BaseException] = []

        def _stop() -> None:
            nonlocal stopped
            with stop_lock:
                if stopped:
                    if stop_error:
                        raise stop_error[0]
                    return
                stopped = True
                stop_event.set()
                thread.join()
                try:
                    self.delete_monitor(monitor.id)
                except BaseException as error:
                    stop_error.append(error)
                if not stop_error and failure:
                    stop_error.append(failure[0])
                if stop_error:
                    raise stop_error[0]

        return AlertHandle(monitor_id=monitor.id, _stop=_stop)

    def _collect_new_monitor_events(
        self, monitor_id: str, checkpoint: Optional[str]
    ) -> tuple[list[MonitorEvent], Optional[str]]:
        pager = MonitorEventPager(checkpoint)
        for _ in range(ALERT_EVENT_MAX_PAGES):
            response = self.list_monitor_events(monitor_id, pager.next_params())
            if pager.consume(response):
                return pager.finish()

        raise RuntimeError(
            f"alert event pagination exceeded {ALERT_EVENT_MAX_PAGES} pages"
        )

    def close(self) -> None:
        """close the underlying http session."""
        self._client.close()

    def __enter__(self) -> "IceLabMedia":
        """enter a context manager and return this client."""
        return self

    def __exit__(self, *_: Any) -> None:
        """close the client when leaving a context manager."""
        self.close()
