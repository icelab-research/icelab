//! standardized AI & GPU provider usage telemetry helpers.
//!
//! records both span attributes (for per-trace / per-customer attribution) and
//! OTel counter metrics (`gen_ai.client.token.usage`, `provider.usage.units`,
//! `provider.cost.estimated_usd`) so Raidzero can aggregate spend across Modal,
//! OpenAI, Anthropic, TwelveLabs, and any custom external provider.

use opentelemetry::{global, KeyValue};

/// OTel GenAI semantic convention attribute names.
pub mod attrs {
    pub const GEN_AI_PROVIDER_NAME: &str = "gen_ai.provider.name";
    pub const GEN_AI_OPERATION_NAME: &str = "gen_ai.operation.name";
    pub const GEN_AI_REQUEST_MODEL: &str = "gen_ai.request.model";
    pub const GEN_AI_RESPONSE_MODEL: &str = "gen_ai.response.model";
    pub const GEN_AI_RESPONSE_ID: &str = "gen_ai.response.id";
    pub const GEN_AI_USAGE_INPUT_TOKENS: &str = "gen_ai.usage.input_tokens";
    pub const GEN_AI_USAGE_OUTPUT_TOKENS: &str = "gen_ai.usage.output_tokens";
    pub const GEN_AI_USAGE_CACHE_READ_TOKENS: &str = "gen_ai.usage.cache_read.input_tokens";
    pub const GEN_AI_USAGE_REASONING_TOKENS: &str = "gen_ai.usage.reasoning_tokens";

    /// generic external compute / GPU / media provider attributes.
    pub const PROVIDER_NAME: &str = "provider.name";
    pub const PROVIDER_RESOURCE: &str = "provider.resource";
    pub const PROVIDER_JOB_ID: &str = "provider.job_id";
    pub const PROVIDER_REGION: &str = "provider.region";
    pub const USAGE_QUANTITY: &str = "usage.quantity";
    pub const USAGE_UNIT: &str = "usage.unit";
    pub const USAGE_COST_USD: &str = "usage.cost_usd";
}

/// metric names exported for Raidzero spend aggregation.
pub mod metrics {
    pub const GEN_AI_TOKEN_USAGE: &str = "gen_ai.client.token.usage";
    pub const PROVIDER_USAGE_UNITS: &str = "provider.usage.units";
    pub const PROVIDER_COST_USD: &str = "provider.cost.estimated_usd";
}

/// token-based LLM or embedding call usage.
#[derive(Debug, Clone, Default)]
pub struct LlmUsage {
    pub provider: String,
    pub operation: String,
    pub request_model: String,
    pub response_model: Option<String>,
    pub response_id: Option<String>,
    pub input_tokens: u64,
    pub output_tokens: u64,
    pub cache_read_tokens: Option<u64>,
    pub reasoning_tokens: Option<u64>,
    /// optional exact or client-estimated USD cost; when absent, Raidzero prices
    /// usage server-side using the versioned rate card.
    pub cost_usd: Option<f64>,
}

/// GPU compute job usage (e.g. Modal, RunPod, Lambda, custom GPU workers).
#[derive(Debug, Clone, Default)]
pub struct GpuUsage {
    /// provider slug, e.g. `"modal"`, `"runpod"`.
    pub provider: String,
    /// GPU SKU / accelerator type, e.g. `"L40S"`, `"A100-80GB"`, `"H100"`.
    pub gpu_type: String,
    /// active GPU time in seconds.
    pub gpu_seconds: f64,
    /// external job/call identifier (e.g. Modal `fc-...` call ID) for idempotent dedup.
    pub job_id: Option<String>,
    pub region: Option<String>,
    /// optional exact USD cost if known by the caller.
    pub cost_usd: Option<f64>,
}

/// generic unit-based external provider usage (audio seconds, video seconds,
/// CPU seconds, predictions, API requests, etc.).
#[derive(Debug, Clone, Default)]
pub struct ProviderUsage {
    /// provider slug, e.g. `"modal"`, `"openai"`, `"twelvelabs"`, `"replicate"`.
    pub provider: String,
    /// resource or model identifier, e.g. `"whisper-1"`, `"gpu.l40s"`, `"marengo-2.7"`.
    pub resource: String,
    /// consumed quantity in `unit`.
    pub quantity: f64,
    /// unit name, e.g. `"gpu_second"`, `"audio_second"`, `"video_second"`, `"token"`, `"request"`.
    pub unit: String,
    /// optional external job/request ID for idempotent dedup & reconciliation.
    pub job_id: Option<String>,
    /// optional exact USD cost if known by the caller.
    pub cost_usd: Option<f64>,
}

/// records LLM token usage as OTel metrics (and on the active span when
/// matching fields are declared).
pub fn record_llm_usage(usage: &LlmUsage) {
    let meter = global::meter("raidzero.usage");
    let token_counter = meter
        .u64_counter(metrics::GEN_AI_TOKEN_USAGE)
        .with_unit("{token}")
        .with_description("GenAI token usage by provider, model, and token type")
        .build();

    let model = usage
        .response_model
        .as_deref()
        .unwrap_or(usage.request_model.as_str());
    let operation = if usage.operation.is_empty() {
        "chat"
    } else {
        usage.operation.as_str()
    };

    if usage.input_tokens > 0 {
        token_counter.add(
            usage.input_tokens,
            &[
                KeyValue::new(attrs::GEN_AI_PROVIDER_NAME, usage.provider.clone()),
                KeyValue::new(attrs::GEN_AI_OPERATION_NAME, operation.to_string()),
                KeyValue::new(attrs::GEN_AI_REQUEST_MODEL, model.to_string()),
                KeyValue::new("gen_ai.token.type", "input"),
            ],
        );
    }
    if usage.output_tokens > 0 {
        token_counter.add(
            usage.output_tokens,
            &[
                KeyValue::new(attrs::GEN_AI_PROVIDER_NAME, usage.provider.clone()),
                KeyValue::new(attrs::GEN_AI_OPERATION_NAME, operation.to_string()),
                KeyValue::new(attrs::GEN_AI_REQUEST_MODEL, model.to_string()),
                KeyValue::new("gen_ai.token.type", "output"),
            ],
        );
    }
    if let Some(cached) = usage.cache_read_tokens.filter(|&n| n > 0) {
        token_counter.add(
            cached,
            &[
                KeyValue::new(attrs::GEN_AI_PROVIDER_NAME, usage.provider.clone()),
                KeyValue::new(attrs::GEN_AI_OPERATION_NAME, operation.to_string()),
                KeyValue::new(attrs::GEN_AI_REQUEST_MODEL, model.to_string()),
                KeyValue::new("gen_ai.token.type", "cache_read"),
            ],
        );
    }
    if let Some(reasoning) = usage.reasoning_tokens.filter(|&n| n > 0) {
        token_counter.add(
            reasoning,
            &[
                KeyValue::new(attrs::GEN_AI_PROVIDER_NAME, usage.provider.clone()),
                KeyValue::new(attrs::GEN_AI_OPERATION_NAME, operation.to_string()),
                KeyValue::new(attrs::GEN_AI_REQUEST_MODEL, model.to_string()),
                KeyValue::new("gen_ai.token.type", "reasoning"),
            ],
        );
    }

    if let Some(cost_usd) = usage.cost_usd.filter(|c| c.is_finite() && *c >= 0.0) {
        record_cost_metric(&usage.provider, model, "token", cost_usd);
    }

    // emit one structured usage event per non-zero token category so ClickHouse's
    // provider_usage_events_from_logs_mv records separate input_token / output_token /
    // cache_read_token / reasoning_token rows.
    // when the caller supplied an explicit call-level `cost_usd` (including 0.0),
    // attach it to the first row and stamp `0.0` (not `-1.0`) on sibling rows so
    // server-side pricing never adds rate-card estimates on top of an exact call cost.
    let token_buckets: [(&str, u64); 4] = [
        ("input_token", usage.input_tokens),
        ("output_token", usage.output_tokens),
        ("cache_read_token", usage.cache_read_tokens.unwrap_or(0)),
        ("reasoning_token", usage.reasoning_tokens.unwrap_or(0)),
    ];
    let explicit_cost = usage.cost_usd.filter(|c| c.is_finite() && *c >= 0.0);
    let cost_only = explicit_cost.is_some() && token_buckets.iter().all(|(_, qty)| *qty == 0);
    let mut cost_emitted = false;
    for (unit, qty) in token_buckets {
        if qty == 0 && !(cost_only && unit == "input_token") {
            continue;
        }
        let cost = match explicit_cost {
            Some(c) if !cost_emitted => {
                cost_emitted = true;
                c
            }
            Some(_) => 0.0,
            None => -1.0,
        };
        tracing::info!(
            target: "raidzero.usage",
            event = "provider.usage",
            "provider.name" = %usage.provider,
            "provider.resource" = %model,
            "usage.quantity" = qty as f64,
            "usage.unit" = unit,
            "provider.job_id" = usage.response_id.as_deref().unwrap_or(""),
            "usage.cost_usd" = cost,
            "gen_ai.provider.name" = %usage.provider,
            "gen_ai.operation.name" = %operation,
            "gen_ai.request.model" = %usage.request_model,
            "gen_ai.response.model" = usage.response_model.as_deref().unwrap_or(""),
        );
    }
}

/// records GPU job usage (e.g. Modal L40S / A100 / H100 seconds).
pub fn record_gpu_job(usage: &GpuUsage) {
    let normalized_gpu = usage.gpu_type.trim().to_ascii_lowercase();
    let resource = if normalized_gpu.starts_with("gpu.") {
        normalized_gpu
    } else {
        format!("gpu.{normalized_gpu}")
    };
    record_provider_usage(&ProviderUsage {
        provider: usage.provider.clone(),
        resource,
        quantity: usage.gpu_seconds,
        unit: "gpu_second".to_string(),
        job_id: usage.job_id.clone(),
        cost_usd: usage.cost_usd,
    });
}

/// records generic external provider usage as OTel counter metrics and a
/// structured event attached to the active trace/span.
pub fn record_provider_usage(usage: &ProviderUsage) {
    if !usage.quantity.is_finite() || usage.quantity < 0.0 {
        return;
    }

    let meter = global::meter("raidzero.usage");
    let units_counter = meter
        .f64_counter(metrics::PROVIDER_USAGE_UNITS)
        .with_description("External AI/GPU provider usage quantity by provider, resource, and unit")
        .build();

    let mut kv = vec![
        KeyValue::new(attrs::PROVIDER_NAME, usage.provider.clone()),
        KeyValue::new(attrs::PROVIDER_RESOURCE, usage.resource.clone()),
        KeyValue::new(attrs::USAGE_UNIT, usage.unit.clone()),
    ];
    if let Some(job_id) = usage.job_id.as_deref().filter(|s| !s.is_empty()) {
        // job_id goes on the structured event/log (low cardinality on metrics).
        tracing::info!(
            target: "raidzero.usage",
            event = "provider.usage",
            "provider.name" = %usage.provider,
            "provider.resource" = %usage.resource,
            "usage.quantity" = usage.quantity,
            "usage.unit" = %usage.unit,
            "provider.job_id" = %job_id,
            "usage.cost_usd" = usage.cost_usd.unwrap_or(-1.0),
        );
    } else {
        tracing::info!(
            target: "raidzero.usage",
            event = "provider.usage",
            "provider.name" = %usage.provider,
            "provider.resource" = %usage.resource,
            "usage.quantity" = usage.quantity,
            "usage.unit" = %usage.unit,
            "usage.cost_usd" = usage.cost_usd.unwrap_or(-1.0),
        );
    }

    units_counter.add(usage.quantity, &kv);
    kv.clear();

    if let Some(cost_usd) = usage.cost_usd.filter(|c| c.is_finite() && *c >= 0.0) {
        record_cost_metric(&usage.provider, &usage.resource, &usage.unit, cost_usd);
    }
}

fn record_cost_metric(provider: &str, resource: &str, unit: &str, cost_usd: f64) {
    let meter = global::meter("raidzero.usage");
    let cost_counter = meter
        .f64_counter(metrics::PROVIDER_COST_USD)
        .with_unit("USD")
        .with_description("Estimated or reported external provider spend in USD")
        .build();
    cost_counter.add(
        cost_usd,
        &[
            KeyValue::new(attrs::PROVIDER_NAME, provider.to_string()),
            KeyValue::new(attrs::PROVIDER_RESOURCE, resource.to_string()),
            KeyValue::new(attrs::USAGE_UNIT, unit.to_string()),
        ],
    );
}
