"""
small wire-format helpers shared by the sync and async clients.
"""

from __future__ import annotations

import json
import time
from datetime import datetime
from typing import Any, Dict, List, Mapping, Optional, Set, Tuple
from urllib.parse import quote, urlencode

import httpx

from .errors import IceLabMediaAlertCallbackError, IceLabMediaError
from .models import (
    AskResponse,
    AskStreamEvent,
    CreateMonitorRequest,
    ListMonitorEventsParams,
    MonitorEvent,
    MonitorEventListResponse,
)

ALERT_EVENT_PAGE_LIMIT = 100
ALERT_EVENT_MAX_PAGES = 1000
ASK_PATH = "/api/v1/ask"
SEARCH_WARM_PATH = "/api/v1/search/warm"
# the server takes one wake a minute; sending more only burns the org's budget.
WARM_COOLDOWN_S = 60.0


def path_segment(value: str) -> str:
    """encode one path segment without allowing slashes through."""
    return quote(value, safe="")


def compact_dict(values: Mapping[str, Any]) -> Dict[str, Any]:
    """copy a mapping while dropping fields set to none."""
    return {key: value for key, value in values.items() if value is not None}


def list_assets_query(params: Mapping[str, Any]) -> Dict[str, Any]:
    """encode the metadata filter as one JSON query parameter."""
    query = compact_dict(params)
    if isinstance(query.get("metadata"), dict):
        query["metadata"] = json.dumps(query["metadata"], separators=(",", ":"))
    return query


def normalize_ingest_request(request: Mapping[str, Any]) -> Dict[str, Any]:
    """map deprecated ingest names to the current wire contract."""
    normalized = compact_dict(request)
    legacy_media_type = normalized.pop("media_type", None)
    if "media_kind" not in normalized and legacy_media_type is not None:
        normalized["media_kind"] = legacy_media_type
    return normalized


def build_file_ingest_payload(
    request: Mapping[str, Any],
) -> Tuple[Dict[str, str], Dict[str, Tuple[str, Any, str]]]:
    """build the multipart body used for file ingest."""
    request = normalize_ingest_request(request)
    content_type = request.get("content_type") or "application/octet-stream"
    fields: Dict[str, str] = {}

    for key in (
        "source",
        "asset_id",
        "asset_class",
        "project_id",
        "media_kind",
        "content_type",
        "prefix",
    ):
        value = request.get(key)
        if value is not None:
            fields[key] = str(value)

    transcript_only = request.get("transcript_only")
    if transcript_only is not None:
        fields["transcript_only"] = str(bool(transcript_only)).lower()

    for key in ("metadata", "types", "segmentation"):
        value = request.get(key)
        if value is not None:
            fields[key] = json.dumps(value, separators=(",", ":"))

    files = {
        "file": (
            str(request["filename"]),
            _normalize_file_content(request["file"]),
            str(content_type),
        )
    }
    return fields, files


def decode_response(response: httpx.Response) -> Any:
    """decode a response body and raise sdk errors for api failures."""
    if response.status_code == 204:
        return None

    try:
        body = response.json()
    except ValueError as exc:
        raise IceLabMediaError(
            "provider_unavailable",
            f"unexpected non-JSON response from server (HTTP {response.status_code})",
            response.status_code,
        ) from exc

    if not response.is_success:
        raise IceLabMediaError.from_response(
            response.status_code,
            body if isinstance(body, dict) else None,
        )

    return body


def check_event_stream(response: httpx.Response) -> None:
    media_type = response.headers.get("content-type", "").split(";", 1)[0].strip()
    if media_type.lower() != "text/event-stream":
        raise IceLabMediaError(
            "invalid_stream_response",
            f"expected text/event-stream from {ASK_PATH}",
            response.status_code,
        )


def incomplete_ask_stream() -> IceLabMediaError:
    return IceLabMediaError(
        "incomplete_stream", "the ask stream ended before its final response", 200
    )


class AskEventParser:
    def __init__(self) -> None:
        self._event = ""
        self._data: List[str] = []

    def feed(self, line: str) -> Optional[AskStreamEvent]:
        if line:
            field, _, value = line.partition(":")
            if field == "event":
                self._event = value.removeprefix(" ")
            elif field == "data":
                self._data.append(value.removeprefix(" "))
            return None

        event, parts = self._event, self._data
        self._event, self._data = "", []
        if not parts or event not in ("moments", "text", "done"):
            return None
        data = json.loads("\n".join(parts))
        if event == "moments":
            return {"event": "moments", "data": data}
        if event == "text":
            return {"event": "text", "data": data}
        return {"event": "done", "data": AskResponse.from_dict(data)}


def build_alert_monitor_request(
    text: str,
    *,
    slug: Optional[str] = None,
    project_id: Optional[str] = None,
    asset_class: Optional[str] = None,
    threshold: Optional[float] = None,
) -> CreateMonitorRequest:
    """build the monitor creation payload for alert() without dropping optional fields."""
    request: CreateMonitorRequest = {"text": text}
    if slug is not None:
        request["slug"] = slug
    if project_id is not None:
        request["project_id"] = project_id
    if asset_class is not None:
        request["asset_class"] = asset_class
    if threshold is not None:
        request["threshold"] = threshold
    return request


def is_retryable_alert_error(error: BaseException) -> bool:
    """return true when an alert polling error should be retried."""
    return not isinstance(error, IceLabMediaAlertCallbackError) and (
        not isinstance(error, IceLabMediaError)
        or error.status == 429
        or error.status >= 500
    )


class MonitorEventPager:
    """accumulate newest-first monitor events across pages up to a checkpoint."""

    def __init__(self, checkpoint: Optional[str]) -> None:
        self.checkpoint = checkpoint
        self.offset = 0
        self.next_checkpoint: Optional[str] = None
        self.pending: List[MonitorEvent] = []
        self.seen: Set[str] = set()

    def next_params(self) -> ListMonitorEventsParams:
        """query parameters for the next matched-event page."""
        return {
            "matched_only": True,
            "limit": ALERT_EVENT_PAGE_LIMIT,
            "offset": self.offset,
        }

    def consume(self, response: MonitorEventListResponse) -> bool:
        """record one page and return true when pagination is complete."""
        if self.next_checkpoint is None and response.items:
            self.next_checkpoint = response.items[0].id
        for event in response.items:
            if event.id == self.checkpoint:
                return True
            if event.id not in self.seen:
                self.seen.add(event.id)
                self.pending.append(event)
        self.offset += len(response.items)
        return len(response.items) < ALERT_EVENT_PAGE_LIMIT or self.offset >= response.total

    def finish(self) -> Tuple[List[MonitorEvent], Optional[str]]:
        """return collected events oldest-first alongside the new checkpoint."""
        return list(reversed(self.pending)), self.next_checkpoint


def _normalize_file_content(value: Any) -> Any:
    """convert byte containers httpx does not accept directly."""
    if isinstance(value, memoryview):
        return value.tobytes()
    if isinstance(value, bytearray):
        return bytes(value)
    return value


def request_context(started: int, user: Mapping[str, str]) -> str:
    """report the client clock and only explicitly supplied user fields."""
    now = datetime.now().astimezone()
    offset = now.utcoffset()
    clock = urlencode({
        "sent_ms": int(now.timestamp() * 1000),
        "mono_ms": (time.monotonic_ns() - started) // 1_000_000,
        "offset_min": int(offset.total_seconds() / 60) if offset else 0,
    })
    identity = urlencode({k: user[k] for k in ("id", "name", "email") if user.get(k)})
    return clock + ("&" + identity if identity and len(identity) <= 2048 else "")


def client_label() -> str:
    import os
    import platform
    import sys
    from importlib.metadata import PackageNotFoundError, version

    try:
        sdk = "sdk-python/" + version("icelab-media")
    except PackageNotFoundError:
        sdk = "sdk-python"
    return f"{sdk};os={sys.platform};arch={platform.machine()};cpus={os.cpu_count() or 0}"
