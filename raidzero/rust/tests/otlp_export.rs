//! end-to-end integration test for raidzero-otel against an in-process mock
//! OTLP/HTTP server verifying bearer auth, protobuf encoding, resource
//! attributes, spans, logs, and AI/GPU usage metrics.

use std::{
    sync::{Arc, Mutex},
    time::Duration,
};

use axum::{
    body::Bytes,
    extract::State,
    http::{header, HeaderMap, StatusCode},
    routing::post,
    Router,
};
use flate2::read::GzDecoder;
use opentelemetry_proto::tonic::collector::{
    logs::v1::{ExportLogsServiceRequest, ExportLogsServiceResponse},
    metrics::v1::{ExportMetricsServiceRequest, ExportMetricsServiceResponse},
    trace::v1::{ExportTraceServiceRequest, ExportTraceServiceResponse},
};
use prost::Message;
use std::io::Read;
use tracing_subscriber::layer::SubscriberExt;

#[derive(Default, Clone)]
struct Captured {
    traces: Arc<Mutex<Vec<ExportTraceServiceRequest>>>,
    logs: Arc<Mutex<Vec<ExportLogsServiceRequest>>>,
    metrics: Arc<Mutex<Vec<ExportMetricsServiceRequest>>>,
    auth_headers: Arc<Mutex<Vec<String>>>,
    content_types: Arc<Mutex<Vec<String>>>,
}

fn decode_body<T: Message + Default>(headers: &HeaderMap, body: &Bytes) -> T {
    let raw = if headers
        .get(header::CONTENT_ENCODING)
        .and_then(|v| v.to_str().ok())
        .is_some_and(|v| v.eq_ignore_ascii_case("gzip"))
    {
        let mut out = Vec::new();
        GzDecoder::new(body.as_ref()).read_to_end(&mut out).unwrap();
        out
    } else {
        body.to_vec()
    };
    T::decode(raw.as_slice()).expect("valid otlp protobuf")
}

fn record_headers(captured: &Captured, headers: &HeaderMap) {
    if let Some(auth) = headers
        .get(header::AUTHORIZATION)
        .and_then(|v| v.to_str().ok())
    {
        captured.auth_headers.lock().unwrap().push(auth.to_string());
    }
    if let Some(ct) = headers
        .get(header::CONTENT_TYPE)
        .and_then(|v| v.to_str().ok())
    {
        captured.content_types.lock().unwrap().push(ct.to_string());
    }
}

#[tokio::test(flavor = "multi_thread", worker_threads = 2)]
async fn exports_traces_logs_and_usage_metrics_as_protobuf_with_bearer_auth() {
    let captured = Captured::default();
    let app = Router::new()
        .route(
            "/api/otel/v1/traces",
            post(
                |State(cap): State<Captured>, headers: HeaderMap, body: Bytes| async move {
                    record_headers(&cap, &headers);
                    let req = decode_body::<ExportTraceServiceRequest>(&headers, &body);
                    cap.traces.lock().unwrap().push(req);
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "application/x-protobuf")],
                        ExportTraceServiceResponse::default().encode_to_vec(),
                    )
                },
            ),
        )
        .route(
            "/api/otel/v1/logs",
            post(
                |State(cap): State<Captured>, headers: HeaderMap, body: Bytes| async move {
                    record_headers(&cap, &headers);
                    let req = decode_body::<ExportLogsServiceRequest>(&headers, &body);
                    cap.logs.lock().unwrap().push(req);
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "application/x-protobuf")],
                        ExportLogsServiceResponse::default().encode_to_vec(),
                    )
                },
            ),
        )
        .route(
            "/api/otel/v1/metrics",
            post(
                |State(cap): State<Captured>, headers: HeaderMap, body: Bytes| async move {
                    record_headers(&cap, &headers);
                    let req = decode_body::<ExportMetricsServiceRequest>(&headers, &body);
                    cap.metrics.lock().unwrap().push(req);
                    (
                        StatusCode::OK,
                        [(header::CONTENT_TYPE, "application/x-protobuf")],
                        ExportMetricsServiceResponse::default().encode_to_vec(),
                    )
                },
            ),
        )
        .with_state(captured.clone());

    let listener = tokio::net::TcpListener::bind("127.0.0.1:0").await.unwrap();
    let addr = listener.local_addr().unwrap();
    tokio::spawn(async move {
        axum::serve(listener, app).await.unwrap();
    });

    let key = "rzi_test_key_00000000000000000000000000000000000";
    let cfg = raidzero_otel::Config::new(key, "icelab-api")
        .with_endpoint(format!("http://{addr}/api/otel"))
        .with_environment("staging")
        .with_service_version("0.1.0")
        .with_metrics_interval(Duration::from_secs(60));

    let (layers, guard) = raidzero_otel::build_layers(cfg).unwrap();
    let subscriber = tracing_subscriber::registry()
        .with(layers.trace_layer)
        .with(layers.log_layer);

    tracing::subscriber::with_default(subscriber, || {
        let span = tracing::info_span!("modal.embed_video", video.id = "vid-123");
        let _enter = span.enter();
        raidzero_otel::usage::record_gpu_job(&raidzero_otel::usage::GpuUsage {
            provider: "modal".into(),
            gpu_type: "L40S".into(),
            gpu_seconds: 12.5,
            job_id: Some("fc-01.abc".into()),
            region: Some("us-east".into()),
            cost_usd: Some(0.006775),
        });
        raidzero_otel::usage::record_llm_usage(&raidzero_otel::usage::LlmUsage {
            provider: "openai".into(),
            operation: "embeddings".into(),
            request_model: "text-embedding-3-small".into(),
            input_tokens: 1024,
            ..Default::default()
        });
        for (response_id, cost) in [("cost-only", 1.25), ("free-call", 0.0)] {
            raidzero_otel::usage::record_llm_usage(&raidzero_otel::usage::LlmUsage {
                provider: "openai".into(),
                request_model: "unknown-tokens".into(),
                response_id: Some(response_id.into()),
                cost_usd: Some(cost),
                ..Default::default()
            });
        }
    });

    // flush all signals from a blocking thread so OTel exporters can drive their HTTP futures.
    tokio::task::spawn_blocking(move || {
        guard.force_flush().unwrap();
        guard.shutdown().unwrap();
    })
    .await
    .unwrap();

    let auths = captured.auth_headers.lock().unwrap();
    assert!(
        !auths.is_empty(),
        "expected OTLP requests with Authorization header"
    );
    assert!(auths.iter().all(|h| h == &format!("Bearer {key}")));

    let cts = captured.content_types.lock().unwrap();
    assert!(cts
        .iter()
        .all(|ct| ct.starts_with("application/x-protobuf")));

    let traces = captured.traces.lock().unwrap();
    assert!(!traces.is_empty(), "expected exported traces");
    let span_names: Vec<&str> = traces
        .iter()
        .flat_map(|t| &t.resource_spans)
        .flat_map(|rs| &rs.scope_spans)
        .flat_map(|ss| &ss.spans)
        .map(|s| s.name.as_str())
        .collect();
    assert!(
        span_names.contains(&"modal.embed_video"),
        "span names: {span_names:?}"
    );

    let logs = captured.logs.lock().unwrap();
    assert!(!logs.is_empty(), "expected exported logs");

    use opentelemetry_proto::tonic::common::v1::any_value::Value;
    for (response_id, cost) in [("cost-only", 1.25), ("free-call", 0.0)] {
        let records: Vec<_> = logs
            .iter()
            .flat_map(|batch| &batch.resource_logs)
            .flat_map(|resource| &resource.scope_logs)
            .flat_map(|scope| &scope.log_records)
            .filter(|record| {
                record.attributes.iter().any(|attr| {
                    attr.key == "provider.job_id"
                        && attr.value.as_ref().and_then(|v| v.value.as_ref())
                            == Some(&Value::StringValue(response_id.into()))
                })
            })
            .collect();
        assert_eq!(records.len(), 1);
        for (key, expected) in [("usage.cost_usd", cost), ("usage.quantity", 0.0)] {
            assert!(records[0].attributes.iter().any(|attr| attr.key == key
                && attr.value.as_ref().and_then(|v| v.value.as_ref())
                    == Some(&Value::DoubleValue(expected))));
        }
    }

    let metrics = captured.metrics.lock().unwrap();
    assert!(!metrics.is_empty(), "expected exported metrics");
    let metric_names: Vec<&str> = metrics
        .iter()
        .flat_map(|m| &m.resource_metrics)
        .flat_map(|rm| &rm.scope_metrics)
        .flat_map(|sm| &sm.metrics)
        .map(|m| m.name.as_str())
        .collect();
    assert!(metric_names.contains(&raidzero_otel::usage::metrics::PROVIDER_USAGE_UNITS));
    assert!(metric_names.contains(&raidzero_otel::usage::metrics::PROVIDER_COST_USD));
    assert!(metric_names.contains(&raidzero_otel::usage::metrics::GEN_AI_TOKEN_USAGE));
}
