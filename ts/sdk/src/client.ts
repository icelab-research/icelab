import {
  IceLabMediaError,
  IceLabMediaPollTimeoutError,
  IceLabMediaRequestTimeoutError,
} from "./errors.js";
import type {
  AlertHandle,
  AlertOptions,
  ApiErrorBody,
  AskRequest,
  AskResponse,
  AskStreamEvent,
  Asset,
  AssetListResponse,
  ClipResponse,
  CreateClipRequest,
  CreateIndexRequest,
  CreateMonitorRequest,
  CreateProjectRequest,
  IndexListResponse,
  MediaIndex,
  Project,
  IngestRequest,
  IngestResponse,
  ListAssetClassesParams,
  ListAssetClassesResponse,
  ListAssetsParams,
  ListMonitorEventsParams,
  Monitor,
  MonitorEvent,
  MonitorEventListResponse,
  MonitorListResponse,
  PollTaskOptions,
  PrefixListResponse,
  RequestOptions,
  SearchRequest,
  SearchResponse,
  SearchStreamEvent,
  StorageConnectionsResponse,
  Task,
  TaskStatus,
  UpdateAssetRequest,
  UpdateMonitorRequest,
} from "./types.js";

/** sleep utility used by pollTask */
const sleep = (ms: number): Promise<void> =>
  new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Build a URL query string from an object by encoding defined values.
 *
 * @param params - Object whose string/number/boolean values will be URL-encoded; properties with `undefined` are omitted
 * @returns A query string beginning with `?` containing the encoded key/value pairs, or an empty string if no defined parameters exist
 */
function toQueryString(
  params: Record<string, string | number | boolean | undefined>,
): string {
  const entries = Object.entries(params).filter(([, v]) => v !== undefined) as [
    string,
    string | number | boolean,
  ][];
  if (entries.length === 0) return "";
  return (
    "?" +
    new URLSearchParams(
      entries.map(([k, v]) => [k, String(v)] as [string, string]),
    )
  );
}

function toUploadBlob(
  file: Blob | ArrayBuffer | Uint8Array,
  contentType?: string,
): Blob {
  if (file instanceof Blob) return file;

  const bytes =
    file instanceof ArrayBuffer
      ? file
      : (() => {
          const copy = new Uint8Array(file.byteLength);
          copy.set(file);
          return copy.buffer;
        })();

  return contentType !== undefined
    ? new Blob([bytes], { type: contentType })
    : new Blob([bytes]);
}

const SESSION_UPLOAD_CONCURRENCY = 4;
const MULTIPART_FALLBACK_THRESHOLD = 5 * 1024 * 1024;

type SessionPartUrl = { part_number: number; url: string };
const ASK_PATH = "/api/v1/ask";

type ExistingAssetResp = { document_id: string; job_id: string; status: TaskStatus };
type CreateSessionResp = {
  session_id: string;
  asset_id: string;
  parts: SessionPartUrl[];
  chunk_size_bytes: number;
  multipart?: boolean;
  existing?: ExistingAssetResp;
  expires_at: string;
};
type CompleteSessionResp = { document_id: string; job_id: string; status?: TaskStatus };

function mintIdempotencyKey(): string {
  return typeof crypto !== "undefined" && typeof crypto.randomUUID === "function"
    ? crypto.randomUUID()
    : `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

async function mapConcurrent<T, R>(
  items: T[],
  limit: number,
  worker: (item: T, signal: AbortSignal) => Promise<R>,
): Promise<R[]> {
  const results: R[] = new Array(items.length);
  const abort = new AbortController();
  let cursor = 0;
  let firstError: unknown;
  let hasError = false;
  const runners = Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (!abort.signal.aborted && cursor < items.length) {
      const idx = cursor++;
      try {
        results[idx] = await worker(items[idx]!, abort.signal);
      } catch (err) {
        if (!hasError) {
          hasError = true;
          firstError = err;
          abort.abort();
        }
        return;
      }
    }
  });
  await Promise.allSettled(runners);
  if (hasError) throw firstError;
  return results;
}

// serde treats the two spellings as one field and rejects duplicate keys.
function singleIndex<T extends { index?: string; asset_class?: string }>(req: T): T {
  if (req.index === undefined || req.asset_class === undefined) return req;
  if (req.index !== req.asset_class) {
    throw new TypeError("index and asset_class must match when both are supplied");
  }
  return { ...req, asset_class: undefined };
}

function requestHeaders({ idempotencyKey }: RequestOptions): Record<string, string> {
  return idempotencyKey ? { "Idempotency-Key": idempotencyKey } : {};
}

/** turns an error response body into the SDK's public error type. */
function toApiError(json: unknown, status: number): IceLabMediaError {
  const errBody = json as ApiErrorBody | undefined;
  return new IceLabMediaError(
    errBody?.error?.code ?? "provider_unavailable",
    errBody?.error?.message ?? `request failed with status ${status}`,
    status,
  );
}

/**
 * reads a `text/event-stream` body per the html spec: events end at a blank
 * line, `data:` lines join with newlines, `:` lines are comments. lines end
 * in \n or \r\n; a bare \r is not treated as a line end. an event cut off by
 * EOF before its blank line is discarded rather than emitted as partial data.
 */
async function* parseServerSentEvents(
  body: ReadableStream<Uint8Array>,
): AsyncGenerator<SearchStreamEvent> {
  const decoder = new TextDecoder();
  const reader = body.getReader();
  let buffer = "";
  let event = "message";
  let data: string[] = [];
  let finished = false;

  const flush = (): SearchStreamEvent | undefined => {
    if (data.length === 0) {
      event = "message";
      return undefined;
    }
    const text = data.join("\n");
    let parsed: unknown = text;
    try {
      parsed = JSON.parse(text);
    } catch {
      // plain-text data stays a string
    }
    const out = { event, data: parsed };
    event = "message";
    data = [];
    return out;
  };

  const take = function* (line: string): Generator<SearchStreamEvent> {
    if (line === "") {
      const out = flush();
      if (out !== undefined) yield out;
      return;
    }
    if (line.startsWith(":")) return;
    const colon = line.indexOf(":");
    const field = colon === -1 ? line : line.slice(0, colon);
    let value = colon === -1 ? "" : line.slice(colon + 1);
    if (value.startsWith(" ")) value = value.slice(1);
    if (field === "event") event = value;
    else if (field === "data") data.push(value);
  };

  try {
    while (true) {
      const { done, value } = await reader.read();
      buffer += decoder.decode(value, { stream: !done });
      // split on \n only and trim a trailing \r, so a \r\n torn across
      // two chunks never reads as an extra blank line.
      const lines = buffer.split("\n");
      buffer = done ? "" : (lines.pop() ?? "");
      for (const line of lines) yield* take(line.replace(/\r$/, ""));
      if (done) {
        finished = true;
        break;
      }
    }
  } finally {
    if (!finished) {
      await reader.cancel().catch(() => {});
    }
    reader.releaseLock();
  }
}

/**
 * settles with `promise`, or rejects with the signal's reason as soon as it
 * aborts, so a read stuck on a silent connection can still be interrupted.
 */
function untilAborted<T>(promise: Promise<T>, signal: AbortSignal): Promise<T> {
  // whoever loses the race may still reject later; never leave that unhandled.
  promise.catch(() => {});
  if (signal.aborted) return Promise.reject(signal.reason);
  return new Promise<T>((resolve, reject) => {
    const onAbort = () => reject(signal.reason);
    signal.addEventListener("abort", onAbort, { once: true });
    promise.then(
      (value) => {
        signal.removeEventListener("abort", onAbort);
        resolve(value);
      },
      (err: unknown) => {
        signal.removeEventListener("abort", onAbort);
        reject(err);
      },
    );
  });
}

const DEFAULT_BASE_URL = "https://api.icelab.sh";

/** the server takes one wake a minute; sending more only burns the org's budget. */
const WARM_COOLDOWN_MS = 60_000;

// reads ICELAB_BASE_URL from the environment when available (node / edge runtimes).
// falls back to the production URL so browser bundles work without any config.
function resolveBaseUrl(explicit?: string): string {
  if (explicit) return explicit;
  if (typeof process !== "undefined" && process.env?.ICELAB_BASE_URL) {
    return process.env.ICELAB_BASE_URL;
  }
  return DEFAULT_BASE_URL;
}

export type IceLabMediaOptions = {
  /** base URL of the media API. defaults to ICELAB_BASE_URL env var, then "https://api.icelab.sh". */
  baseUrl?: string;
  /** API key sent as a bearer token */
  apiKey: string;
  /** Optional reported user for this client. Never used for authorization. */
  user?: { id?: string; name?: string; email?: string };
  /** per-request fetch timeout in ms; defaults to 30 000 */
  timeoutMs?: number;
};

/**
 * SDK client for the ice lab media API.
 *
 * @example
 * ```ts
 * const client = new IceLabMedia({
 *   apiKey: process.env.ICELAB_API_KEY!,
 * });
 * ```
 */
export class IceLabMedia {
  private readonly baseUrl: string;
  private readonly headers: Record<string, string>;
  private readonly timeoutMs: number;

  private readonly started = performance.now();
  private readonly identity: string;
  private lastWarmAt = Number.NEGATIVE_INFINITY; // performance.now() clock

  constructor({ baseUrl, apiKey, user, timeoutMs = 30_000 }: IceLabMediaOptions) {
    // strip trailing slash so every path concat is predictable
    this.baseUrl = resolveBaseUrl(baseUrl).replace(/\/$/, "");
    const identity = new URLSearchParams();
    if (user?.id) identity.set("id", user.id);
    if (user?.name) identity.set("name", user.name);
    if (user?.email) identity.set("email", user.email);
    this.identity = identity.toString();
    this.headers = {
      Authorization: `Bearer ${apiKey}`,
      "X-IceLab-Client": typeof navigator === "undefined"
        ? "sdk-typescript"
        : `sdk-typescript;cpus=${navigator.hardwareConcurrency || 0}`,
    };
    this.timeoutMs = timeoutMs;
  }

  // ─── internal request helper ───────────────────────────────────────────────

  /**
   * executes a fetch and unwraps the JSON body.
   * throws IceLabMediaError on any non-2xx status.
   *
   * returns `null` for 204 No Content responses.
   */
  private async request<T>(
    method: string,
    path: string,
    body?: unknown,
    initBody?: BodyInit,
    headers: Record<string, string> = {},
  ): Promise<T> {
    const res = await this.send(method, path, body, initBody, headers);

    // 204 — no body to parse
    if (res.status === 204) {
      return null as T;
    }

    // attempt to parse JSON regardless of status so we get the error payload
    let json: unknown;
    try {
      json = await res.json();
    } catch {
      // non-JSON body on an error status
      throw new IceLabMediaError(
        "provider_unavailable",
        `unexpected non-JSON response from server (HTTP ${res.status})`,
        res.status,
      );
    }

    if (!res.ok) {
      throw toApiError(json, res.status);
    }

    return json as T;
  }

  /**
   * executes a fetch with the client's auth and timeout. the timeout covers
   * the wait for response headers, not reading the body.
   */
  private async send(
    method: string,
    path: string,
    body?: unknown,
    initBody?: BodyInit,
    headers: Record<string, string> = {},
    abort?: AbortSignal,
  ): Promise<Response> {
    const url = `${this.baseUrl}${path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    // an outside signal keeps cancelling the body after the headers arrive,
    // which the header timer above does not.
    if (abort) {
      if (abort.aborted) controller.abort(abort.reason);
      else abort.addEventListener("abort", () => controller.abort(abort.reason), { once: true });
    }
    const now = new Date();
    const context = new URLSearchParams(this.identity.length <= 2048 ? this.identity : "");
    context.set("sent_ms", String(now.getTime()));
    context.set("mono_ms", String(Math.floor(performance.now() - this.started)));
    context.set("offset_min", String(-now.getTimezoneOffset()));
    headers = { ...headers, "X-IceLab-Context": context.toString() };
    const init: RequestInit = {
      redirect: "error",
      method,
      headers: {
        ...this.headers,
        ...headers,
      },
      signal: controller.signal,
    };

    if (initBody !== undefined) {
      init.body = initBody;
    } else if (body !== undefined) {
      init.headers = {
        ...this.headers,
        "Content-Type": "application/json",
        ...headers,
      };
      init.body = JSON.stringify(body);
    }

    try {
      return await fetch(url, init);
    } catch (err) {
      if (abort?.aborted) throw abort.reason;
      if (err instanceof Error && err.name === "AbortError") {
        throw new IceLabMediaRequestTimeoutError(this.timeoutMs);
      }
      throw err;
    } finally {
      clearTimeout(timer);
    }
  }

  // ─── public methods ────────────────────────────────────────────────────────

  /**
   * list connected external object-storage buckets for the organization.
   * never returns credentials; use this to verify `storage_mode: "external_readonly"`
   * support before ingesting S3 keys.
   *
   * @example
   * ```ts
   * const { connections } = await client.listStorageConnections();
   * ```
   */
  async listStorageConnections(): Promise<StorageConnectionsResponse> {
    return this.request<StorageConnectionsResponse>(
      "GET",
      "/api/v1/storage/connections",
    );
  }

  async listProjects(): Promise<Project[]> {
    return this.request<Project[]>("GET", "/api/v1/projects");
  }

  async createProject(req: CreateProjectRequest): Promise<Project> {
    return this.request<Project>("POST", "/api/v1/projects", req);
  }

  async listIndexes(): Promise<IndexListResponse> {
    return this.request<IndexListResponse>("GET", "/api/v1/indexes");
  }

  /** throws `IceLabMediaError` with code `index_exists` when the name is taken. */
  async createIndex(req: CreateIndexRequest): Promise<MediaIndex> {
    return this.request<MediaIndex>("POST", "/api/v1/indexes", req);
  }

  /**
   * submit a media file for ingestion from a URL, S3 key, or file upload.
   * returns immediately with a task_id you can poll with `getTask` or `pollTask`.
   *
   * @example
   * ```ts
   * const { task_id } = await client.ingest({
   *   source: "url",
   *   asset_id: "customer-video-123",
   *   asset_class: "customer_456",
   *   url: "https://example.com/clip.mp4",
   *   metadata: { title: "demo clip" },
   *   types: ["video", "transcript"],
   * });
   * ```
   */
  async ingest(req: IngestRequest): Promise<IngestResponse> {
    req = singleIndex(req);
    if (req.source === "file") {
      // direct presigned upload via /api/v1/ingest/sessions streams straight to
      // object storage and preserves recorded_at + file_last_modified_ms. fall
      // back to multipart /api/v1/ingest only for legacy prefix/transcript_only/metadata fields.
      const needsLegacyMultipart =
        req.prefix !== undefined ||
        req.transcript_only !== undefined ||
        req.metadata !== undefined;
      if (!needsLegacyMultipart) {
        return this.ingestFileViaSession(req);
      }

      const form = new FormData();
      const file = toUploadBlob(req.file, req.content_type);

      form.append("source", req.source);
      form.append("asset_id", req.asset_id);
      form.append("file", file, req.filename);
      const assetClass = req.asset_class ?? req.index;
      if (assetClass !== undefined) {
        form.append("asset_class", assetClass);
      }
      if (req.project_id !== undefined) {
        form.append("project_id", req.project_id);
      }
      const mediaKind = req.media_kind ?? req.media_type;
      if (mediaKind !== undefined) form.append("media_kind", mediaKind);
      if (req.content_type !== undefined) {
        form.append("content_type", req.content_type);
      }
      if (req.metadata !== undefined) {
        form.append("metadata", JSON.stringify(req.metadata));
      }
      if (req.segmentation !== undefined) {
        form.append("segmentation", JSON.stringify(req.segmentation));
      }
      if (req.recorded_at !== undefined) {
        form.append("recorded_at", req.recorded_at);
      }
      if (req.file_last_modified_ms !== undefined) {
        form.append("file_last_modified_ms", String(req.file_last_modified_ms));
      }
      if (req.types !== undefined)
        form.append("types", JSON.stringify(req.types));
      if (req.tags !== undefined) form.append("tags", JSON.stringify(req.tags));
      for (const field of ["lane", "group_id", "camera_id", "clock_offset_ms", "source_type"] as const) {
        if (req[field] !== undefined) form.append(field, String(req[field]));
      }
      if (req.prefix !== undefined) form.append("prefix", req.prefix);
      if (req.transcript_only !== undefined)
        form.append("transcript_only", String(req.transcript_only));

      return this.request<IngestResponse>(
        "POST",
        "/api/v1/ingest",
        undefined,
        form,
      );
    }

    if (req.source === "s3") {
      const { media_type: legacyMediaType, ...rest } = req;
      const bucketKey = "bucket_key" in req ? req.bucket_key : req.s3_key;
      const payload: Record<string, unknown> = {
        ...rest,
        bucket_key: bucketKey,
        media_kind: req.media_kind ?? legacyMediaType,
      };
      delete payload.s3_key;
      return this.request<IngestResponse>("POST", "/api/v1/ingest", payload);
    }

    const { media_type: legacyMediaType, ...body } = req;
    return this.request<IngestResponse>("POST", "/api/v1/ingest", {
      ...body,
      media_kind: req.media_kind ?? legacyMediaType,
    });
  }

  private async putPartWithTimeout(
    url: string,
    init: RequestInit,
    batchSignal: AbortSignal,
  ): Promise<Response> {
    const controller = new AbortController();
    let timedOut = false;
    const onBatchAbort = () => controller.abort();
    if (batchSignal.aborted) {
      controller.abort();
    } else {
      batchSignal.addEventListener("abort", onBatchAbort, { once: true });
    }
    const timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, this.timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } catch (err) {
      if (timedOut) {
        throw new IceLabMediaRequestTimeoutError(this.timeoutMs);
      }
      throw err;
    } finally {
      clearTimeout(timer);
      batchSignal.removeEventListener("abort", onBatchAbort);
    }
  }

  private async ingestFileViaSession(
    req: Extract<IngestRequest, { source: "file" }>,
  ): Promise<IngestResponse> {
    const file = toUploadBlob(req.file, req.content_type);
    const contentType = req.content_type ?? (file.type || "application/octet-stream");
    const mediaKind = req.media_kind ?? req.media_type;
    const startKey = mintIdempotencyKey();
    const session = await this.request<CreateSessionResp>(
      "POST",
      "/api/v1/ingest/sessions",
      {
        project_id: req.project_id,
        asset_class: req.asset_class ?? req.index,
        asset_id: req.asset_id,
        filename: req.filename,
        size_bytes: file.size,
        content_type: contentType,
        media_kind: mediaKind,
        tags: req.tags,
        lane: req.lane,
        group_id: req.group_id,
        camera_id: req.camera_id,
        clock_offset_ms: req.clock_offset_ms,
        source_type: req.source_type,
        reuse_existing: true,
        recorded_at: req.recorded_at,
        file_last_modified_ms: req.file_last_modified_ms,
        segmentation: req.segmentation,
      },
      undefined,
      { "Idempotency-Key": startKey },
    );

    if (session.existing) {
      return {
        asset_id: session.asset_id,
        task_id: session.existing.job_id,
        status: session.existing.status,
      };
    }

    const isMultipart =
      session.multipart ??
      (session.parts.length > 1 || file.size >= MULTIPART_FALLBACK_THRESHOLD);
    const chunkSize = session.chunk_size_bytes || MULTIPART_FALLBACK_THRESHOLD;

    let completedParts: { part_number: number; etag: string }[];
    try {
      completedParts = await mapConcurrent(
        session.parts,
        SESSION_UPLOAD_CONCURRENCY,
        async (part, batchSignal) => {
          const start = (part.part_number - 1) * chunkSize;
          const chunk = file.slice(start, Math.min(start + chunkSize, file.size));
          let url = part.url;
          for (let attempt = 0; attempt < 2; attempt++) {
            const putInit: RequestInit = isMultipart
              ? { method: "PUT", body: chunk }
              : { method: "PUT", body: chunk, headers: { "Content-Type": contentType } };
            const putRes = await this.putPartWithTimeout(url, putInit, batchSignal);
            if (putRes.ok) {
              const etag = (putRes.headers.get("etag") ?? "").replace(/^"|"$/g, "");
              if (isMultipart && !etag) {
                throw new IceLabMediaError(
                  "upload_etag_missing",
                  `storage accepted part ${part.part_number} without an ETag header`,
                  putRes.status,
                );
              }
              return { part_number: part.part_number, etag };
            }
            if (putRes.status === 403 && attempt === 0) {
              const refreshed = await this.request<{ parts: SessionPartUrl[] }>(
                "POST",
                `/api/v1/ingest/sessions/${encodeURIComponent(session.session_id)}/parts`,
                { part_numbers: [part.part_number] },
              );
              const nextUrl = refreshed.parts.find(
                (p) => p.part_number === part.part_number,
              )?.url;
              if (nextUrl) {
                url = nextUrl;
                continue;
              }
            }
            throw new IceLabMediaError(
              "upload_part_failed",
              `upload part ${part.part_number} failed with HTTP ${putRes.status}`,
              putRes.status,
            );
          }
          throw new IceLabMediaError(
            "upload_part_failed",
            `upload part ${part.part_number} failed`,
            500,
          );
        },
      );
    } catch (err) {
      await this.request(
        "DELETE",
        `/api/v1/ingest/sessions/${encodeURIComponent(session.session_id)}`,
      ).catch(() => {});
      throw err;
    }

    completedParts.sort((a, b) => a.part_number - b.part_number);
    const done = await this.request<CompleteSessionResp>(
      "POST",
      `/api/v1/ingest/sessions/${encodeURIComponent(session.session_id)}/complete`,
      { parts: isMultipart ? completedParts : [] },
      undefined,
      { "Idempotency-Key": mintIdempotencyKey() },
    );

    return {
      asset_id: session.asset_id,
      task_id: done.job_id,
      status: done.status ?? "pending",
    };
  }

  /**
   * fetch the current state of an ingestion task.
   *
   * @example
   * ```ts
   * const task = await client.getTask("task_abc123");
   * console.log(task.status); // "pending" | "indexing" | "ready" | "failed"
   * ```
   */
  async getTask(taskId: string): Promise<Task> {
    return this.request<Task>(
      "GET",
      `/api/v1/tasks/${encodeURIComponent(taskId)}`,
    );
  }

  /**
   * list all assets in the library, paginated.
   *
   * @example
   * ```ts
   * const { items, page_info } = await client.listAssets({ page: 1, limit: 20 });
   * ```
   */
  async listAssets(params: ListAssetsParams = {}): Promise<AssetListResponse> {
    const { metadata, ...rest } = singleIndex(params);
    const qs = toQueryString({
      ...rest,
      ...(metadata && Object.keys(metadata).length > 0
        ? { metadata: JSON.stringify(metadata) }
        : {}),
    });
    return this.request<AssetListResponse>("GET", `/api/v1/assets${qs}`);
  }

  /**
   * list distinct `asset_class` values the org has used. powers
   * autocomplete UX in dashboards / cli tooling so customers don't
   * mistype an existing class.
   *
   * @example
   * ```ts
   * const { asset_classes } = await client.listAssetClasses({ project: "default" });
   * ```
   */
  async listAssetClasses(
    params: ListAssetClassesParams = {},
  ): Promise<ListAssetClassesResponse> {
    const qs = toQueryString(params);
    return this.request<ListAssetClassesResponse>(
      "GET",
      `/api/v1/asset-classes${qs}`,
    );
  }

  /**
   * list native-pipeline prefixes the org has used.
   * `owned_by_caller` is true when the prefix was created by this API key.
   *
   * @example
   * ```ts
   * const { items } = await client.listPrefixes();
   * ```
   */
  async listPrefixes(): Promise<PrefixListResponse> {
    return this.request<PrefixListResponse>("GET", "/api/v1/prefixes");
  }

  /**
   * fetch a single asset by asset_id.
   *
   * @example
   * ```ts
   * const asset = await client.getAsset("customer-video-123");
   * ```
   */
  async getAsset(assetId: string): Promise<Asset> {
    return this.request<Asset>(
      "GET",
      `/api/v1/assets/${encodeURIComponent(assetId)}`,
    );
  }

  /**
   * update an asset's filename, key-value metadata (merge patch; `null` removes a key), or tags.
   */
  async updateAsset(
    assetId: string,
    body: UpdateAssetRequest,
    params?: { index?: string; asset_class?: string; project_id?: string },
  ): Promise<Asset> {
    const qs = params ? toQueryString(singleIndex(params)) : "";
    return this.request<Asset>(
      "PATCH",
      `/api/v1/assets/${encodeURIComponent(assetId)}${qs}`,
      body,
    );
  }

  /**
   * delete an asset. the backend performs a soft delete — the record is
   * retained but excluded from list results.
   * resolves void on success (HTTP 204).
   *
   * @example
   * ```ts
   * await client.deleteAsset("customer-video-123");
   * ```
   */
  async deleteAsset(assetId: string): Promise<void> {
    return this.request<void>(
      "DELETE",
      `/api/v1/assets/${encodeURIComponent(assetId)}`,
    );
  }

  /**
   * run a semantic search across indexed media.
   *
   * @example
   * ```ts
   * const { results } = await client.search({
   *   query: "someone mentions the product roadmap",
   *   asset_class: "customer_456",
   *   types: ["transcript"],
   *   threshold: 0.7,
   * });
   * ```
   */
  async search(
    req: SearchRequest,
    opts: RequestOptions = {},
  ): Promise<SearchResponse> {
    if (req.stream === true) {
      throw new TypeError("search() returns JSON; use searchStream() for stream: true");
    }
    return this.request<SearchResponse>(
      "POST",
      "/api/v1/search",
      singleIndex(req),
      undefined,
      requestHeaders(opts),
    );
  }

  /**
   * run a search with `stream: true` and yield its server-sent events as they
   * arrive: fast retrieval hits first, then any rerank or answer events the
   * request opted into.
   *
   * @example
   * ```ts
   * for await (const { event, data } of client.searchStream({
   *   query: "gripper drops the cup",
   *   accuracy: "high",
   *   answer: true,
   * })) {
   *   console.log(event, data);
   * }
   * ```
   */
  async *searchStream(
    req: Omit<SearchRequest, "stream" | "export_format"> & {
      export_format?: "json";
    },
    opts: RequestOptions = {},
  ): AsyncGenerator<SearchStreamEvent> {
    if ((req as SearchRequest).export_format === "lerobot_jsonl") {
      throw new TypeError(
        'searchStream() does not emit export_jsonl; use search() for export_format: "lerobot_jsonl"',
      );
    }
    yield* this.postEvents("/api/v1/search", singleIndex(req), opts);
  }

  /** ask for matching moments, a cited answer when requested, and coverage. */
  async ask(req: AskRequest): Promise<AskResponse> {
    if (req.stream === true) {
      throw new TypeError("ask() returns JSON; use askStream() for stream: true");
    }
    return this.request<AskResponse>("POST", ASK_PATH, req);
  }

  /**
   * yield matching moments, draft answer text, and the final response. the
   * checked answer is in `done`; a stream that ends without it throws.
   */
  async *askStream(req: Omit<AskRequest, "stream">): AsyncGenerator<AskStreamEvent> {
    for await (const message of this.postEvents(ASK_PATH, req)) {
      if (message.event === "moments" || message.event === "text" || message.event === "done") {
        yield message as AskStreamEvent;
      }
      if (message.event === "done") return;
    }
    throw new IceLabMediaError(
      "incomplete_stream",
      "the ask stream ended before its final response",
      200,
    );
  }

  private async *postEvents(
    path: string,
    req: object,
    opts: RequestOptions = {},
  ): AsyncGenerator<SearchStreamEvent> {
    const res = await this.send(
      "POST",
      path,
      { ...req, stream: true },
      undefined,
      { Accept: "text/event-stream", ...requestHeaders(opts) },
    );
    if (!res.ok) {
      let json: unknown;
      try {
        json = await res.json();
      } catch {
        json = undefined;
      }
      throw toApiError(json, res.status);
    }
    // a json or html 200 would parse as zero events, so refuse it outright.
    const contentType = res.headers.get("content-type");
    if (!contentType?.toLowerCase().includes("text/event-stream")) {
      await res.body?.cancel();
      throw new IceLabMediaError(
        "invalid_stream_response",
        `expected a text/event-stream response from ${path}, got ${contentType ?? "no content-type"}`,
        res.status,
      );
    }
    if (res.body === null) return;
    yield* parseServerSentEvents(res.body);
  }


  /**
   * ask the server to wake the gpu search model before an exact search, e.g. when a
   * search box opens. it answers at once and never charges; the server keeps
   * wakes scarce, and this client sends at most one a minute. resolves
   * `false` when nothing was started or the call failed; it never throws.
   */
  async warm(): Promise<boolean> {
    const now = performance.now();
    if (now - this.lastWarmAt < WARM_COOLDOWN_MS) return false;
    this.lastWarmAt = now;
    // one deadline for the whole call, body included: a stalled reply never
    // leaves the caller waiting.
    const controller = new AbortController();
    const timer = setTimeout(
      () => controller.abort(new IceLabMediaRequestTimeoutError(this.timeoutMs)),
      this.timeoutMs,
    );
    try {
      const res = await this.send(
        "POST",
        "/api/v1/search/warm",
        undefined,
        undefined,
        {},
        controller.signal,
      );
      if (!res.ok) {
        void res.body?.cancel().catch(() => {});
        return false;
      }
      const body = (await untilAborted(res.json(), controller.signal)) as {
        warming?: unknown;
      } | null;
      return body?.warming === true;
    } catch {
      return false;
    } finally {
      clearTimeout(timer);
    }
  }

  /**
   * cut a standalone H.264/AAC MP4 clip (or synchronized multi-camera `bundle`/`grid`)
   * from an indexed asset. identical cuts can use a cached clip.
   * for long exports, raise the client timeoutMs above the default 30 seconds.
   *
   * @example
   * ```ts
   * const clip = await client.createClip({
   *   asset_id: "unboxing-take-01",
   *   index: "ugc-q4",
   *   start_ms: 4200,
   *   end_ms: 19200,
   * });
   * console.log(clip.clip_url);
   * ```
   */
  async createClip(req: CreateClipRequest): Promise<ClipResponse> {
    return this.request<ClipResponse>("POST", "/api/v1/clips", singleIndex(req));
  }

  /**
   * polls `getTask` at a fixed interval until the task reaches
   * `"ready"` or `"failed"`, then returns the final Task object.
   *
   * throws `IceLabMediaPollTimeoutError` if `timeoutMs` is exceeded
   * before a terminal state is reached.
   *
   * @example
   * ```ts
   * const { task_id } = await client.ingest({ source: "url", url: "..." });
   * const task = await client.pollTask(task_id, { intervalMs: 2000, timeoutMs: 60_000 });
   * if (task.status === "failed") throw new Error(task.error);
   * console.log("ready:", task.asset_id);
   * ```
   */
  async pollTask(
    taskId: string,
    { intervalMs = 1500, timeoutMs = 120_000 }: PollTaskOptions = {},
  ): Promise<Task> {
    const deadline = Date.now() + timeoutMs;

    while (true) {
      const task = await this.getTask(taskId);

      if (task.status === "ready" || task.status === "failed") {
        return task;
      }

      if (Date.now() + intervalMs > deadline) {
        throw new IceLabMediaPollTimeoutError(taskId, timeoutMs);
      }

      await sleep(intervalMs);
    }
  }

  // ─── monitors ──────────────────────────────────────────────────────────────

  async createMonitor(req: CreateMonitorRequest): Promise<Monitor> {
    return this.request<Monitor>("POST", "/api/v1/monitors", singleIndex(req));
  }

  async listMonitors(): Promise<MonitorListResponse> {
    return this.request<MonitorListResponse>("GET", "/api/v1/monitors");
  }

  async getMonitor(monitorId: string): Promise<Monitor> {
    return this.request<Monitor>(
      "GET",
      `/api/v1/monitors/${encodeURIComponent(monitorId)}`,
    );
  }

  async updateMonitor(
    monitorId: string,
    req: UpdateMonitorRequest,
  ): Promise<Monitor> {
    return this.request<Monitor>(
      "PATCH",
      `/api/v1/monitors/${encodeURIComponent(monitorId)}`,
      singleIndex(req),
    );
  }

  async deleteMonitor(monitorId: string): Promise<void> {
    return this.request<void>(
      "DELETE",
      `/api/v1/monitors/${encodeURIComponent(monitorId)}`,
    );
  }

  async listMonitorEvents(
    monitorId: string,
    params: ListMonitorEventsParams = {},
  ): Promise<MonitorEventListResponse> {
    const qs = toQueryString(
      params as Record<string, string | number | boolean | undefined>,
    );
    return this.request<MonitorEventListResponse>(
      "GET",
      `/api/v1/monitors/${encodeURIComponent(monitorId)}/events${qs}`,
    );
  }

  /**
   * create a monitor for the given search query and poll for matched events
   * in the background. the callback fires once per new matched event.
   *
   * call `handle.stop()` to stop polling and delete the monitor.
   *
   * @example
   * ```ts
   * const handle = await client.alert("someone mentions pricing", (event) => {
   *   console.log("match:", event.asset_id, event.score);
   * });
   *
   * // later…
   * await handle.stop();
   * ```
   */
  async alert(
    text: string,
    callback: (event: MonitorEvent) => void,
    opts: AlertOptions = {},
  ): Promise<AlertHandle> {
    const req: CreateMonitorRequest = { text };
    if (opts.slug !== undefined) req.slug = opts.slug;
    if (opts.project_id !== undefined) req.project_id = opts.project_id;
    if (opts.asset_class !== undefined) req.asset_class = opts.asset_class;
    if (opts.threshold !== undefined) req.threshold = opts.threshold;

    const monitor = await this.createMonitor(req);

    const intervalMs = opts.interval_ms ?? 5_000;
    const pageLimit = 100;
    let checkpoint: string | undefined;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    let activePoll: Promise<void> | null = null;
    let pollingError: unknown;
    let consecutiveFailures = 0;
    let stopPromise: Promise<void> | null = null;

    const schedulePoll = () => {
      timer = setTimeout(() => {
        activePoll = poll();
      }, intervalMs);
    };

    const poll = async () => {
      if (stopped) return;
      try {
        let offset = 0;
        let nextCheckpoint: string | undefined;
        const seenThisPoll = new Set<string>();
        const pendingEvents: MonitorEvent[] = [];
        let reachedCheckpoint = false;
        let pages = 0;

        while (!stopped && !reachedCheckpoint) {
          if (pages++ >= 1_000) {
            throw new Error("alert event pagination exceeded 1000 pages");
          }
          const { items, total } = await this.listMonitorEvents(monitor.id, {
            matched_only: true,
            limit: pageLimit,
            offset,
          });
          nextCheckpoint ??= items[0]?.id;

          for (const event of items) {
            if (event.id === checkpoint) {
              reachedCheckpoint = true;
              break;
            }
            if (!seenThisPoll.has(event.id)) {
              seenThisPoll.add(event.id);
              pendingEvents.push(event);
            }
          }

          offset += items.length;
          if (items.length < pageLimit || offset >= total) break;
        }

        for (const event of pendingEvents.reverse()) {
          if (stopped) return;
          try {
            callback(event);
          } catch (error) {
            pollingError = error;
            stopped = true;
            return;
          }
        }

        checkpoint = nextCheckpoint ?? checkpoint;
        consecutiveFailures = 0;
      } catch (error) {
        consecutiveFailures += 1;
        const retryable =
          !(error instanceof IceLabMediaError) ||
          error.status === 429 ||
          error.status >= 500;
        if (!retryable || consecutiveFailures >= 3) {
          pollingError = error;
          stopped = true;
          return;
        }
      }
      if (!stopped) {
        schedulePoll();
      }
    };

    schedulePoll();

    return {
      monitor_id: monitor.id,
      stop: () => {
        stopPromise ??= (async () => {
          stopped = true;
          if (timer !== null) clearTimeout(timer);
          await activePoll;
          await this.deleteMonitor(monitor.id);
          if (pollingError !== undefined) throw pollingError;
        })();
        return stopPromise;
      },
    };
  }
}
