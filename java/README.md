# icelab-media-java

Java 17 SDK for the Ice Lab media API.

Version: `0.4.0`

## Installation

Gradle:

```kotlin
dependencies {
    implementation("sh.icelab:icelab-media-java:0.4.0")
}
```

For local development in this repo:

```sh
gradle jar
```

The local jar is written to:

```txt
build/libs/icelab-media-0.4.0.jar
```

## Usage

```java
import sh.icelab.media.IceLabMediaClient;
import sh.icelab.media.IceLabMediaException;
import sh.icelab.media.models.IngestRequest;
import sh.icelab.media.models.SearchRequest;
import sh.icelab.media.models.SearchResponse;
import sh.icelab.media.models.Task;

import java.util.List;
import java.util.Map;

public class Example {
    public static void main(String[] args) throws Exception {
        IceLabMediaClient client = new IceLabMediaClient.Builder()
            .apiKey(System.getenv("ICELAB_API_KEY"))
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
