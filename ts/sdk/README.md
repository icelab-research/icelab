# @ice-lab/media

TypeScript SDK for the Ice Lab media API.

Version: `0.5.0`

## Installation

```sh
pnpm add @ice-lab/media@latest
```

```sh
npm install @ice-lab/media@latest
```

```sh
bun install @ice-lab/media@latest
```

## Requirements

- An Ice Lab API key.
- The media API base URL.
- A runtime with `fetch`, `FormData`, and `Blob` support.
- On Cloudflare Workers, if the runtime rejects `redirect: "error"`, add `"fetch_redirect_error"` to your existing `compatibility_flags`. The SDK refuses redirects on authenticated requests.

## Client Setup

```ts
import { IceLabMedia } from "@ice-lab/media";

const client = new IceLabMedia({
  apiKey: process.env.ICELAB_API_KEY!,
});
```

| Option      | Required | Description                                                                                                    |
| ----------- | -------: | -------------------------------------------------------------------------------------------------------------- |
| `apiKey`    |      yes | API key sent as an `Authorization: Bearer` token.                                                              |
| `baseUrl`   |       no | Base URL for the Ice Lab media API. Defaults to `ICELAB_BASE_URL` env var, then `https://api.icelab.sh`. |
| `timeoutMs` |       no | Per-request timeout in milliseconds. Defaults to `30_000`.                                                     |

To point the client at a local server, set
`ICELAB_BASE_URL=http://localhost:8080` in your environment — no code change
needed. Or pass it explicitly:

```ts
const client = new IceLabMedia({
  apiKey: "...",
  baseUrl: "http://localhost:8080",
});
```

## Core Concepts

| Field         | Description                                                                                                                                        |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| `asset_id`    | Customer-provided unique id for the media asset. Use your own stable id so you can correlate results with your system. Required on ingest.         |
| `asset_class` | Optional logical group for assets, for example one customer, workspace, repository, or project. Use this to keep search scoped to the right group. |
| `types`       | Optional media surfaces to index or search. Allowed values: `"video"`, `"audio"`, `"transcript"`.                                                  |
| `metadata`    | Optional flat key/value metadata. Values must be strings, numbers, or booleans.                                                                    |
| `threshold`   | Optional minimum match score from `0.0` to `1.0`. Higher values return fewer, more confident search results.                                       |

## Quickstart

```ts
import { IceLabMedia, IceLabMediaError } from "@ice-lab/media";

const client = new IceLabMedia({
  apiKey: process.env.ICELAB_API_KEY!,
});

try {
  const ingest = await client.ingest({
    source: "url",
    asset_id: "video_123",
    asset_class: "customer_acme",
    url: "https://example.com/recording.mp4",
    media_kind: "video",
    types: ["video", "audio", "transcript"],
    metadata: {
      title: "product demo",
      customer_id: "acme",
    },
  });

  const task = await client.pollTask(ingest.task_id, {
    intervalMs: 2_000,
    timeoutMs: 120_000,
  });

  if (task.status === "failed") {
    throw new Error(task.error ?? "ingest task failed");
  }

  const search = await client.search({
    query: "where does the customer mention pricing?",
    asset_class: "customer_acme",
    types: ["transcript"],
    threshold: 0.7,
    limit: 10,
  });

  console.log(search.results);
} catch (error) {
  if (error instanceof IceLabMediaError) {
    console.error(error.code, error.status, error.message);
  }
  throw error;
}
```

## Ingest

`ingest(request)` submits media for indexing and returns immediately with a task
id.

```ts
const ingest = await client.ingest({
  source: "url",
  asset_id: "video_123",
  asset_class: "customer_acme",
  url: "https://example.com/recording.mp4",
  media_kind: "video",
  types: ["video", "transcript"],
  metadata: { title: "product demo" },
});
```

### Ingest Input

Common fields:

| Field             | Required | Description                                                                                                                                                                    |
| ----------------- | -------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `asset_id`        |      yes | Your unique id for the asset.                                                                                                                                                  |
| `asset_class`     |       no | Logical group for the asset. Search can later use this as a scope.                                                                                                             |
| `media_kind`      |       no | `"video"` or `"audio"`.                                                                                                                                                        |
| `types`           |       no | Surfaces to index: `"video"`, `"audio"`, `"transcript"`.                                                                                                                       |
| `metadata`        |       no | Flat key/value metadata for your own correlation.                                                                                                                              |
| `prefix`          |       no | Knowledge-bank namespace for prefix-scoped transcript indexing. Must be 1–128 chars, letters/numbers/hyphens/underscores only. |
| `transcript_only` |       no | When `true`, skips video indexing and indexes transcripts only under `prefix`. Requires `prefix`.                               |

Source-specific fields:

| Source | Required Fields    | Description                                               |
| ------ | ------------------ | --------------------------------------------------------- |
| `url`  | `url`              | Ingest from a public or backend-accessible URL.           |
| `s3`   | `s3_key`           | Ingest from an S3 key already connected to Ice Lab.      |
| `file` | `file`, `filename` | Upload a `Blob`, `ArrayBuffer`, or `Uint8Array` directly. |

### URL Ingest

```ts
const ingest = await client.ingest({
  source: "url",
  asset_id: "video_123",
  asset_class: "customer_acme",
  url: "https://example.com/recording.mp4",
  media_kind: "video",
  types: ["video", "audio", "transcript"],
});
```

### S3 Ingest

```ts
const ingest = await client.ingest({
  source: "s3",
  asset_id: "support_call_456",
  asset_class: "customer_acme",
  s3_key: "uploads/customer_acme/support_call_456.mp3",
  media_kind: "audio",
  types: ["audio", "transcript"],
});
```

### File Ingest

```ts
const file = await input.files?.[0]?.arrayBuffer();
if (!file) throw new Error("missing file");

const ingest = await client.ingest({
  source: "file",
  asset_id: "browser_upload_789",
  asset_class: "customer_acme",
  file,
  filename: "demo.mp4",
  content_type: "video/mp4",
  media_kind: "video",
  types: ["video", "audio", "transcript"],
});
```

### Prefix-Scoped Transcript Indexing

When `prefix` is set (and optionally `transcript_only: true`), the asset is
indexed into a prefix-scoped transcript index for your organization. Searches
with that `prefix` return matching transcript segments in each result's `text`
field.

```ts
const ingest = await client.ingest({
  source: "file",
  asset_id: "call_2026_001",
  file,
  filename: "call.mp3",
  media_kind: "audio",
  prefix: "support-calls",
  transcript_only: true,
});
```

Search the prefix with a native query to get back results with matched
transcript text:

```ts
const results = await client.search({
  query: "customer mentioned a billing issue",
  prefix: "support-calls",
});

for (const r of results.results) {
  // r.text contains the matched transcript segment
  console.log(r.asset_id, r.text);
}
```

### Ingest Output

```ts
type IngestResponse = {
  asset_id: string;
  task_id: string;
  status: "pending";
};
```

Example:

```json
{
  "asset_id": "video_123",
  "task_id": "task_abc123",
  "status": "pending"
}
```

## Tasks And Polling

Use `getTask(taskId)` to fetch the current task state once. Use
`pollTask(taskId, options)` to wait until the task reaches `"ready"` or
`"failed"`.

```ts
const task = await client.pollTask("task_abc123", {
  intervalMs: 2_000,
  timeoutMs: 120_000,
});
```

### Task Output

```ts
type Task = {
  task_id: string;
  asset_id: string;
  asset_class?: string;
  types: Array<"video" | "audio" | "transcript">;
  status: "pending" | "indexing" | "ready" | "failed";
  error?: string;
  created_at: string;
  completed_at?: string;
};
```

Example:

```json
{
  "task_id": "task_abc123",
  "asset_id": "video_123",
  "asset_class": "customer_acme",
  "types": ["video", "audio", "transcript"],
  "status": "ready",
  "created_at": "2026-05-27T12:00:00Z",
  "completed_at": "2026-05-27T12:01:42Z"
}
```

## Search

`search(request)` searches indexed media with natural language.

Search should usually be scoped with either `asset_ids` or `asset_class`.

```ts
const search = await client.search({
  query: "where does the customer mention pricing?",
  asset_class: "customer_acme",
  types: ["transcript"],
  threshold: 0.7,
  page: 1,
  limit: 10,
});
```

### Search Input

| Field         | Required | Description                                                                                                                                    |
| ------------- | -------: | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `query`       |       no | Natural-language search query (required unless `image_url`, `image_b64`, or `clip_ref` is set).                                                |
| `types`       |       no | Which surfaces to search: `"video"`, `"audio"`, `"transcript"`.                                                                                |
| `asset_ids`   |       no | Restrict search to specific customer asset ids.                                                                                                |
| `asset_class` |       no | Restrict search to one logical group. Recommended for customer-scoped search.                                                                  |
| `scope`       |       no | Set to `"all"` only when intentionally searching across every asset.                                                                           |
| `prefix`      |       no | Search the transcript index for this prefix instead of the video index. Results include a `text` field with the matched transcript segment. |
| `threshold`   |       no | Minimum match score from `0.0` to `1.0`. Defaults to the API default.                                                                          |
| `page`        |       no | Page number.                                                                                                                                   |
| `limit`       |       no | Max results per page.                                                                                                                          |
| `image_url` / `image_b64` | no | Search with an image, by url or as base64 bytes. Combines with `query` when both are set. |
| `clip_ref`    |       no | `{ video_id, start_ms, end_ms }`: find moments like this clip of an indexed asset (`video_id` is the source result's `document_id`). |
| `feedback`    |       no | `{ positive_ids?, negative_ids? }`: `clip_id` or `document_id` values from earlier results marked relevant or not; the search moves toward the positives. |
| `accuracy`    |       no | `"fast"` (default) or `"high"`, which adds a slower rerank pass. |
| `answer`      |       no | When `true`, the response includes a `grounded_answer` with cited moments. |
| `group_by_episode` | no | Keep the best hit per episode and return similar hits as `clusters`. |
| `exclude_source_episode` | no | With `clip_ref`, leave out hits from the clip's own episode. |
| `export_format` | no | `"json"` (default) or `"lerobot_jsonl"`. |
| `stream`      |       no | Use `searchStream()` instead; `search()` rejects `stream: true`. |

These newer fields are additive: a request without them behaves exactly as before, and the API leaves the matching response fields (`heatbar`, `provenance` and `deep_links` per result, `clusters` and `grounded_answer` on the response) out when they don't apply.

### Streaming Search

`searchStream(request)` sends `stream: true` and yields the server-sent events as they arrive: fast retrieval hits first, then rerank or answer events when `accuracy: "high"` or `answer: true` asked for them. Each event is `{ event, data }`, with `data` parsed as JSON when it is JSON.

```ts
for await (const { event, data } of client.searchStream({
  query: "gripper drops the cup",
  accuracy: "high",
  answer: true,
})) {
  console.log(event, data);
}
```

### Warming Up

`warm()` asks the server to wake the GPU search model before an exact search, for example when a search box opens. It answers at once, never charges, and resolves `false` instead of throwing. The client sends at most one wake a minute, and the server limits wakes per organization.

```ts
searchInput.addEventListener("focus", () => void client.warm());
```

The client never warms on its own: short-lived processes that never search would otherwise wake a paid GPU and spend the organization's wake budget.

### Search By Asset Class

```ts
const results = await client.search({
  query: "refund policy",
  asset_class: "customer_acme",
  types: ["transcript"],
});
```

### Search Specific Assets

```ts
const results = await client.search({
  query: "installation steps",
  asset_ids: ["video_123", "video_456"],
  types: ["video", "transcript"],
});
```

### Search All Assets

```ts
const results = await client.search({
  query: "security review",
  scope: "all",
  types: ["transcript"],
});
```

### Search Output

```ts
type SearchResponse = {
  results: Array<{
    asset_id: string;
    score: number;
    start_ms: number;
    end_ms: number;
    match_type: "video" | "audio" | "transcript";
    thumbnail_url?: string;
    text?: string; // only present on native prefix searches
  }>;
  page_info: {
    total: number;
    page: number;
    limit: number;
    next_page_token?: string;
  };
};
```

Example:

```json
{
  "results": [
    {
      "asset_id": "video_123",
      "score": 0.84,
      "start_ms": 42000,
      "end_ms": 58000,
      "match_type": "transcript",
      "thumbnail_url": "https://api.icelab.sh/assets/video_123/thumb.jpg"
    }
  ],
  "page_info": {
    "total": 1,
    "page": 1,
    "limit": 10
  }
}
```

## Prefixes

`listPrefixes()` returns all native-pipeline prefixes the org has used.
`owned_by_caller` is `true` when the prefix was first created by the current API
key.

```ts
const { items } = await client.listPrefixes();

for (const p of items) {
  console.log(p.prefix, p.owned_by_caller);
}
```

## Assets

### List Assets

```ts
const assets = await client.listAssets({
  page: 1,
  limit: 20,
});
```

### Get Asset

```ts
const asset = await client.getAsset("video_123");
```

### Delete Asset

```ts
await client.deleteAsset("video_123");
```

### Asset Output

```ts
type Asset = {
  asset_id: string;
  asset_class?: string;
  media_type: "video" | "audio";
  source_type: "url" | "s3" | "file";
  types: Array<"video" | "audio" | "transcript">;
  status: "pending" | "indexing" | "ready" | "failed";
  metadata?: Record<string, string | number | boolean>;
  duration_ms?: number;
  created_at: string;
  updated_at: string;
};
```

## Errors

Every non-2xx API response throws `IceLabMediaError`.

```ts
import { IceLabMediaError } from "@ice-lab/media";

try {
  await client.search({
    query: "pricing",
    asset_class: "customer_acme",
  });
} catch (error) {
  if (error instanceof IceLabMediaError) {
    console.error(error.code);
    console.error(error.status);
    console.error(error.message);
  }
  throw error;
}
```

Known API error codes include:

- `bucket_not_connected`
- `s3_access_denied`
- `s3_key_not_found`
- `unsupported_format`
- `file_too_large`
- `provider_unavailable`
- `service_unavailable`
- `unauthorized`
- `not_found`
- `rate_limited`

`IceLabMediaRequestTimeoutError` is thrown when a single HTTP request exceeds
the client timeout.

`IceLabMediaPollTimeoutError` is thrown when `pollTask` exceeds its polling
timeout before the task reaches `"ready"` or `"failed"`.

## API Surface

```ts
client.listProjects(): Promise<Project[]>
client.createProject(request): Promise<Project>
client.listIndexes(): Promise<IndexListResponse>
client.createIndex(request): Promise<MediaIndex>
client.listStorageConnections(): Promise<StorageConnectionsResponse>
client.ingest(request): Promise<IngestResponse>
client.getTask(taskId): Promise<Task>
client.pollTask(taskId, options?): Promise<Task>
client.listAssets(params?): Promise<AssetListResponse>
client.getAsset(assetId): Promise<Asset>
client.deleteAsset(assetId): Promise<void>
client.search(request, options?): Promise<SearchResponse>
client.searchStream(request, options?): AsyncGenerator<SearchStreamEvent>
client.createClip(request): Promise<ClipResponse>
client.ask(request): Promise<AskResponse>
client.askStream(request): AsyncGenerator<AskStreamEvent>
client.listPrefixes(): Promise<PrefixListResponse>
client.createMonitor(request): Promise<Monitor>
client.listMonitors(): Promise<MonitorListResponse>
client.getMonitor(monitorId): Promise<Monitor>
client.updateMonitor(monitorId, request): Promise<Monitor>
client.deleteMonitor(monitorId): Promise<void>
client.listMonitorEvents(monitorId, params?): Promise<MonitorEventListResponse>
client.alert(text, callback, options?): Promise<AlertHandle>
```

## Examples

- [`fifteenlabs`](../../apps/fifteenlabs) - browser ingest and search demo.
