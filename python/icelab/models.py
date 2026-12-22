"""
public request and response types for the ice lab media api.
the shapes mirror the typescript sdk contract.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import (
    Any,
    Awaitable,
    BinaryIO,
    Callable,
    Dict,
    List,
    Literal,
    Optional,
    TypedDict,
    Union,
    cast,
)


MediaType = Literal["video", "audio"]
SourceType = Literal["url", "s3", "file"]
AssetSourceType = Literal["url", "s3", "file", "upload", "youtube", "twitter"]
TaskStatus = Literal["pending", "indexing", "ready", "failed"]
MediaSearchType = Literal[
    "video",
    "audio",
    "transcript",
    "visual",
    "conversation",
    "text_in_video",
]
MediaMetadataValue = Union[str, int, float, bool]
MediaMetadata = Dict[str, MediaMetadataValue]
IngestFile = Union[bytes, bytearray, memoryview, BinaryIO]
ApiErrorCode = str


class _SegmentationSpanLabels(TypedDict, total=False):
    phase: Optional[str]
    start_reason: Optional[str]


class SegmentationSpan(_SegmentationSpanLabels):
    start_ms: int
    end_ms: int


class _FixedTemporalSegmentation(TypedDict, total=False):
    mode: Optional[Literal["fixed"]]
    window_s: Optional[int]
    stride_s: Optional[int]


class _DynamicTemporalOptions(TypedDict, total=False):
    min_segment_s: Optional[float]
    max_segment_s: Optional[float]
    segments: Optional[List[SegmentationSpan]]


class _DynamicTemporalSegmentation(_DynamicTemporalOptions):
    mode: Literal["dynamic"]


class Segmentation(TypedDict, total=False):
    temporal: Optional[Union[_FixedTemporalSegmentation, _DynamicTemporalSegmentation]]


class _IngestOptional(TypedDict, total=False):
    asset_class: str
    project_id: str
    media_kind: MediaType
    media_type: MediaType
    metadata: MediaMetadata
    types: List[MediaSearchType]
    prefix: str
    transcript_only: bool
    segmentation: Segmentation


class UrlIngestRequest(_IngestOptional):
    source: Literal["url"]
    asset_id: str
    url: str


class S3IngestRequest(_IngestOptional):
    source: Literal["s3"]
    asset_id: str
    s3_key: str


class _FileIngestOptional(_IngestOptional, total=False):
    content_type: str


class FileIngestRequest(_FileIngestOptional):
    source: Literal["file"]
    asset_id: str
    file: IngestFile
    filename: str


IngestRequest = Union[UrlIngestRequest, S3IngestRequest, FileIngestRequest]


class ListAssetsParams(TypedDict, total=False):
    page: int
    limit: int
    metadata: Union[Dict[str, Any], str]


class _AskHistoryTurn(TypedDict):
    role: Literal["user", "assistant"]
    text: str


class _AskQuestion(TypedDict):
    question: str


class AskRequest(_AskQuestion, total=False):
    history: List[_AskHistoryTurn]
    asset_ids: List[str]
    group_ids: List[str]
    index: str
    project_id: str
    tags: List[str]
    metadata: Dict[str, Any]
    cameras: List[str]
    source_types: List[str]
    scope: str
    start_ms: int
    end_ms: int
    answer: Literal["auto", "always", "never"]
    limit: int
    stream: bool


class _AskMomentIdentity(TypedDict):
    id: str
    n: int
    start_ms: int
    end_ms: int


class _AskQuoteText(TypedDict):
    text: str


class _AskQuote(_AskQuoteText, total=False):
    speaker: str


class AskMoment(_AskMomentIdentity, total=False):
    asset_id: str
    document_id: str
    index: str
    project_id: str
    title: str
    group_id: str
    camera_id: str
    thumbnail_url: str
    playback_url: str
    quote: _AskQuote
    evidence: List[str]


class AskCoverage(TypedDict):
    mode: Literal["whole_video", "retrieved_moments"]
    exhaustive: bool
    transcript_cut: bool


class _AskAnswerStatus(TypedDict):
    status: Literal["ok", "off", "failed"]
    citations: List[str]


class _AskAnswer(_AskAnswerStatus, total=False):
    # left out when status is "off" or "failed".
    text: str


@dataclass
class AskResponse:
    intent: Literal["find", "answer"]
    answer: Optional[_AskAnswer]
    moments: List[AskMoment]
    coverage: AskCoverage

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "AskResponse":
        return cls(
            intent=d["intent"],
            answer=d["answer"],
            moments=d["moments"],
            coverage=d["coverage"],
        )


class _AskMomentsData(TypedDict):
    moments: List[AskMoment]


class _AskTextData(TypedDict):
    text: str


class _AskMomentsEvent(TypedDict):
    event: Literal["moments"]
    data: _AskMomentsData


class _AskTextEvent(TypedDict):
    event: Literal["text"]
    data: _AskTextData


class _AskDoneEvent(TypedDict):
    event: Literal["done"]
    data: AskResponse


AskStreamEvent = Union[_AskMomentsEvent, _AskTextEvent, _AskDoneEvent]


class SearchRequest(TypedDict, total=False):
    run_ids: List[str]
    query: str
    image_url: str
    image_b64: str
    types: List[MediaSearchType]
    asset_ids: List[str]
    asset_class: str
    project_id: str
    tags: List[str]
    metadata: Dict[str, Any]
    prefix: str
    scope: Literal["all"]
    threshold: float
    page: int
    limit: int
    refine: bool


class PollTaskOptions(TypedDict, total=False):
    interval_ms: int
    timeout_ms: int


@dataclass
class PageInfo:
    total: int
    page: int
    limit: int
    next_page_token: Optional[str] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "PageInfo":
        """build page metadata from the api response."""
        return cls(
            total=d["total"],
            page=d["page"],
            limit=d["limit"],
            next_page_token=d.get("next_page_token"),
        )


@dataclass
class Asset:
    asset_id: str
    media_type: MediaType
    source_type: AssetSourceType
    types: List[MediaSearchType]
    status: TaskStatus
    created_at: str
    updated_at: str
    asset_class: Optional[str] = None
    filename: Optional[str] = None
    project_id: Optional[str] = None
    metadata: Optional[MediaMetadata] = None
    duration_ms: Optional[int] = None
    thumbnail_url: Optional[str] = None
    thumbnail_status: Optional[str] = None
    playback_url: Optional[str] = None
    playback_expires_at: Optional[str] = None
    hls_url: Optional[str] = None
    hls_expires_at: Optional[str] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Asset":
        """build an asset from the canonical asset response."""
        return cls(
            asset_id=d["asset_id"],
            asset_class=d.get("asset_class"),
            filename=d.get("filename"),
            project_id=d.get("project_id"),
            media_type=cast(MediaType, d["media_type"]),
            source_type=cast(AssetSourceType, d["source_type"]),
            types=[cast(MediaSearchType, value) for value in d["types"]],
            status=cast(TaskStatus, d["status"]),
            metadata=d.get("metadata"),
            duration_ms=d.get("duration_ms"),
            thumbnail_url=d.get("thumbnail_url"),
            thumbnail_status=d.get("thumbnail_status"),
            playback_url=d.get("playback_url"),
            playback_expires_at=d.get("playback_expires_at"),
            hls_url=d.get("hls_url"),
            hls_expires_at=d.get("hls_expires_at"),
            created_at=d["created_at"],
            updated_at=d["updated_at"],
        )


@dataclass
class Task:
    task_id: str
    asset_id: str
    types: List[MediaSearchType]
    status: TaskStatus
    created_at: str
    asset_class: Optional[str] = None
    error: Optional[str] = None
    completed_at: Optional[str] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Task":
        """build a task from the canonical task response."""
        return cls(
            task_id=d["task_id"],
            asset_id=d["asset_id"],
            asset_class=d.get("asset_class"),
            types=[cast(MediaSearchType, value) for value in d["types"]],
            status=cast(TaskStatus, d["status"]),
            error=d.get("error"),
            created_at=d["created_at"],
            completed_at=d.get("completed_at"),
        )

    @property
    def is_terminal(self) -> bool:
        """return true once the task has reached a final state."""
        return self.status in ("ready", "failed")


@dataclass
class IngestResponse:
    asset_id: str
    task_id: str
    status: Literal["pending"]

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "IngestResponse":
        """build an ingest response from the api response."""
        return cls(
            asset_id=d["asset_id"],
            task_id=d["task_id"],
            status=cast(Literal["pending"], d["status"]),
        )


@dataclass
class SearchResult:
    document_id: str
    score: float
    start_ms: int
    end_ms: int
    match_type: MediaSearchType
    asset_id: Optional[str] = None
    asset_class: Optional[str] = None
    text: Optional[str] = None
    thumbnail_url: Optional[str] = None
    project_id: Optional[str] = None
    clip_url: Optional[str] = None
    run_id: Optional[str] = None
    playback_url: Optional[str] = None
    hls_url: Optional[str] = None
    index: Optional[str] = None
    model: Optional[str] = None
    refined: Optional[bool] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "SearchResult":
        """build one search result from the api response."""
        return cls(
            run_id=d.get("run_id"),
            document_id=d["document_id"],
            asset_id=d.get("asset_id"),
            asset_class=d.get("asset_class"),
            project_id=d.get("project_id"),
            score=d["score"],
            start_ms=d["start_ms"],
            end_ms=d["end_ms"],
            match_type=cast(MediaSearchType, d["match_type"]),
            text=d.get("text"),
            thumbnail_url=d.get("thumbnail_url"),
            clip_url=d.get("clip_url"),
            playback_url=d.get("playback_url"),
            hls_url=d.get("hls_url"),
            index=d.get("index"),
            model=d.get("model"),
            refined=d.get("refined"),
        )


@dataclass
class SearchResponse:
    search_query_id: str
    results: List[SearchResult]
    page_info: PageInfo

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "SearchResponse":
        """build a search response from the api response."""
        return cls(
            search_query_id=d["search_query_id"],
            results=[SearchResult.from_dict(item) for item in d.get("results", [])],
            page_info=PageInfo.from_dict(d["page_info"]),
        )


@dataclass
class AssetListResponse:
    items: List[Asset]
    page_info: PageInfo

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "AssetListResponse":
        """build a paginated asset list from the api response."""
        return cls(
            items=[Asset.from_dict(item) for item in d.get("items", [])],
            page_info=PageInfo.from_dict(d["page_info"]),
        )


@dataclass
class Prefix:
    prefix: str
    owned_by_caller: bool

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Prefix":
        """build a prefix item from the api response."""
        return cls(prefix=d["prefix"], owned_by_caller=d["owned_by_caller"])


@dataclass
class PrefixListResponse:
    items: List[Prefix]

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "PrefixListResponse":
        """build a prefix list from the api response."""
        return cls(items=[Prefix.from_dict(item) for item in d.get("items", [])])


# ---------------------------------------------------------------------------
# monitors
# ---------------------------------------------------------------------------


# text is required; the rest are optional
class _CreateMonitorRequired(TypedDict):
    text: str


class CreateMonitorRequest(_CreateMonitorRequired, total=False):
    slug: str
    project_id: str
    asset_class: str
    threshold: float


class UpdateMonitorRequest(TypedDict, total=False):
    text: str
    threshold: float
    enabled: bool
    asset_class: str


class ListMonitorEventsParams(TypedDict, total=False):
    matched_only: bool
    limit: int
    offset: int


@dataclass
class Monitor:
    id: str
    slug: str
    text: str
    threshold: float
    enabled: bool
    created_at: str
    updated_at: str
    project_id: Optional[str] = None
    asset_class: Optional[str] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "Monitor":
        """build a monitor from the api response."""
        return cls(
            id=d["id"],
            slug=d["slug"],
            text=d["text"],
            threshold=d["threshold"],
            enabled=d["enabled"],
            created_at=d["created_at"],
            updated_at=d["updated_at"],
            project_id=d.get("project_id"),
            asset_class=d.get("asset_class"),
        )


@dataclass
class MonitorEvent:
    id: str
    monitor_id: str
    document_id: str
    matched: bool
    webhook_sent: bool
    created_at: str
    asset_id: Optional[str] = None
    score: Optional[float] = None
    match_detail: Optional[Dict[str, Any]] = None

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "MonitorEvent":
        """build a monitor event from the api response."""
        return cls(
            id=d["id"],
            monitor_id=d["monitor_id"],
            document_id=d["document_id"],
            matched=d["matched"],
            webhook_sent=d["webhook_sent"],
            created_at=d["created_at"],
            asset_id=d.get("asset_id"),
            score=d.get("score"),
            match_detail=d.get("match_detail"),
        )


@dataclass
class MonitorListResponse:
    items: List[Monitor]
    total: int

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "MonitorListResponse":
        """build a paginated monitor list from the api response."""
        return cls(
            items=[Monitor.from_dict(item) for item in d.get("items", [])],
            total=d["total"],
        )


@dataclass
class MonitorEventListResponse:
    items: List[MonitorEvent]
    total: int

    @classmethod
    def from_dict(cls, d: Dict[str, Any]) -> "MonitorEventListResponse":
        """build a paginated monitor event list from the api response."""
        return cls(
            items=[MonitorEvent.from_dict(item) for item in d.get("items", [])],
            total=d["total"],
        )


@dataclass
class AlertHandle:
    """handle returned by the alert() convenience method."""

    monitor_id: str
    _stop: Callable[[], None]

    def stop(self) -> None:
        """stop polling and delete the monitor."""
        self._stop()


@dataclass
class AsyncAlertHandle:
    """handle returned by the asynchronous alert convenience method."""

    monitor_id: str
    _stop: Callable[[], Awaitable[None]]

    async def stop(self) -> None:
        """stop polling and await monitor deletion."""
        await self._stop()
