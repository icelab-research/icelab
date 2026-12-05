//! SDK configuration, environment loading, and OTLP endpoint/header normalization.

use std::{collections::BTreeMap, fmt, time::Duration};

use url::Url;

use crate::Error;

/// default Raidzero OTLP/HTTP base endpoint. the SDK appends `/v1/traces`,
/// `/v1/logs`, and `/v1/metrics`.
pub const DEFAULT_ENDPOINT: &str = "https://api.raidzero.icu/api/otel";
pub const DEFAULT_ENVIRONMENT: &str = "production";
pub const DEFAULT_METRICS_INTERVAL: Duration = Duration::from_secs(15);
pub const DEFAULT_EXPORT_TIMEOUT: Duration = Duration::from_secs(10);

/// configuration for [`crate::init`] and [`crate::build_layers`].
/// only `ingest_key` and `service_name` are required; everything else has safe defaults.
#[derive(Clone)]
pub struct Config {
    /// ingest-only key (`rzi_...`) sent as `Authorization: Bearer <key>`.
    pub ingest_key: String,
    /// `service.name` resource attribute.
    pub service_name: String,
    /// base OTLP/HTTP URL (defaults to `https://api.raidzero.icu/api/otel`).
    pub endpoint: String,
    /// `deployment.environment.name` (defaults to `"production"`).
    pub environment: String,
    /// optional `service.version` resource attribute.
    pub service_version: Option<String>,
    /// parent-based trace head sampling ratio in `[0.0, 1.0]` (defaults to `1.0`).
    pub sample_ratio: f64,
    /// off switch. when false, initialization is a no-op and nothing is exported.
    pub enabled: bool,
    /// whether to export traces (defaults to `true`).
    pub enable_traces: bool,
    /// whether to export metrics (defaults to `true`).
    pub enable_metrics: bool,
    /// whether to export logs (defaults to `true`).
    pub enable_logs: bool,
    /// periodic metric export interval (defaults to `15s`).
    pub metrics_interval: Duration,
    /// HTTP timeout per OTLP export request (defaults to `10s`).
    pub export_timeout: Duration,
    /// extra resource attributes attached to every signal.
    pub attributes: BTreeMap<String, String>,
    /// extra HTTP headers sent on every export request. caller-supplied
    /// `Authorization` overrides the default bearer header from `ingest_key`.
    pub headers: BTreeMap<String, String>,
}

// redact ingest_key and headers so secrets never leak into logs.
impl fmt::Debug for Config {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        f.debug_struct("Config")
            .field("ingest_key", &"[REDACTED]")
            .field("service_name", &self.service_name)
            .field("endpoint", &self.endpoint)
            .field("environment", &self.environment)
            .field("service_version", &self.service_version)
            .field("sample_ratio", &self.sample_ratio)
            .field("enabled", &self.enabled)
            .field("enable_traces", &self.enable_traces)
            .field("enable_metrics", &self.enable_metrics)
            .field("enable_logs", &self.enable_logs)
            .field("metrics_interval", &self.metrics_interval)
            .field("export_timeout", &self.export_timeout)
            .field("attributes", &self.attributes)
            .field("headers_count", &self.headers.len())
            .finish()
    }
}

impl Config {
    /// creates a configuration with Raidzero defaults.
    pub fn new(ingest_key: impl Into<String>, service_name: impl Into<String>) -> Self {
        Self {
            ingest_key: ingest_key.into(),
            service_name: service_name.into(),
            endpoint: DEFAULT_ENDPOINT.to_string(),
            environment: DEFAULT_ENVIRONMENT.to_string(),
            service_version: None,
            sample_ratio: 1.0,
            enabled: true,
            enable_traces: true,
            enable_metrics: true,
            enable_logs: true,
            metrics_interval: DEFAULT_METRICS_INTERVAL,
            export_timeout: DEFAULT_EXPORT_TIMEOUT,
            attributes: BTreeMap::new(),
            headers: BTreeMap::new(),
        }
    }

    /// loads configuration from standard Raidzero environment variables:
    /// - `RAIDZERO_INGEST_KEY` (if unset or blank, returns `Ok(None)`)
    /// - `RAIDZERO_ENDPOINT` (optional; defaults to `https://api.raidzero.icu/api/otel`)
    /// - `RAIDZERO_ENVIRONMENT` (optional; defaults to `"production"`)
    /// - `RAIDZERO_ENABLED` (optional; `"0"` / `"false"` disables export)
    /// - `RAIDZERO_SAMPLE_RATIO` (optional; float in `[0.0, 1.0]`)
    pub fn from_env(service_name: impl Into<String>) -> Result<Option<Self>, Error> {
        let key = std::env::var("RAIDZERO_INGEST_KEY")
            .ok()
            .map(|v| v.trim().to_string())
            .filter(|v| !v.is_empty());
        let Some(ingest_key) = key else {
            return Ok(None);
        };

        let mut cfg = Self::new(ingest_key, service_name);
        if let Ok(endpoint) = std::env::var("RAIDZERO_ENDPOINT") {
            let trimmed = endpoint.trim();
            if !trimmed.is_empty() {
                cfg.endpoint = trimmed.to_string();
            }
        }
        if let Ok(env) = std::env::var("RAIDZERO_ENVIRONMENT") {
            let trimmed = env.trim();
            if !trimmed.is_empty() {
                cfg.environment = trimmed.to_string();
            }
        }
        if let Ok(enabled) = std::env::var("RAIDZERO_ENABLED") {
            let lower = enabled.trim().to_ascii_lowercase();
            if matches!(lower.as_str(), "0" | "false" | "off" | "no") {
                cfg.enabled = false;
            }
        }
        if let Ok(ratio) = std::env::var("RAIDZERO_SAMPLE_RATIO") {
            let trimmed = ratio.trim();
            if !trimmed.is_empty() {
                let parsed = trimmed
                    .parse::<f64>()
                    .map_err(|_| Error::InvalidSampleRatio(f64::NAN))?;
                cfg.sample_ratio = parsed;
            }
        }
        cfg.validate()?;
        Ok(Some(cfg))
    }

    pub fn with_endpoint(mut self, endpoint: impl Into<String>) -> Self {
        self.endpoint = endpoint.into();
        self
    }

    pub fn with_environment(mut self, environment: impl Into<String>) -> Self {
        self.environment = environment.into();
        self
    }

    pub fn with_service_version(mut self, version: impl Into<String>) -> Self {
        self.service_version = Some(version.into());
        self
    }

    pub fn with_sample_ratio(mut self, ratio: f64) -> Self {
        self.sample_ratio = ratio;
        self
    }

    pub fn with_enabled(mut self, enabled: bool) -> Self {
        self.enabled = enabled;
        self
    }

    pub fn with_metrics_interval(mut self, interval: Duration) -> Self {
        self.metrics_interval = interval;
        self
    }

    pub fn with_export_timeout(mut self, timeout: Duration) -> Self {
        self.export_timeout = timeout;
        self
    }

    pub fn with_attribute(mut self, key: impl Into<String>, value: impl Into<String>) -> Self {
        self.attributes.insert(key.into(), value.into());
        self
    }

    pub fn with_header(mut self, name: impl Into<String>, value: impl Into<String>) -> Self {
        self.headers.insert(name.into(), value.into());
        self
    }

    /// validates required fields, URL structure, and sampling bounds.
    pub fn validate(&self) -> Result<(), Error> {
        if !self.enabled {
            return Ok(());
        }
        if self.service_name.trim().is_empty() {
            return Err(Error::MissingServiceName);
        }
        if self.ingest_key.trim().is_empty() && !self.has_custom_authorization() {
            return Err(Error::MissingIngestKey);
        }
        validate_endpoint(&self.endpoint)?;
        if !self.sample_ratio.is_finite() || !(0.0..=1.0).contains(&self.sample_ratio) {
            return Err(Error::InvalidSampleRatio(self.sample_ratio));
        }
        Ok(())
    }

    /// builds the signal URL (e.g. `https://api.raidzero.icu/api/otel/v1/traces`)
    /// without doubling trailing slashes.
    pub(crate) fn signal_url(&self, signal: &str) -> String {
        let base = self.endpoint.trim_end_matches('/');
        format!("{base}/v1/{signal}")
    }

    /// merges `Authorization: Bearer <ingest_key>` with caller-supplied headers,
    /// letting a caller header replace `Authorization` case-insensitively.
    pub(crate) fn export_headers(&self) -> std::collections::HashMap<String, String> {
        let mut merged = std::collections::HashMap::new();
        if !self.ingest_key.trim().is_empty() {
            merged.insert(
                "Authorization".to_string(),
                format!("Bearer {}", self.ingest_key.trim()),
            );
        }
        for (name, value) in &self.headers {
            merged.retain(|existing, _| !existing.eq_ignore_ascii_case(name));
            merged.insert(name.clone(), value.clone());
        }
        merged
    }

    fn has_custom_authorization(&self) -> bool {
        self.headers
            .keys()
            .any(|k| k.eq_ignore_ascii_case("authorization"))
    }
}

fn validate_endpoint(raw: &str) -> Result<(), Error> {
    let parsed = Url::parse(raw).map_err(|_| Error::InvalidEndpoint(raw.to_string()))?;
    if !matches!(parsed.scheme(), "http" | "https") || parsed.host_str().is_none() {
        return Err(Error::InvalidEndpoint(raw.to_string()));
    }
    if parsed.query().is_some() || parsed.fragment().is_some() {
        return Err(Error::InvalidEndpoint(raw.to_string()));
    }
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn signal_url_trims_trailing_slashes() {
        let cfg =
            Config::new("rzi_test", "svc").with_endpoint("https://api.raidzero.icu/api/otel///");
        assert_eq!(
            cfg.signal_url("traces"),
            "https://api.raidzero.icu/api/otel/v1/traces"
        );
        assert_eq!(
            cfg.signal_url("metrics"),
            "https://api.raidzero.icu/api/otel/v1/metrics"
        );
        assert_eq!(
            cfg.signal_url("logs"),
            "https://api.raidzero.icu/api/otel/v1/logs"
        );
    }

    #[test]
    fn export_headers_override_authorization_case_insensitively() {
        let cfg =
            Config::new("rzi_default", "svc").with_header("authorization", "Bearer rzi_custom");
        let headers = cfg.export_headers();
        assert_eq!(headers.len(), 1);
        assert_eq!(
            headers.get("authorization").map(String::as_str),
            Some("Bearer rzi_custom")
        );
    }

    #[test]
    fn validate_rejects_bad_endpoint_and_ratio() {
        assert!(matches!(
            Config::new("rzi_test", "svc")
                .with_endpoint("https://api.raidzero.icu/api/otel?x=1")
                .validate(),
            Err(Error::InvalidEndpoint(_))
        ));
        assert!(matches!(
            Config::new("rzi_test", "svc")
                .with_sample_ratio(1.5)
                .validate(),
            Err(Error::InvalidSampleRatio(_))
        ));
        assert!(Config::new("", "").with_enabled(false).validate().is_ok());
    }

    #[test]
    fn debug_redacts_ingest_key() {
        let cfg = Config::new("rzi_super_secret_token", "svc");
        let rendered = format!("{cfg:?}");
        assert!(!rendered.contains("rzi_super_secret_token"));
        assert!(rendered.contains("[REDACTED]"));
    }
}
