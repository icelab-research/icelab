//! Rust OpenTelemetry SDK for Raidzero.
//!
//! Exports traces, metrics, and logs over OTLP/HTTP protobuf to
//! `https://api.raidzero.icu/api/otel` with `Authorization: Bearer rzi_...`,
//! bridges `tracing` spans and events, and provides helpers for external AI
//! and GPU provider usage telemetry (Modal, OpenAI, Anthropic, TwelveLabs, etc.).

mod config;
mod error;
pub mod log;
mod pipeline;
pub mod propagation;
pub mod usage;

pub use config::{
    Config, DEFAULT_ENDPOINT, DEFAULT_ENVIRONMENT, DEFAULT_EXPORT_TIMEOUT, DEFAULT_METRICS_INTERVAL,
};
pub use error::Error;
pub use pipeline::{
    build_layers, client_layer, init, init_with_filter, server_layers, Guard, Layers,
};
