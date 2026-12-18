/**
 * all public types for the @ice-lab/media SDK.
 * mirrors the shapes returned by the ice lab media API.
 */

// ─── shared ──────────────────────────────────────────────────────────────────

export type MediaType = "video" | "audio";
export type SourceType = "url" | "s3" | "file";
export type AssetSourceType = SourceType | "upload" | "youtube" | "twitter";
export type StorageMode = "managed" | "external_readonly";
export type IngestLane = "fast" | "slow";
export type TaskStatus = "pending" | "indexing" | "ready" | "failed";
export type MediaSearchType = "video" | "audio" | "transcript";
export type SearchMatchType =
  MediaSearchType | "visual" | "conversation" | "text_in_video";

export type RequestOptions = {
  /** stable key for safe HTTP retries on metered endpoints like search */
  idempotencyKey?: string;
};

export type MediaMetadata = Record<string, string | number | boolean>;
export type IngestFile = Blob | ArrayBuffer | Uint8Array;

/** all covered spans when there are gaps. otherwise use searchable_until_ms from zero. */
type SearchableRanges = [start_ms: number, end_ms: number][];

/** a single asset in the library */
export type Asset = {
  asset_id: string;
  filename?: string;
  project_id?: string;
  asset_class?: string;
  media_type: MediaType;
  source_type: AssetSourceType;
  types: MediaSearchType[];
  status: TaskStatus;
  metadata?: MediaMetadata;
  duration_ms?: number;
  searchable_until_ms?: number | null;
  searchable_ranges_ms?: SearchableRanges;
  thumbnail_url?: string;
  thumbnail_status?: "pending" | "ready" | "not_applicable";
  playback_url?: string | null;
  playback_expires_at?: string | null;
  /** self-contained 1-hour signed HLS (`playlist.m3u8`) URL when ready */
  hls_url?: string;
  /** rfc 3339; when `hls_url` expires */
  hls_expires_at?: string;
  created_at: string;
  updated_at: string;
};

// ─── pagination ──────────────────────────────────────────────────────────────

export type PageInfo = {
  total: number;
  page: number;
  limit: number;
  next_page_token?: string;
};

// ─── storage connections ─────────────────────────────────────────────────────

/** read-only view of an org's connected external object-storage bucket */
export type StorageConnection = {
  id?: string;
  name?: string;
  auth_method?: string;
  provider: string;
  bucket: string;
  prefix?: string;
  region?: string;
  endpoint_url?: string;
  storage_mode: StorageMode;
  verified_at?: string;
};

export type StorageConnectionsResponse = {
  connections: StorageConnection[];
};

// ─── projects & indexes ──────────────────────────────────────────────────────

export type Project = {
  /** pass this as `project_id` when you ingest and search */
  id: string;
  org_id: string;
  name: string;
  slug: string;
  use_case: string | null;
  created_at: string;
  updated_at: string;
};

export type CreateProjectRequest = {
  name: string;
  /** made from `name` when left out */
  slug?: string;
  use_case?: string;
};

export type MediaIndex = {
  id: string;
  /** pass this as `index` when you ingest and search */
  name: string;
  model: string;
  segmentation: Record<string, unknown> | null;
  videos: number;
  /** bytes of those videos' originals, as uploaded */
  size_bytes: number;
  /** videos per model version that indexed them */
  videos_by_model: Record<string, number>;
  created_at: string;
  updated_at: string;
};

export type CreateIndexRequest = {
  name: string;
  /** defaults to the current model */
  model?: string;
  segmentation?: Record<string, unknown>;
};

export type RerankerOption = {
  value: string;
  label: string;
  description: string;
};

export type IndexListResponse = {
  indexes: MediaIndex[];
  current_model: string;
  models_available: string[];
  rerankers?: RerankerOption[];
};

// ─── ingest ──────────────────────────────────────────────────────────────────

export type SegmentationSpan = {
  start_ms: number;
  end_ms: number;
  phase?: string | null;
  start_reason?: string | null;
};

export type Segmentation = {
  temporal?:
    | { mode?: "fixed" | null; window_s?: number | null; stride_s?: number | null }
    | {
        mode: "dynamic";
        min_segment_s?: number | null;
        max_segment_s?: number | null;
        segments?: SegmentationSpan[] | null;
      }
    | null;
};

export type IngestBase = {
  /** customer-provided unique id for correlating this asset */
  asset_id: string;
  /** target index name (preferred alias for `asset_class`). */
  index?: string;
  /** logical group for this asset. search can be scoped to it. */
  asset_class?: string;
  media_kind?: MediaType;
  /** @deprecated use media_kind */
  media_type?: MediaType;
  project_id?: string;
  metadata?: MediaMetadata;
  /** optional classification tags (up to 32 short labels) */
  tags?: string[];
  /** defaults to "fast". the API currently rejects "slow" with slow_lane_unavailable. */
  lane?: IngestLane;
  /** synchronized multi-camera capture group id */
  group_id?: string;
  /** camera angle identifier within `group_id` */
  camera_id?: string;
  /** offset aligning local camera timestamps to canonical group time */
  clock_offset_ms?: number;
  /** domain provenance (`general`, `robot_teleop`, `human_ego`, `autonomous_rollout`, `simulation`) */
  source_type?: string;
  /** real-world asset timestamp. include an offset when known, e.g. 2026-06-05T14:30:00-07:00. */
  recorded_at?: string;
  /** weak client file modified time in unix milliseconds. */
  file_last_modified_ms?: number;
  types?: MediaSearchType[];
  /**
   * knowledge-bank namespace for prefix-scoped transcript indexing.
   * must be 1–128 chars, letters/numbers/hyphens/underscores only.
   * assets under the same prefix share an organization-scoped transcript index.
   */
  prefix?: string;
  /**
   * when true, skips video indexing and indexes transcripts only under `prefix`.
   * requires `prefix` to be set.
   */
  transcript_only?: boolean;
  /** overrides the index's default segmentation for this asset */
  segmentation?: Segmentation;
};

export type IngestRequest = IngestBase &
  (
    | {
        source: "url";
        url: string;
      }
    | {
        source: "s3";
        bucket_key: string;
        /** `"managed"` (default) or `"external_readonly"` for zero-copy connected bucket ingest */
        storage_mode?: StorageMode;
      }
    | {
        source: "s3";
        /** deprecated alias for `bucket_key` */
        s3_key: string;
        /** `"managed"` (default) or `"external_readonly"` for zero-copy connected bucket ingest */
        storage_mode?: StorageMode;
      }
    | {
        source: "file";
        file: IngestFile;
        filename: string;
        content_type?: string;
      }
  );

export type IngestResponse = {
  asset_id: string;
  task_id: string;
  status: TaskStatus;
  document_id?: string;
  job_id?: string;
};

// ─── tasks ───────────────────────────────────────────────────────────────────

export type Task = {
  task_id: string;
  asset_id: string;
  asset_class?: string;
  types: MediaSearchType[];
  status: TaskStatus;
  error?: string;
  created_at: string;
  completed_at?: string;
};

// ─── assets ──────────────────────────────────────────────────────────────────

export type MetadataScalar = string | number | boolean;

export type MetadataOps = {
  $eq?: MetadataScalar;
  $ne?: MetadataScalar;
  $in?: MetadataScalar[];
  $nin?: MetadataScalar[];
  $gt?: string | number;
  $gte?: string | number;
  $lt?: string | number;
  $lte?: string | number;
  $exists?: boolean;
};

export type MetadataPredicate = MetadataScalar | MetadataScalar[] | MetadataOps;

/** Case-sensitive key-value metadata filter (AND across keys). */
export type MetadataFilter = Record<string, MetadataPredicate>;

export type UpdateAssetRequest = {
  filename?: string;
  /** Flat key-value merge patch (`null` removes a key; scalar sets/overwrites). */
  metadata?: Record<string, MetadataScalar | null>;
  /** Replacement tag list (empty array clears tags). */
  tags?: string[];
};

export type ListAssetsParams = {
  page?: number;
  /** max 50 */
  limit?: number;
  project_id?: string;
  /** index name (alias for `asset_class`) */
  index?: string;
  asset_class?: string;
  /** optional key-value metadata filter (serialized as JSON query param). */
  metadata?: MetadataFilter;
};

export type AssetListResponse = {
  items: Asset[];
  page_info: PageInfo;
};

// ─── asset classes ───────────────────────────────────────────────────────────

export type ListAssetClassesParams = {
  /** project slug; omit to return classes across every project in the org. */
  project?: string;
};

export type ListAssetClassesResponse = {
  /** sorted alphabetically; case-sensitive match to stored asset_class. */
  asset_classes: string[];
};

// ─── ask    ──────────────────────────────────────────────────────────────────

export type AskRequest = {
  /** question or description, at most 4096 bytes. */
  question: string;
  history?: { role: "user" | "assistant"; text: string }[];
  asset_ids?: string[];
  group_ids?: string[];
  index?: string;
  project_id?: string;
  tags?: string[];
  /** optional case-sensitive key-value metadata filter. */
  metadata?: MetadataFilter;
  cameras?: string[];
  source_types?: string[];
  scope?: string;
  /** time bounds require exactly one asset ID. */
  start_ms?: number;
  end_ms?: number;
  answer?: "auto" | "always" | "never";
  limit?: number;
  stream?: boolean;
};

export type AskMoment = {
  id: string;
  /** the number the answer cites as `[n]`. */
  n: number;
  asset_id?: string;
  document_id?: string;
  index?: string;
  project_id?: string;
  title?: string;
  group_id?: string;
  camera_id?: string;
  start_ms: number;
  end_ms: number;
  thumbnail_url?: string;
  playback_url?: string;
  quote?: { speaker?: string; text: string };
  evidence?: string[];
};

export type AskCoverage = {
  mode: "whole_video" | "retrieved_moments";
  exhaustive: boolean;
  transcript_cut: boolean;
};

export type AskResponse = {
  intent: "find" | "answer";
  answer: {
    status: "ok" | "off" | "failed";
    /** left out when `status` is `off` or `failed`. */
    text?: string;
    citations: string[];
  } | null;
  moments: AskMoment[];
  coverage: AskCoverage;
};

export type AskStreamEvent =
  | { event: "moments"; data: { moments: AskMoment[] } }
  | { event: "text"; data: { text: string } }
  | { event: "done"; data: AskResponse };

// ─── search ──────────────────────────────────────────────────────────────────

export type SearchRequest = {
  run_ids?: string[];
  /** natural-language query. optional when `image_url`, `image_b64`, or `clip_ref` is set. */
  query?: string;
  types?: MediaSearchType[];
  asset_ids?: string[];
  project_id?: string;
  /** target index name (preferred alias for `asset_class`). */
  index?: string;
  asset_class?: string;
  /** set to `"all"` to search every asset, or `"demo"` for free curated demo footage. */
  scope?: "all" | "demo";
  /** minimum match score from 0.0 to 1.0. higher values return fewer, more confident results. default 0.5. */
  threshold?: number;
  page?: number;
  /** pagination cursor from `page_info.next_page_token` */
  page_token?: string;
  /** max 50 */
  limit?: number;
  /** optional asset tag filter */
  tags?: string[];
  /** optional case-sensitive key-value metadata filter (exact, array-OR, or operators). */
  metadata?: MetadataFilter;
  /**
   * when set, searches the transcript index for this prefix instead of the
   * video index. results include a `text` field with the matched transcript
   * segment. requires assets ingested with the same prefix.
   */
  prefix?: string;
  /** search by image: a url the API can fetch. combines with `query` when both are set. */
  image_url?: string;
  /** search by image: raw base64 bytes, no `data:` prefix. */
  image_b64?: string;
  /** search for moments like this clip of an indexed asset. */
  clip_ref?: SearchClipRef;
  /** thumbs up / down on earlier results; the API nudges the query toward the positives. */
  feedback?: SearchFeedback;
  /** "high" adds an opt-in rerank pass after retrieval. default "fast". */
  accuracy?: SearchAccuracy;
  /** explicit second-stage reranker (`"off"` or an available reranker from `GET /api/v1/indexes`, e.g. `"rr-v2"`). overrides `accuracy` when set. */
  reranker?: string;
  /** refine visual hit bounds for a text-only search that returns JSON */
  refine?: boolean;
  /** when true, the response carries a cited `grounded_answer`. */
  answer?: boolean;
  /**
   * when true, the API replies with server-sent events instead of JSON.
   * `search()` refuses it; use `searchStream()`.
   */
  stream?: boolean;
  /** keep the best hit per episode (robotics datasets) and cluster similar failures. */
  group_by_episode?: boolean;
  /** with `clip_ref`, leave out hits from the clip's own episode. */
  exclude_source_episode?: boolean;
  /** "lerobot_jsonl" shapes results as training-slice selections. default "json". */
  export_format?: SearchExportFormat;
};

export type SearchClipRef = {
  video_id: string;
  start_ms: number;
  end_ms: number;
  exclude_source_episode?: boolean;
};

export type SearchFeedback = {
  /** clip or document ids marked relevant */
  positive_ids?: string[];
  /** clip or document ids marked irrelevant */
  negative_ids?: string[];
};

export type SearchAccuracy = "fast" | "high";
export type SearchExportFormat = "json" | "lerobot_jsonl";

export type OcrBoundingBox = {
  text: string;
  x: number;
  y: number;
  width: number;
  height: number;
};

/** why a moment matched, matching `media::timeline_search::MatchProvenance`. */
export type SearchProvenance =
  | { source: "visual" }
  | { source: "speech"; snippet: string }
  | { source: "screen_text"; snippet: string; bboxes?: OcrBoundingBox[] }
  | { source: "telemetry"; signal: string };

export type SearchDeepLinks = {
  /** hls / playback url with `#t=` seek fragment */
  hls_seek_url: string;
  sprite_vtt_url?: string;
  foxglove_url?: string;
  rerun_url?: string;
};

/** one camera angle of a synchronized multi-camera capture returned on a search hit. */
export type SearchCameraView = {
  camera_id?: string | null;
  document_id: string;
  asset_id?: string;
  start_ms: number;
  end_ms: number;
  clock_offset_ms?: number;
  duration_ms?: number | null;
  playback_url?: string;
  /** self-contained 1-hour signed HLS (`playlist.m3u8`) URL for fast byte-range seeking */
  hls_url?: string;
  thumbnail_url?: string;
  score?: number;
};

/** a group of visually similar clips, matching `media::timeline_search::FailureCluster`. */
export type SearchCluster = {
  cluster_id: number;
  medoid_clip_id: string;
  member_clip_ids: string[];
  cohesion: number;
};

/** citation-verified grounded answer, matching `media::timeline_search::GroundedAnswer`. */
export type GroundedAnswer = {
  text: string;
  /** valid 1-based evidence numbers cited by the answer */
  citations: number[];
  /** evidence numbers stripped during verification */
  removed_citations: number[];
  /** timestamp citations that could not be resolved to evidence */
  unresolved_citations?: string[];
  /** true if a "why" answer cited a cause occurring after the event */
  cause_after_event: boolean;
};

/** one server-sent event from `searchStream`. `data` is parsed JSON when it parses. */
export type SearchStreamEvent = {
  event: string;
  data: unknown;
};

export type SearchResultText = SearchResult & {
  /** transcript segment text. only present on native prefix searches. */
  text: string;
};

export type SearchResult = {
  /** customer metadata attached to the video, when present. */
  metadata?: Record<string, unknown>;
  /** stable clip identifier (`{document_id}:{start_ms}:{end_ms}`) for clip-level feedback */
  clip_id?: string;
  run_id?: string;
  document_id: string;
  asset_id?: string;
  asset_class?: string;
  index?: string | null;
  index_id?: string;
  project_id?: string | null;
  score: number;
  start_ms: number;
  end_ms: number;
  match_type: SearchMatchType;
  /** set when refinement changed the hit bounds */
  refined?: boolean;
  text?: string;
  thumbnail_url?: string;
  playback_url?: string;
  /** self-contained 1-hour signed HLS (`playlist.m3u8`) URL for fast byte-range seeking */
  hls_url?: string;
  clip_url?: string;
  model?: string;
  provenance?: SearchProvenance[];
  deep_links?: SearchDeepLinks;
  /** synchronized camera views when the matched video belongs to a multi-cam capture group */
  views?: SearchCameraView[];
};

export type SearchProcessingProgress = {
  document_id: string;
  asset_id: string | null;
  project_id: string | null;
  index: string | null;
  index_id?: string;
  searchable_until_ms: number | null;
  searchable_ranges_ms?: SearchableRanges;
  duration_ms: number | null;
};

export type SearchResponse = {
  search_query_id: string;
  index?: string;
  results: SearchResult[];
  page_info: PageInfo;
  took_ms?: number;
  /** 0.0–1.0 scrubber heatbar for single-video matched-filter search */
  heatbar?: number[];
  /** present when `group_by_episode` was set */
  clusters?: SearchCluster[];
  /** present when `answer` was set and an answer could be grounded */
  grounded_answer?: GroundedAnswer;
  /** newline-delimited LeRobot slice records when `export_format` is `"lerobot_jsonl"` */
  export_jsonl?: string;
  /** assets in the search scope that are still indexing */
  processing?: SearchProcessingProgress[];
  /** legacy non-commercial models skipped during commercial search that need reindexing */
  legacy_reindex_required?: string[];
};

// ─── prefixes ────────────────────────────────────────────────────────────────

export type Prefix = {
  /** the prefix name */
  prefix: string;
  /** true when this prefix was created by the calling api key */
  owned_by_caller: boolean;
};

export type PrefixListResponse = {
  items: Prefix[];
};

// ─── poll ────────────────────────────────────────────────────────────────────

export type PollTaskOptions = {
  /** how long to wait between polls, in ms. default 1500 */
  intervalMs?: number;
  /** max total wait time in ms. default 120_000 (2 min) */
  timeoutMs?: number;
};

// ─── clips ───────────────────────────────────────────────────────────────────

export type ClipLayout = "single" | "bundle" | "grid";

export type CreateClipRequest = {
  /** target visual asset id; optional when `group_id` is supplied */
  asset_id?: string;
  /** synchronized multi-camera capture group id */
  group_id?: string;
  /** optional subset of `camera_id` values to include in a multi-camera cut */
  cameras?: string[];
  /** `"single"` (default), `"bundle"` (one MP4 per camera), or `"grid"` (composite) */
  layout?: ClipLayout;
  project_id?: string;
  /** index name (alias for `asset_class`) */
  index?: string;
  asset_class?: string;
  /** clip start offset in milliseconds */
  start_ms: number;
  /** clip end offset in milliseconds (max 5 minutes / 300 000 ms) */
  end_ms: number;
};

export type SyncedClipItem = {
  asset_id: string;
  document_id: string;
  camera_id?: string;
  clip_url: string;
  start_ms: number;
  end_ms: number;
  size_bytes: number;
};

export type ClipResponse = {
  /** signed MP4 URL valid until expires_at (never send Authorization headers to it) */
  clip_url: string;
  expires_at: string;
  start_ms: number;
  end_ms: number;
  asset_id: string;
  content_type: string;
  size_bytes: number;
  group_id?: string;
  layout?: ClipLayout;
  clips?: SyncedClipItem[];
};

// ─── monitors ───────────────────────────────────────────────────────────────

export type Monitor = {
  id: string;
  slug: string;
  text: string;
  project_id?: string;
  asset_class?: string;
  threshold: number;
  enabled: boolean;
  created_at: string;
  updated_at: string;
};

export type MonitorListResponse = {
  items: Monitor[];
  total: number;
};

export type CreateMonitorRequest = {
  text: string;
  slug?: string;
  project_id?: string;
  /** target index name (preferred alias for `asset_class`) */
  index?: string;
  asset_class?: string;
  /** minimum match score 0.0–1.0; default 0.7 server-side */
  threshold?: number;
};

export type UpdateMonitorRequest = {
  text?: string;
  threshold?: number;
  enabled?: boolean;
  /** target index name (preferred alias for `asset_class`) */
  index?: string;
  asset_class?: string;
};

export type MonitorTriageMoment = {
  clip_id: string;
  start_ms: number;
  end_ms: number;
  score: number;
  thumbnail_url?: string | null;
  inspect_path?: string;
};

export type MonitorMatchDetail = {
  start_ms?: number;
  end_ms?: number;
  match_type?: SearchMatchType;
  triage?: {
    monitor_slug: string;
    query: string;
    asset_id: string | null;
    document_id: string;
    match_count: number;
    top_score: number;
    moments: MonitorTriageMoment[];
  };
  [key: string]: unknown;
};

export type MonitorEvent = {
  id: string;
  monitor_id: string;
  document_id: string;
  asset_id?: string | null;
  matched: boolean;
  score?: number | null;
  webhook_sent: boolean;
  match_detail?: MonitorMatchDetail | null;
  created_at: string;
};

export type MonitorEventListResponse = {
  items: MonitorEvent[];
  total: number;
};

export type ListMonitorEventsParams = {
  matched_only?: boolean;
  /** max 100 */
  limit?: number;
  offset?: number;
};

export type AlertOptions = {
  slug?: string;
  project_id?: string;
  asset_class?: string;
  /** minimum match score 0.0–1.0; default 0.7 */
  threshold?: number;
  /** ms between event polls; default 5000 */
  interval_ms?: number;
};

export type AlertHandle = {
  monitor_id: string;
  stop: () => Promise<void>;
};

// ─── error ───────────────────────────────────────────────────────────────────

/** all known API error codes */
export type ApiErrorCode =
  | "bucket_not_connected"
  | "storage_connection_mismatch"
  | "invalid_bucket_key"
  | "s3_access_denied"
  | "s3_key_not_found"
  | "clip_source_unavailable"
  | "clip_export_disallowed"
  | "duplicate_monitor"
  | "unsupported_format"
  | "file_too_large"
  | "provider_unavailable"
  | "service_unavailable"
  | "unauthorized"
  | "not_found"
  | "rate_limited"
  // catch-all for future codes the server may return
  | (string & {});

export type ApiErrorBody = {
  error: {
    code: ApiErrorCode;
    message: string;
  };
};
