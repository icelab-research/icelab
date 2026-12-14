//! OTLP/HTTP protobuf pipeline wiring: managed `init` and composable `build_layers`.

use std::sync::{
    atomic::{AtomicBool, Ordering},
    Arc,
};

use async_trait::async_trait;
use bytes::Bytes;
use opentelemetry::{global, trace::TracerProvider as _, KeyValue};
use opentelemetry_appender_tracing::layer::OpenTelemetryTracingBridge;
use opentelemetry_http::{HttpClient, HttpError};
use opentelemetry_otlp::{
    LogExporter, MetricExporter, Protocol, SpanExporter, WithExportConfig, WithHttpConfig,
};
use opentelemetry_sdk::{
    logs::SdkLoggerProvider,
    metrics::{PeriodicReader, SdkMeterProvider},
    propagation::TraceContextPropagator,
    trace::{Sampler, SdkTracerProvider},
    Resource,
};
use tracing::Subscriber;
use tracing_opentelemetry::OpenTelemetryLayer;
use tracing_subscriber::{
    layer::SubscriberExt, registry::LookupSpan, util::SubscriberInitExt, EnvFilter,
};

use crate::{Config, Error};

/// owns the active OpenTelemetry providers. call [`Guard::shutdown`] before
/// exiting so buffered traces, metrics, and logs flush cleanly.
pub struct Guard {
    tracer_provider: Option<SdkTracerProvider>,
    meter_provider: Option<SdkMeterProvider>,
    logger_provider: Option<SdkLoggerProvider>,
    closed: Arc<AtomicBool>,
}

impl Guard {
    /// build spans with explicit timestamps on this pipeline.
    pub(crate) fn tracer(
        &self,
        scope: &'static str,
    ) -> Option<opentelemetry_sdk::trace::SdkTracer> {
        self.tracer_provider
            .as_ref()
            .map(|provider| provider.tracer(scope))
    }

    /// emit structured log bodies directly, bypassing process-wide subscribers.
    pub(crate) fn logger(&self, scope: &'static str) -> Option<opentelemetry_sdk::logs::SdkLogger> {
        use opentelemetry::logs::LoggerProvider as _;
        self.logger_provider
            .as_ref()
            .map(|provider| provider.logger(scope))
    }

    /// creates an inert guard used when telemetry is disabled.
    pub fn disabled() -> Self {
        Self {
            tracer_provider: None,
            meter_provider: None,
            logger_provider: None,
            closed: Arc::new(AtomicBool::new(true)),
        }
    }

    /// returns true when at least one signal exporter is active.
    pub fn is_enabled(&self) -> bool {
        self.tracer_provider.is_some()
            || self.meter_provider.is_some()
            || self.logger_provider.is_some()
    }

    /// flushes ended spans, pending metrics, and buffered logs.
    pub fn force_flush(&self) -> Result<(), Error> {
        let mut errors = Vec::new();
        if let Some(tp) = &self.tracer_provider {
            if let Err(e) = tp.force_flush() {
                errors.push(format!("traces: {e}"));
            }
        }
        if let Some(mp) = &self.meter_provider {
            if let Err(e) = mp.force_flush() {
                errors.push(format!("metrics: {e}"));
            }
        }
        if let Some(lp) = &self.logger_provider {
            if let Err(e) = lp.force_flush() {
                errors.push(format!("logs: {e}"));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(Error::Shutdown(errors.join("; ")))
        }
    }

    /// flushes and shuts down all providers. idempotent.
    pub fn shutdown(&self) -> Result<(), Error> {
        if self.closed.swap(true, Ordering::SeqCst) {
            return Ok(());
        }
        let mut errors = Vec::new();
        if let Some(tp) = &self.tracer_provider {
            if let Err(e) = tp.shutdown() {
                errors.push(format!("traces: {e}"));
            }
        }
        if let Some(mp) = &self.meter_provider {
            if let Err(e) = mp.shutdown() {
                errors.push(format!("metrics: {e}"));
            }
        }
        if let Some(lp) = &self.logger_provider {
            if let Err(e) = lp.shutdown() {
                errors.push(format!("logs: {e}"));
            }
        }
        if errors.is_empty() {
            Ok(())
        } else {
            Err(Error::Shutdown(errors.join("; ")))
        }
    }
}

impl Drop for Guard {
    fn drop(&mut self) {
        let _ = self.shutdown();
    }
}

/// composable `tracing_subscriber` layers returned by [`build_layers`] for
/// applications that own their own global subscriber.
pub struct Layers<S>
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    pub trace_layer: Option<OpenTelemetryLayer<S, opentelemetry_sdk::trace::Tracer>>,
    pub log_layer:
        Option<OpenTelemetryTracingBridge<SdkLoggerProvider, opentelemetry_sdk::logs::SdkLogger>>,
    pub meter_provider: Option<SdkMeterProvider>,
}

/// trace-only layer for commands and stdio servers.
/// create local spans for propagation. only read exporter settings when explicitly enabled.
pub fn client_layer<S>(
    service: &'static str,
    export: bool,
) -> (
    OpenTelemetryLayer<S, opentelemetry_sdk::trace::SdkTracer>,
    Guard,
)
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    if let Some(mut cfg) = export
        .then(|| Config::from_env(service).ok().flatten())
        .flatten()
    {
        cfg.enable_logs = false;
        cfg.enable_metrics = false;
        if let Ok((
            Layers {
                trace_layer: Some(layer),
                ..
            },
            guard,
        )) = server_layers(cfg)
        {
            return (layer, guard);
        }
    }
    global::set_text_map_propagator(TraceContextPropagator::new());
    let provider = SdkTracerProvider::builder().build();
    let layer = tracing_opentelemetry::layer().with_tracer(provider.tracer(service));
    let mut guard = Guard::disabled();
    guard.tracer_provider = Some(provider);
    guard.closed.store(false, Ordering::Release);
    (layer, guard)
}

/// builds Raidzero OTLP providers and `tracing_subscriber` layers without
/// touching the global subscriber.
///
/// registers the W3C `TraceContextPropagator` and global meter provider when
/// metrics are enabled so [`crate::usage`] helpers work out of the box.
pub fn build_layers<S>(config: Config) -> Result<(Layers<S>, Guard), Error>
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    let sampler = Sampler::ParentBased(Box::new(Sampler::TraceIdRatioBased(config.sample_ratio)));
    layers_with_sampler(config, sampler)
}

/// public ingress owns its sampling budget even when a remote client sets the sampled flag.
pub fn server_layers<S>(config: Config) -> Result<(Layers<S>, Guard), Error>
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    let sampler = IngressSampler(Sampler::TraceIdRatioBased(config.sample_ratio));
    layers_with_sampler(config, sampler)
}

// use fresh entropy at the public boundary without changing the distributed trace id.
// downstream local spans follow the decision made for the server span.
#[derive(Clone, Debug)]
struct IngressSampler(Sampler);

impl opentelemetry_sdk::trace::ShouldSample for IngressSampler {
    fn should_sample(
        &self,
        parent: Option<&opentelemetry::Context>,
        trace_id: opentelemetry::trace::TraceId,
        name: &str,
        kind: &opentelemetry::trace::SpanKind,
        attributes: &[KeyValue],
        links: &[opentelemetry::trace::Link],
    ) -> opentelemetry::trace::SamplingResult {
        use opentelemetry::trace::TraceContextExt;
        use opentelemetry_sdk::trace::{IdGenerator, RandomIdGenerator};
        if let Some(cx) = parent.filter(|cx| cx.has_active_span()) {
            let span = cx.span();
            let context = span.span_context();
            if !context.is_remote() {
                let sampler = if context.is_sampled() {
                    Sampler::AlwaysOn
                } else {
                    Sampler::AlwaysOff
                };
                return sampler.should_sample(parent, trace_id, name, kind, attributes, links);
            }
        }
        self.0.should_sample(
            parent,
            RandomIdGenerator::default().new_trace_id(),
            name,
            kind,
            attributes,
            links,
        )
    }
}

fn layers_with_sampler<S>(
    config: Config,
    sampler: impl opentelemetry_sdk::trace::ShouldSample + 'static,
) -> Result<(Layers<S>, Guard), Error>
where
    S: Subscriber + for<'span> LookupSpan<'span>,
{
    config.validate()?;
    if !config.enabled {
        return Ok((
            Layers {
                trace_layer: None,
                log_layer: None,
                meter_provider: None,
            },
            Guard::disabled(),
        ));
    }

    let resource = build_resource(&config);
    let headers = config.export_headers();

    // opentelemetry_sdk 0.28 drives batch/periodic exporters on dedicated OS
    // threads without a Tokio reactor; bridge reqwest onto the caller's Tokio
    // runtime so we never need reqwest::blocking's hidden runtime (which panics
    // if dropped inside an async context).
    let http_client = TokioHttpClient::new(config.export_timeout)?;

    let (tracer_provider, trace_layer) = if config.enable_traces {
        let exporter = SpanExporter::builder()
            .with_http()
            .with_http_client(http_client.clone())
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(config.signal_url("traces"))
            .with_headers(headers.clone())
            .with_timeout(config.export_timeout)
            .build()
            .map_err(|e| Error::ExporterBuild(format!("traces: {e}")))?;

        let provider = SdkTracerProvider::builder()
            .with_resource(resource.clone())
            .with_sampler(sampler)
            .with_batch_exporter(exporter)
            .build();
        let tracer = provider.tracer("raidzero-otel");
        let layer = tracing_opentelemetry::layer().with_tracer(tracer);
        (Some(provider), Some(layer))
    } else {
        (None, None)
    };

    let meter_provider = if config.enable_metrics {
        let exporter = MetricExporter::builder()
            .with_http()
            .with_http_client(http_client.clone())
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(config.signal_url("metrics"))
            .with_headers(headers.clone())
            .with_timeout(config.export_timeout)
            .build()
            .map_err(|e| Error::ExporterBuild(format!("metrics: {e}")))?;

        let reader = PeriodicReader::builder(exporter)
            .with_interval(config.metrics_interval)
            .build();
        let provider = SdkMeterProvider::builder()
            .with_resource(resource.clone())
            .with_reader(reader)
            .build();
        global::set_meter_provider(provider.clone());
        Some(provider)
    } else {
        None
    };

    let (logger_provider, log_layer) = if config.enable_logs {
        let exporter = LogExporter::builder()
            .with_http()
            .with_http_client(http_client)
            .with_protocol(Protocol::HttpBinary)
            .with_endpoint(config.signal_url("logs"))
            .with_headers(headers)
            .with_timeout(config.export_timeout)
            .build()
            .map_err(|e| Error::ExporterBuild(format!("logs: {e}")))?;

        let provider = SdkLoggerProvider::builder()
            .with_resource(resource)
            .with_batch_exporter(exporter)
            .build();
        let layer = OpenTelemetryTracingBridge::new(&provider);
        (Some(provider), Some(layer))
    } else {
        (None, None)
    };

    global::set_text_map_propagator(TraceContextPropagator::new());

    let guard = Guard {
        tracer_provider,
        meter_provider: meter_provider.clone(),
        logger_provider,
        closed: Arc::new(AtomicBool::new(false)),
    };
    let layers = Layers {
        trace_layer,
        log_layer,
        meter_provider,
    };
    Ok((layers, guard))
}

/// managed initialization: builds OTLP exporters and installs a global
/// `tracing_subscriber` with `EnvFilter` + stdout fmt + Raidzero trace/log layers.
///
/// if your application already builds its own `tracing_subscriber::Registry`,
/// use [`build_layers`] instead.
pub fn init(config: Config) -> Result<Guard, Error> {
    init_with_filter(
        config,
        EnvFilter::try_from_default_env().unwrap_or_else(|_| EnvFilter::new("info")),
    )
}

/// like [`init`], with an explicit [`EnvFilter`].
pub fn init_with_filter(config: Config, filter: EnvFilter) -> Result<Guard, Error> {
    let (layers, guard) = build_layers(config)?;
    tracing_subscriber::registry()
        .with(filter)
        .with(tracing_subscriber::fmt::layer())
        .with(layers.trace_layer)
        .with(layers.log_layer)
        .try_init()
        .map_err(|e| Error::SubscriberInit(e.to_string()))?;
    Ok(guard)
}

fn build_resource(config: &Config) -> Resource {
    let mut attrs = vec![
        KeyValue::new("deployment.environment.name", config.environment.clone()),
        KeyValue::new("telemetry.sdk.name", "raidzero-otel"),
        KeyValue::new("telemetry.sdk.version", env!("CARGO_PKG_VERSION")),
        KeyValue::new("telemetry.sdk.language", "rust"),
        KeyValue::new("os.type", std::env::consts::OS),
        KeyValue::new("host.arch", std::env::consts::ARCH),
    ];
    if let Ok(count) = std::thread::available_parallelism() {
        attrs.push(KeyValue::new("host.cpu.logical.count", count.get() as i64));
    }
    if let Some(version) = &config.service_version {
        attrs.push(KeyValue::new("service.version", version.clone()));
    }
    for (k, v) in &config.attributes {
        attrs.push(KeyValue::new(k.clone(), v.clone()));
    }
    Resource::builder()
        .with_service_name(config.service_name.clone())
        .with_attributes(attrs)
        .build()
}

#[derive(Debug, Clone)]
struct TokioHttpClient {
    client: reqwest::Client,
    handle: tokio::runtime::Handle,
}

impl TokioHttpClient {
    fn new(timeout: std::time::Duration) -> Result<Self, Error> {
        let handle = tokio::runtime::Handle::try_current().map_err(|_| {
            Error::ExporterBuild(
                "raidzero_otel must be initialized inside a Tokio runtime".to_string(),
            )
        })?;
        let client = reqwest::Client::builder()
            .timeout(timeout)
            .build()
            .map_err(|e| Error::ExporterBuild(format!("http client: {e}")))?;
        Ok(Self { client, handle })
    }
}

#[async_trait]
impl HttpClient for TokioHttpClient {
    async fn send_bytes(
        &self,
        request: http::Request<Bytes>,
    ) -> Result<http::Response<Bytes>, HttpError> {
        let client = self.client.clone();
        self.handle
            .spawn(async move {
                let (parts, body) = request.into_parts();
                let mut builder = client.request(parts.method, parts.uri.to_string());
                for (name, value) in &parts.headers {
                    builder = builder.header(name, value);
                }
                let response = builder.body(body).send().await?;
                let status = response.status();
                let headers = response.headers().clone();
                let bytes = response.bytes().await?;
                let mut out = http::Response::builder().status(status);
                if let Some(out_headers) = out.headers_mut() {
                    *out_headers = headers;
                }
                out.body(bytes).map_err(Into::<HttpError>::into)
            })
            .await
            .map_err(|e| Box::new(e) as HttpError)?
    }
}
