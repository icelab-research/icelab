//! W3C trace context (`traceparent` / `tracestate`) injection and extraction
//! for `http::HeaderMap` (works with both `axum` and `reqwest`).

use http::HeaderMap;
use opentelemetry::{global, Context};
use opentelemetry_http::{HeaderExtractor, HeaderInjector};
use tracing_opentelemetry::OpenTelemetrySpanExt;

/// injects the current `tracing::Span`'s W3C trace context into outgoing HTTP headers.
pub fn inject_current_context(headers: &mut HeaderMap) {
    let cx = tracing::Span::current().context();
    inject_context(&cx, headers);
}

/// injects an explicit OpenTelemetry [`Context`] into outgoing HTTP headers.
pub fn inject_context(cx: &Context, headers: &mut HeaderMap) {
    global::get_text_map_propagator(|propagator| {
        propagator.inject_context(cx, &mut HeaderInjector(headers));
    });
}

/// extracts an OpenTelemetry [`Context`] from incoming HTTP headers.
pub fn extract_context(headers: &HeaderMap) -> Context {
    global::get_text_map_propagator(|propagator| propagator.extract(&HeaderExtractor(headers)))
}

/// attaches the parent trace context extracted from `headers` to `span`.
pub fn set_parent_from_headers(span: &tracing::Span, headers: &HeaderMap) {
    let parent_cx = extract_context(headers);
    span.set_parent(parent_cx);
}
