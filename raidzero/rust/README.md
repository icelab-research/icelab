# Raidzero Rust OTEL SDK (`raidzero-otel`)

OpenTelemetry instrumentation SDK for Rust services exporting **traces**, **metrics**, and **logs** over OTLP/HTTP protobuf to `api.raidzero.icu`, plus helpers for external AI and GPU provider usage telemetry (Modal, OpenAI, Anthropic, TwelveLabs, and custom providers).

## Quick start (managed mode)

```rust
use raidzero_otel::{usage, Config};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let cfg = Config::new(std::env::var("RAIDZERO_INGEST_KEY")?, "my-service")
        .with_environment("production")
        .with_service_version(env!("CARGO_PKG_VERSION"));

    let guard = raidzero_otel::init(cfg)?;

    // Standard tracing spans & events export automatically to Raidzero.
    tracing::info!("service started");

    // Record Modal GPU usage or LLM token usage for spend tracking:
    usage::record_gpu_job(&usage::GpuUsage {
        provider: "modal".into(),
        gpu_type: "L40S".into(),
        gpu_seconds: 14.2,
        job_id: Some("fc-01.abc".into()),
        ..Default::default()
    });

    // Flush before exit:
    tokio::task::spawn_blocking(move || guard.shutdown()).await??;
    Ok(())
}
```

## Composable mode (existing `tracing_subscriber`)

If your service already builds a `tracing_subscriber::Registry`, call `raidzero_otel::build_layers(cfg)` and attach `layers.trace_layer` and `layers.log_layer`.

## Request logging

Create one logger from the application guard. Wrap each handler inside its server span.
Set `capture_content` to `true` only when the project allows content. It controls
request bodies and prepared SQL templates. The SDK records host details on the
OpenTelemetry resource at startup.

```rust
let logger = guard.request_logger(capture_content);
logger.scope(request_id, async {
    raidzero_otel::log::attribute("user.id", verified_id);
    raidzero_otel::log::set("search.request", || serde_json::json!({"query": query}));
    handle_request().await
}).instrument(server_span).await
```

`log::set` replaces one named section. Use `log::capture` with an explicit
`log::Fields` projection for typed responses. Wrap any participating child future
in `log::inherit` before spawning it. The last participant emits one correlated
`raidzero.request` body. Keep credentials and media out of projections. The
built-in text filter is best effort.

## Environment variables (`Config::from_env`)

| Variable | Default | Notes |
| --- | --- | --- |
| `RAIDZERO_INGEST_KEY` | *(required)* | `rzi_...` ingest key; returns `Ok(None)` if unset |
| `RAIDZERO_ENDPOINT` | `https://api.raidzero.icu/api/otel` | Base OTLP/HTTP URL |
| `RAIDZERO_ENVIRONMENT` | `production` | Sets `deployment.environment.name` |
| `RAIDZERO_ENABLED` | `true` | Set `false` / `0` to disable export |
| `RAIDZERO_SAMPLE_RATIO` | `1.0` | Parent-based root trace sampling ratio in `[0.0, 1.0]` |

## Development

```sh
cargo fmt -- --check
cargo clippy --all-targets -- -D warnings
cargo test
```
