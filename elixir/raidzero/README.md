# icelab — Elixir SDK

Elixir client for the Ice Lab media API.

Version: `0.3.0`

Ingest audio or video from a URL or S3, let Ice Lab index speech, visuals, and
on-screen text, then search your entire media library with natural language.
Results include millisecond timestamps so you can deep-link to the exact moment.

## Installation

```elixir
def deps do
  [{:icelab, "~> 0.3.0"}]
end
```

## Usage

```elixir
client = IceLabMedia.new(System.fetch_env!("RAIDZERO_API_KEY"))

# ingest a media file — returns immediately with a task id
{:ok, %{task_id: tid}} =
  IceLabMedia.ingest(client, %{source: :url, url: "https://example.com/call.mp4"})

# wait for indexing (raises RaidzeroMedia.Error on failure or timeout)
task = IceLabMedia.poll_task!(client, tid)

# search with natural language
{:ok, %{results: results}} =
  IceLabMedia.search(client, %{
    query: "quarterly targets",
    types: [:conversation],
    threshold: 0.7
  })

Enum.each(results, fn r ->
  IO.puts("#{r.asset_id} at #{r.start_ms}ms — #{r.match_type}")
end)
```

## Error handling

All functions except `poll_task!` return `{:ok, result}` or
`{:error, %RaidzeroMedia.Error{}}`. `poll_task!` raises on task failure or
timeout.

```elixir
case IceLabMedia.search(client, %{query: "roadmap"}) do
  {:ok, %{results: results}} -> handle(results)
  {:error, %RaidzeroMedia.Error{code: code, message: msg}} ->
    Logger.error("[#{code}] #{msg}")
end
```

## Examples

There is no standalone Elixir SDK app example yet. This README is the primary
usage example for the package.

## Configuration

```elixir
client = IceLabMedia.new("sk-...",
  base_url: "https://staging.api.raidzero.icu",
  http_opts: [receive_timeout: 10_000]
)
```

## Match types

Search results carry a `match_type` string — what the query matched against:

| Value             | What was searched     |
| ----------------- | --------------------- |
| `"conversation"`  | Transcribed speech    |
| `"visual"`        | Visual scene analysis |
| `"text_in_video"` | On-screen text (OCR)  |

## Observability

Use `list_prefixes/1`, monitor CRUD, and `list_monitor_events/3` to operate
continuous rich-media queries. `alert/4` adds bounded background polling and
oldest-to-newest callbacks.

Always call `IceLabMedia.stop_alert(handle, client)`. It waits for the worker,
deletes the temporary monitor, and returns polling, callback, or cleanup errors.

## Compatibility

The `icelab` package includes `IceLabMedia` and the existing `RaidzeroMedia` API. Both use the same `RaidzeroMedia.Client` and `RaidzeroMedia.Error` structs, preserving existing pattern matches and rescue clauses. Do not install both packages in the same application.

Previously published package coordinates remain separate releases; installing the new package does not automatically upgrade the old one.
