//! task-scoped wide events. content stays in the OTLP body, never attributes or stdout.
use opentelemetry::{
    logs::{LogRecord, Logger, Severity},
    trace::{Span, SpanKind, Status, TraceContextExt, Tracer},
    KeyValue,
};
use opentelemetry_sdk::logs::SdkLogger;
use serde_json::{Map, Value};
use std::{
    future::Future,
    sync::{Arc, Mutex},
    time::{Duration, SystemTime},
};
use tracing::Instrument;
use tracing_opentelemetry::OpenTelemetrySpanExt;

/// one immutable handle per application, shared across requests.
#[derive(Clone, Default)]
pub struct RequestLogger {
    logger: Option<Arc<SdkLogger>>,
    tracer: Option<opentelemetry_sdk::trace::SdkTracer>,
}

impl crate::Guard {
    /// body capture is opt-in. request metadata and database spans work independently.
    pub fn request_logger(&self, capture_content: bool) -> RequestLogger {
        RequestLogger {
            logger: capture_content
                .then(|| self.logger("raidzero.request"))
                .flatten()
                .map(Arc::new),
            tracer: self.tracer("raidzero.db"),
        }
    }
}

struct Event {
    request_id: String,
    logger: Arc<SdkLogger>,
    context: opentelemetry::Context,
    fields: Mutex<Map<String, Value>>,
}

fn request_severity(fields: &Map<String, Value>) -> (&'static str, Severity) {
    let status = fields
        .get("http")
        .and_then(|v| v.get("status"))
        .and_then(Value::as_u64);
    match status {
        Some(500..=599) => ("ERROR", Severity::Error),
        Some(400..=499) => ("WARN", Severity::Warn),
        _ => ("INFO", Severity::Info),
    }
}

impl Drop for Event {
    fn drop(&mut self) {
        if let Ok(fields) = self.fields.get_mut() {
            if !fields.is_empty() {
                let (sev_text, sev_num) = request_severity(fields);
                // the trace reader caps ordinary log bodies at 16 KiB. retain valid JSON.
                let mut body = Value::Object(std::mem::take(fields)).to_string();
                if body.len() > 16_384 {
                    body = r#"{"omitted":"event exceeded 16 KiB"}"#.to_owned();
                }
                emit(
                    &self.logger,
                    &self.context,
                    "raidzero.request",
                    body,
                    &self.request_id,
                    sev_text,
                    sev_num,
                );
            }
        }
    }
}

tokio::task_local! { static CURRENT: (String, Option<Arc<Event>>); }

/// define the explicit log projection of an application type. raw serialization is never implicit.
pub trait Fields {
    const SECTION: &'static str;
    fn fields(&self) -> Value;
}

/// add a typed projection only when this request is capturing content.
pub fn capture<T: Fields>(value: &T) {
    set(T::SECTION, || value.fields());
}

/// add a bounded, explicitly selected section to this request. last write wins.
pub fn set(key: &'static str, fields: impl FnOnce() -> Value) {
    let _ = CURRENT.try_with(|(_, event)| {
        if let Some(event) = event {
            let mut value = fields();
            if sensitive(key) {
                value = Value::String("[redacted]".into());
            } else {
                scrub(&mut value);
            }
            if let Ok(mut map) = event.fields.lock() {
                if map.len() < 32 || map.contains_key(key) {
                    map.insert(key.to_owned(), value);
                }
            }
        }
    });
}

/// propagate the same request into an owned future. cancellation drops its reference.
pub fn inherit<F: Future>(future: F) -> impl Future<Output = F::Output> {
    let current = CURRENT.try_with(Clone::clone).unwrap_or_default();
    CURRENT.scope(current, future).in_current_span()
}

/// add request attributes after authentication, without predeclaring fields.
pub fn attribute(key: &'static str, value: impl Into<opentelemetry::Value>) {
    tracing::Span::current().set_attribute(key, value);
}

fn scrub(value: &mut Value) {
    match value {
        Value::String(v) => {
            if v.len() > 4096 {
                *v = "[omitted: over 4096 bytes]".into();
            } else if sensitive(v) {
                *v = "[redacted]".into();
            }
        }
        Value::Object(fields) => {
            for (k, v) in fields {
                if sensitive(k) {
                    *v = Value::String("[redacted]".into());
                } else {
                    scrub(v);
                }
            }
        }
        Value::Array(values) => values.iter_mut().for_each(scrub),
        _ => {}
    }
}

/// bound and scrub a diagnostic before writing it to the operator log.
pub fn diagnostic(value: &str) -> &str {
    if value.len() > 4096 || sensitive(value) {
        "[redacted]"
    } else {
        value
    }
}

fn sensitive(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    lower.contains("sk-") || lower.contains("sk_") || sensitive_marker(&lower)
}

// short key prefixes can also end ordinary words like "task-" and "disk_".
fn sensitive_id(value: &str) -> bool {
    let lower = value.to_ascii_lowercase();
    sensitive_marker(&lower)
        || ["sk-", "sk_"].iter().any(|prefix| {
            lower
                .match_indices(prefix)
                .any(|(i, _)| i == 0 || !lower.as_bytes()[i - 1].is_ascii_alphanumeric())
        })
}

fn sensitive_marker(value: &str) -> bool {
    [
        "bearer ",
        "rzi_",
        "ghp_",
        "github_pat_",
        "xox",
        "://",
        "password",
        "secret",
        "token",
        "authorization",
        "apikey",
        "access_key",
        "akia",
        "api_key",
        "api-key",
        "private key",
        "data:",
        "eyj",
    ]
    .iter()
    .any(|marker| value.contains(marker))
        || value
            .split_whitespace()
            .any(|word| word.len() > 128 && word.is_ascii())
}

fn emit(
    logger: &SdkLogger,
    context: &opentelemetry::Context,
    event: &'static str,
    body: String,
    request_id: &str,
    severity_text: &'static str,
    severity_number: Severity,
) {
    let _guard = context.clone().attach();
    let mut record = logger.create_log_record();
    record.set_event_name(event);
    record.add_attribute("raidzero.event", event);
    record.add_attribute("request_id", request_id.to_owned());
    record.set_severity_text(severity_text);
    record.set_severity_number(severity_number);
    record.set_body(body.into());
    logger.emit(record);
}

impl RequestLogger {
    /// wrap a request inside its server span. the last participant flushes one event.
    pub async fn scope<F: Future>(&self, request_id: String, future: F) -> F::Output {
        let event = self.logger.as_ref().and_then(|logger| {
            let context = tracing::Span::current().context();
            let sampled = context.span().span_context().is_sampled();
            sampled.then(|| {
                Arc::new(Event {
                    request_id: request_id.clone(),
                    logger: logger.clone(),
                    context,
                    fields: Mutex::default(),
                })
            })
        });
        CURRENT.scope((request_id, event), future).await
    }

    /// report a completed postgres operation using the driver's measured duration.
    /// pass only the original SQL template, never formatted SQL or bind values.
    pub fn postgres(&self, elapsed: Duration, failed: bool, sql: &str, prepared: bool) {
        let Some(tracer) = &self.tracer else { return };
        let parent = tracing::Span::current().context();
        if !parent.span().span_context().is_sampled() {
            return;
        }
        let end = SystemTime::now();
        let sql = sql.trim();
        let operation = match sql
            .split_ascii_whitespace()
            .next()
            .unwrap_or_default()
            .to_ascii_uppercase()
            .as_str()
        {
            "SELECT" => "SELECT",
            "INSERT" => "INSERT",
            "UPDATE" => "UPDATE",
            "DELETE" => "DELETE",
            "WITH" => "WITH",
            _ => "QUERY",
        };
        let id = request_id();
        let mut span = tracer
            .span_builder(format!("PostgreSQL {operation}"))
            .with_kind(SpanKind::Client)
            .with_start_time(end.checked_sub(elapsed).unwrap_or(end))
            .with_attributes([
                KeyValue::new("request_id", id.clone()),
                KeyValue::new("db.system.name", "postgresql"),
                KeyValue::new("db.operation.name", operation),
            ])
            .start_with_context(tracer, &parent);
        if failed {
            span.set_status(Status::error("PostgreSQL query failed"));
        }
        if let Some(logger) = &self.logger {
            if prepared && safe_template(sql) {
                let context = parent.with_span(span);
                let (sev_text, sev_num) = if failed {
                    ("ERROR", Severity::Error)
                } else {
                    ("INFO", Severity::Info)
                };
                emit(
                    logger,
                    &context,
                    "db.query",
                    sql.to_owned(),
                    &id,
                    sev_text,
                    sev_num,
                );
                context.span().end_with_timestamp(end);
                return;
            }
        }
        span.end_with_timestamp(end);
    }
}

// allow a narrow subset of prepared sql. digits must belong to bind placeholders.
// skip numeric literals, comments, string literals and dollar-quoted blocks entirely.
fn safe_template(sql: &str) -> bool {
    if sql.len() > 4096
        || !sql.contains("$1")
        || sql.contains("--")
        || sql.contains("/*")
        || sensitive(sql)
    {
        return false;
    }
    let mut bytes = sql.bytes().peekable();
    while let Some(c) = bytes.next() {
        match c {
            b'$' => {
                if !bytes.peek().is_some_and(u8::is_ascii_digit) {
                    return false;
                }
                while bytes.peek().is_some_and(u8::is_ascii_digit) {
                    bytes.next();
                }
            }
            b'a'..=b'z'
            | b'A'..=b'Z'
            | b'_'
            | b' '
            | b'"'
            | b','
            | b'.'
            | b'('
            | b')'
            | b'='
            | b'<'
            | b'>'
            | b'*'
            | b':' => {}
            _ => return false,
        }
    }
    true
}

/// accept only bounded opaque identifiers, never use them for authorization.
pub fn incoming_id(headers: &http::HeaderMap) -> String {
    headers
        .get("x-request-id")
        .and_then(|h| h.to_str().ok())
        .filter(|v| {
            if v.is_empty() || v.len() > 128 {
                return false;
            }
            !sensitive_id(v)
                && v.bytes()
                    .all(|b| b.is_ascii_alphanumeric() || b"._:-".contains(&b))
        })
        .map(str::to_owned)
        .unwrap_or_else(new_id)
}

fn new_id() -> String {
    format!("req-{}", uuid::Uuid::now_v7().simple())
}

/// one correlation id per operation, independent of sampling and trace export.
pub fn request_id() -> String {
    CURRENT
        .try_with(|(id, _)| id.clone())
        .ok()
        .filter(|s| !s.is_empty())
        .unwrap_or_else(new_id)
}

/// start a CLI invocation or MCP operation. nested calls retain the inbound id.
pub async fn operation<F: Future>(
    name: &'static str,
    http: Option<(&http::Method, &http::HeaderMap)>,
    future: F,
) -> F::Output {
    let id = http
        .map(|(_, headers)| incoming_id(headers))
        .unwrap_or_else(request_id);
    let span = tracing::info_span!(
        "operation",
        otel.name = name,
        otel.kind = if http.is_some() { "server" } else { "internal" },
        http.request.method = http.map(|(method, _)| method.as_str()),
        http.response.status_code = tracing::field::Empty,
        otel.status_code = tracing::field::Empty,
        request_id = %id,
    );
    if let Some((_, headers)) = http {
        crate::propagation::set_parent_from_headers(&span, headers);
    }
    CURRENT.scope((id, None), future).instrument(span).await
}

/// send a first-party request with its own client span. never use for signed storage URLs.
pub async fn send(
    name: &'static str,
    request: reqwest::RequestBuilder,
) -> reqwest::Result<reqwest::Response> {
    let id = request_id();
    let span = tracing::info_span!(
        "http.client",
        otel.name = name,
        otel.kind = "client",
        request_id = %id,
        otel.status_code = tracing::field::Empty,
        http.response.status_code = tracing::field::Empty,
    );
    async move {
        let mut headers = http::HeaderMap::new();
        crate::propagation::inject_current_context(&mut headers);
        if let Ok(value) = id.parse() {
            headers.insert("x-request-id", value);
        }
        let result = request.headers(headers).send().await;
        let current = tracing::Span::current();
        if let Ok(response) = &result {
            current.record(
                "http.response.status_code",
                i64::from(response.status().as_u16()),
            );
        }
        if result.as_ref().map_or(true, |r| {
            r.status().is_client_error() || r.status().is_server_error()
        }) {
            current.record("otel.status_code", "ERROR");
        }
        result
    }
    .instrument(span)
    .await
}

#[derive(serde::Deserialize)]
struct ClientContext {
    sent_ms: i64,
    mono_ms: i64,
    offset_min: i16,
    id: Option<String>,
    name: Option<String>,
    email: Option<String>,
}

// clocks are relative to the caller. never use them to timestamp server spans.
pub fn client_context(header: &http::HeaderValue) {
    if header.len() > 2304 {
        return;
    }
    let Ok(ctx) = serde_urlencoded::from_bytes::<ClientContext>(header.as_bytes()) else {
        return;
    };
    if ctx.sent_ms <= 0
        || ctx.sent_ms > 253402300799999
        || ctx.mono_ms < 0
        || !(-840..=840).contains(&ctx.offset_min)
    {
        return;
    }
    attribute("client.sent_ms", ctx.sent_ms);
    attribute("client.monotonic_ms", ctx.mono_ms);
    attribute("client.utc_offset_min", i64::from(ctx.offset_min));
    if ctx.id.is_some() || ctx.email.is_some() || ctx.name.is_some() {
        set("client.user", || {
            let fields = [("id", ctx.id), ("name", ctx.name), ("email", ctx.email)];
            fields
                .into_iter()
                .filter_map(|(key, value)| {
                    let value = value.filter(|v| {
                        !v.is_empty() && v.len() <= 2048 && !v.contains(char::is_control)
                    })?;
                    Some((key.to_owned(), serde_json::Value::String(value)))
                })
                .collect()
        });
    }
}

#[cfg(test)]
mod severity_tests {
    use super::*;

    fn fields_with_status(status: Option<u64>) -> Map<String, Value> {
        let mut fields = Map::new();
        if let Some(code) = status {
            fields.insert("http".into(), serde_json::json!({ "status": code }));
        }
        fields
    }

    #[test]
    fn request_severity_follows_http_status() {
        assert_eq!(
            request_severity(&fields_with_status(Some(503))),
            ("ERROR", Severity::Error)
        );
        assert_eq!(
            request_severity(&fields_with_status(Some(429))),
            ("WARN", Severity::Warn)
        );
        assert_eq!(
            request_severity(&fields_with_status(Some(200))),
            ("INFO", Severity::Info)
        );
        assert_eq!(
            request_severity(&fields_with_status(None)),
            ("INFO", Severity::Info)
        );
    }
}
