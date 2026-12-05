//! error types for raidzero-otel initialization and shutdown.

use thiserror::Error;

/// errors returned when validating configuration, building OTLP exporters,
/// or installing the tracing subscriber.
#[derive(Debug, Error)]
pub enum Error {
    #[error("raidzero: ingest_key is required when telemetry is enabled")]
    MissingIngestKey,

    #[error("raidzero: service_name is required")]
    MissingServiceName,

    #[error("raidzero: invalid endpoint '{0}': must be an absolute http or https url without query or fragment")]
    InvalidEndpoint(String),

    #[error("raidzero: sample_ratio must be finite and between 0.0 and 1.0, got {0}")]
    InvalidSampleRatio(f64),

    #[error("raidzero: failed to build otlp exporter: {0}")]
    ExporterBuild(String),

    #[error("raidzero: failed to install global tracing subscriber: {0}")]
    SubscriberInit(String),

    #[error("raidzero: telemetry shutdown reported errors: {0}")]
    Shutdown(String),
}
