# icelab-media-java

Java 17 SDK for the Ice Lab media API.

Version: `0.3.0`

## Installation

Gradle:

```kotlin
dependencies {
    implementation("sh.icelab:icelab-media-java:0.3.0")
}
```

For local development in this repo:

```sh
gradle jar
```

The local jar is written to:

```txt
build/libs/icelab-media-0.3.0.jar
```

## Usage

```java
import sh.icelab.media.IceLabMediaClient;
import sh.icelab.media.IceLabMediaException;
import icu.raidzero.media.models.IngestRequest;
import icu.raidzero.media.models.SearchRequest;
import icu.raidzero.media.models.SearchResponse;
import icu.raidzero.media.models.Task;

import java.util.List;
import java.util.Map;

public class Example {
    public static void main(String[] args) throws Exception {
        IceLabMediaClient client = new IceLabMediaClient.Builder()
            .apiKey(System.getenv("RAIDZERO_API_KEY"))
            .baseUrl("https://api.raidzero.icu")
            .build();

        try {
            var ingest = client.ingest(
                IngestRequest.fromUrl("recording-1", "https://example.com/recording.mp4")
                    .mediaKind("video")
                    .metadata(Map.of("title", "product demo"))
                    .build()
            );

            Task task = client.pollTask(ingest.getTaskId(), 2_000, 120_000);

            SearchResponse search = client.search(
                SearchRequest.query("product launch")
                    .assetIds(List.of(task.getAssetId()))
                    .types(List.of("conversation"))
                    .threshold(0.7)
                    .build()
            );

            System.out.println(search.getResults());
        } catch (IceLabMediaException error) {
            System.err.println(error.getCode() + " " + error.getStatus() + " " + error.getMessage());
            throw error;
        }
    }
}
```

## API

The client exposes blocking methods:

- `ingest(request)` - submit URL or S3 media for indexing.
- `getTask(taskId)` - fetch task state.
- `pollTask(taskId, intervalMs, timeoutMs)` - wait until a task is terminal.
- `listAssets(page, limit)` - list indexed assets.
- `getAsset(assetId)` - fetch one asset.
- `deleteAsset(assetId)` - soft-delete an asset.
- `search(request)` - search indexed media with natural language.
- `listPrefixes()` - list native transcript prefixes.
- monitor CRUD plus `listMonitorEvents(...)` - manage queries and page events.
- `alert(text, callback, options)` - poll matches in a background thread.

Always call `handle.stop()` for an alert. It joins the worker, deletes the
temporary monitor, and throws any terminal polling or cleanup failure.

## Examples

- [`../apps/raidzero/java-example`](../apps/raidzero/java-example) - Spring Boot
  REST proxy example.

## Compatibility

The new artifact includes the existing `icu.raidzero.media` API. `IceLabMediaClient` shares its model classes, so existing model imports and exception handlers keep working. New callers can catch `sh.icelab.media.IceLabMediaException`.

Previously published package coordinates remain separate releases; installing the new package does not automatically upgrade the old one.
