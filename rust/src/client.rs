//! `IceLabMedia` — the main async client for the ice lab media api.
//!
//! construct once, reuse across tasks. the underlying `reqwest::Client`
//! connection pool is shared, so cloning is cheap.

use std::collections::HashSet;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Arc;
use std::time::Duration;

use reqwest::{header, Client, StatusCode};
use tokio::time::Instant;

use crate::{
    error::IceLabMediaError,
    types::{
        AlertOptions, Asset, AssetListResponse, CreateMonitorRequest, IngestRequest,
        IngestResponse, Monitor, MonitorEvent, MonitorEventListResponse, MonitorListResponse,
        PrefixListResponse, SearchRequest, SearchResponse, Task, UpdateMonitorRequest,
    },
};

fn is_retryable_alert_error(error: &IceLabMediaError) -> bool {
    match error {
        IceLabMediaError::Http(_) => true,
        IceLabMediaError::Api { status, .. } => *status == 429 || *status >= 500,
        _ => false,
    }
}

/// async client for the ice lab media api.
///
/// ```no_run
/// # use icelab_media::IceLabMedia;
/// let client = IceLabMedia::new("https://api.icelab.sh", "your-api-key");
/// ```
#[derive(Clone, Debug)]
pub struct IceLabMedia {
    base_url: String,
    http: Client,
    started: Instant,
    identity: Option<header::HeaderValue>,
}

impl IceLabMedia {
    /// Creates a new IceLabMedia client configured with a base URL and API key.
    ///
    /// The provided `base_url` should not have a trailing slash. The `api_key` is attached to every request
    /// as a bearer token and is marked sensitive in the underlying HTTP client.
    ///
    /// # Examples
    ///
    /// ```
    /// use icelab_media::IceLabMedia;
    ///
    /// let client = IceLabMedia::new("https://api.example.com", "my-secret-key");
    /// ```
    pub fn new(base_url: impl Into<String>, api_key: impl Into<String>) -> Self {
        let mut auth_value = header::HeaderValue::from_str(&format!("Bearer {}", api_key.into()))
            .expect("api key must be a valid header value");
        auth_value.set_sensitive(true);

        let mut default_headers = header::HeaderMap::new();
        default_headers.insert(header::AUTHORIZATION, auth_value);
        let label = format!(
            "sdk-rust/{};os={};arch={};cpus={}",
            env!("CARGO_PKG_VERSION"),
            std::env::consts::OS,
            std::env::consts::ARCH,
            std::thread::available_parallelism().map_or(0, usize::from)
        );
        if let Ok(value) = header::HeaderValue::from_str(&label) {
            default_headers.insert("x-icelab-client", value);
        }

        let http = Client::builder()
            .default_headers(default_headers)
            .redirect(reqwest::redirect::Policy::none())
            .build()
            .expect("failed to build http client");

        Self {
            base_url: base_url.into(),
            http,
            started: Instant::now(),
            identity: None,
        }
    }

    /// Scope this client to an optional reported user. Empty fields are omitted by the API.
    pub fn with_user(mut self, id: &str, name: &str, email: &str) -> Self {
        let fields = [("id", id), ("name", name), ("email", email)];
        let form = form_urlencoded::Serializer::new(String::new())
            .extend_pairs(fields)
            .finish();
        self.identity = (form.len() <= 2048).then_some(form).and_then(|q| {
            let mut value = header::HeaderValue::from_str(&q).ok()?;
            value.set_sensitive(true);
            Some(value)
        });
        self
    }

    fn request(&self, method: reqwest::Method, url: String) -> reqwest::RequestBuilder {
        let now = chrono::Local::now();
        let mut context = format!(
            "sent_ms={}&mono_ms={}&offset_min={}",
            now.timestamp_millis(),
            self.started.elapsed().as_millis(),
            now.offset().local_minus_utc() / 60
        );
        if let Some(user) = self.identity.as_ref().and_then(|v| v.to_str().ok()) {
            context.push('&');
            context.push_str(user);
        }
        let mut value = header::HeaderValue::from_str(&context).expect("encoded request context");
        value.set_sensitive(true);
        self.http
            .request(method, url)
            .header("x-icelab-context", value)
    }

    // ─── internal helpers ─────────────────────────────────────────────────────

    /// Concatenates the client's base URL and the provided path into a single String.
    ///
    /// # Examples
    ///
    /// ```ignore
    /// let client = IceLabMedia { base_url: "https://api.example.com".to_string(), http: reqwest::Client::new() };
    /// let full = client.url("/api/v1/ingest");
    /// assert_eq!(full, "https://api.example.com/api/v1/ingest");
    /// ```
    fn url(&self, path: &str) -> String {
        format!("{}{}", self.base_url, path)
    }

    fn path_segment(value: &str) -> String {
        percent_encoding::utf8_percent_encode(value, percent_encoding::NON_ALPHANUMERIC).to_string()
    }

    /// Converts a non-success HTTP response into an `IceLabMediaError` and otherwise returns the original response.
    ///
    /// If the response status is not in the 2xx range, the function reads the response body (falling back to an empty body on read failure)
    /// and produces an `IceLabMediaError` constructed from the numeric status code and response bytes.
    ///
    /// # Returns
    ///
    /// `Ok(response)` when the response status is 2xx, `Err(IceLabMediaError::Api { .. })` containing the status and body otherwise.
    async fn check(response: reqwest::Response) -> Result<reqwest::Response, IceLabMediaError> {
        if response.status().is_success() {
            return Ok(response);
        }
        let status = response.status().as_u16();
        let body = response.bytes().await.unwrap_or_default();
        Err(IceLabMediaError::from_response(status, &body))
    }

    // ─── public API ───────────────────────────────────────────────────────────

    /// Submits a media source for ingestion and returns a task you can track.
    ///
    /// The request is sent to the service's ingest endpoint; the server responds with
    /// 202 Accepted and the returned `IngestResponse` contains the task identifier
    /// that can be retrieved with `get_task` or awaited via `poll_task`.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use icelab_media::{IceLabMedia, types::IngestRequest};
    ///
    /// #[tokio::main]
    /// async fn main() {
    ///     let client = IceLabMedia::new("https://api.example.com", "my-api-key");
    ///     let request = IngestRequest::from_url_with_asset_id("video-1", "https://example.com/video.mp4");
    ///     let response = client.ingest(&request).await.unwrap();
    ///     // response contains a task id to poll for progress
    /// }
    /// ```
    pub async fn ingest(
        &self,
        request: &IngestRequest,
    ) -> Result<IngestResponse, IceLabMediaError> {
        let response = self
            .request(reqwest::Method::POST, self.url("/api/v1/ingest"))
            .json(request)
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Fetches the current state of an ingest task.
    ///
    /// On success returns a `Task` parsed from the service's response.
    ///
    /// # Errors
    ///
    /// Returns `IceLabMediaError` if the HTTP request fails, the response has a non-success status, or the response body cannot be parsed as a `Task`.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use icelab_media::IceLabMedia;
    ///
    /// # async fn run() -> Result<(), Box<dyn std::error::Error>> {
    /// let client = IceLabMedia::new("https://api.example.com", "my-api-key");
    /// let task = client.get_task("task-id-123").await?;
    /// println!("task id: {}", task.task_id);
    /// # Ok(()) }
    /// ```
    pub async fn get_task(&self, task_id: impl Into<String>) -> Result<Task, IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::GET,
                self.url(&format!(
                    "/api/v1/tasks/{}",
                    Self::path_segment(&task_id.into())
                )),
            )
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Polls a task until it reaches a terminal state or the timeout elapses.
    ///
    /// Repeatedly fetches the task and returns it once its status is terminal (`ready` or `failed`).
    ///
    /// # Returns
    ///
    /// `Ok(Task)` when the task reaches a terminal state; `Err(IceLabMediaError::PollTimeout { task_id })` if the timeout elapses before a terminal state; other `Err(IceLabMediaError)` values if fetching the task fails.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use std::time::Duration;
    /// use icelab_media::IceLabMedia;
    ///
    /// # async fn doc_example() -> Result<(), Box<dyn std::error::Error>> {
    /// let client = IceLabMedia::new("https://api.example.com", "api-key");
    /// let task = client
    ///     .poll_task("my-task-id", Duration::from_secs(2), Duration::from_secs(60))
    ///     .await?;
    /// println!("final task status: {:?}", task.status);
    /// # Ok(()) }
    /// ```
    pub async fn poll_task(
        &self,
        task_id: impl Into<String>,
        interval: Duration,
        timeout: Duration,
    ) -> Result<Task, IceLabMediaError> {
        let task_id = task_id.into();
        let deadline = Instant::now() + timeout;

        loop {
            let task = self.get_task(&task_id).await?;
            if task.status.is_terminal() {
                return Ok(task);
            }
            if Instant::now() >= deadline {
                return Err(IceLabMediaError::PollTimeout {
                    task_id: task_id.clone(),
                });
            }
            tokio::time::sleep(interval).await;
        }
    }

    /// Lists assets with optional pagination.
    ///
    /// If `page` or `limit` is `None`, the server's default values are used. The response
    /// is parsed as an `AssetListResponse` on success; errors are returned as `IceLabMediaError`.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use icelab_media::client::IceLabMedia;
    ///
    /// // Create the client (example credentials)
    /// let client = IceLabMedia::new("https://api.example.com", "api-key");
    ///
    /// // Fetch the first page with up to 50 items
    /// let resp = tokio::runtime::Runtime::new().unwrap().block_on(async {
    ///     client.list_assets(None, Some(50)).await
    /// }).unwrap();
    /// assert!(resp.items.len() <= 50);
    /// ```
    pub async fn list_assets(
        &self,
        page: Option<u32>,
        limit: Option<u32>,
    ) -> Result<AssetListResponse, IceLabMediaError> {
        let mut request = self.request(reqwest::Method::GET, self.url("/api/v1/assets"));

        if let Some(p) = page {
            request = request.query(&[("page", p)]);
        }
        if let Some(l) = limit {
            request = request.query(&[("limit", l)]);
        }

        let response = request.send().await?;
        Ok(Self::check(response).await?.json().await?)
    }

    /// Retrieve an asset by its ID.
    ///
    /// On success returns the requested `Asset`. On error returns `IceLabMediaError`.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// # use icelab_media::IceLabMedia;
    /// #[tokio::main]
    /// async fn main() -> Result<(), Box<dyn std::error::Error>> {
    ///     let client = IceLabMedia::new("https://api.example.com", "my-api-key");
    ///     let asset = client.get_asset("asset-id").await?;
    ///     println!("{}", asset.asset_id());
    ///     Ok(())
    /// }
    /// ```
    pub async fn get_asset(&self, id: impl Into<String>) -> Result<Asset, IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::GET,
                self.url(&format!(
                    "/api/v1/assets/{}",
                    Self::path_segment(&id.into())
                )),
            )
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Soft-delete an asset by its ID.
    ///
    /// Sends a DELETE request to `/api/v1/assets/{id}`. The backend keeps the record but excludes it from list results.
    /// A successful deletion is indicated by HTTP 204 No Content.
    ///
    /// # Returns
    ///
    /// `Ok(())` if the server returns 204 No Content, `Err(IceLabMediaError)` otherwise.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use icelab_media::{IceLabMedia, IceLabMediaError};
    ///
    /// # async fn run() -> Result<(), IceLabMediaError> {
    /// let client = IceLabMedia::new("https://api.example.com", "api-key");
    /// client.delete_asset("asset-id").await?;
    /// # Ok(())
    /// # }
    /// ```
    pub async fn delete_asset(&self, id: impl Into<String>) -> Result<(), IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::DELETE,
                self.url(&format!(
                    "/api/v1/assets/{}",
                    Self::path_segment(&id.into())
                )),
            )
            .send()
            .await?;

        // 204 has no body — check status directly rather than trying to parse json
        let status = response.status();
        if status == StatusCode::NO_CONTENT {
            return Ok(());
        }
        let status_u16 = status.as_u16();
        let body = response.bytes().await.unwrap_or_default();
        Err(IceLabMediaError::from_response(status_u16, &body))
    }

    /// Perform a semantic search over ingested media and return matching results.
    ///
    /// Sends the provided search request to the service and returns the parsed search response.
    ///
    /// # Examples
    ///
    /// ```no_run
    /// use icelab_media::{IceLabMedia, types::SearchRequest};
    ///
    /// # async fn example() -> Result<(), Box<dyn std::error::Error>> {
    /// let client = IceLabMedia::new("https://api.example.com", "API_KEY");
    /// let request = SearchRequest::new("product launch");
    /// let response = client.search(&request).await?;
    /// // use `response`
    /// # Ok(())
    /// # }
    /// ```
    pub async fn search(
        &self,
        request: &SearchRequest,
    ) -> Result<SearchResponse, IceLabMediaError> {
        let response = self
            .request(reqwest::Method::POST, self.url("/api/v1/search"))
            .json(request)
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// List native transcript prefixes visible to this API key.
    pub async fn list_prefixes(&self) -> Result<PrefixListResponse, IceLabMediaError> {
        let response = self
            .request(reqwest::Method::GET, self.url("/api/v1/prefixes"))
            .send()
            .await?;
        Ok(Self::check(response).await?.json().await?)
    }

    // ─── monitors ────────────────────────────────────────────────────────────

    /// Create a new monitor.
    pub async fn create_monitor(
        &self,
        request: &CreateMonitorRequest,
    ) -> Result<Monitor, IceLabMediaError> {
        let response = self
            .request(reqwest::Method::POST, self.url("/api/v1/monitors"))
            .json(request)
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// List all monitors.
    pub async fn list_monitors(&self) -> Result<MonitorListResponse, IceLabMediaError> {
        let response = self
            .request(reqwest::Method::GET, self.url("/api/v1/monitors"))
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Fetch a single monitor by ID.
    pub async fn get_monitor(
        &self,
        monitor_id: impl Into<String>,
    ) -> Result<Monitor, IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::GET,
                self.url(&format!("/api/v1/monitors/{}", monitor_id.into())),
            )
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Update a monitor's fields (text, threshold, enabled, asset_class).
    pub async fn update_monitor(
        &self,
        monitor_id: impl Into<String>,
        request: &UpdateMonitorRequest,
    ) -> Result<Monitor, IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::PATCH,
                self.url(&format!("/api/v1/monitors/{}", monitor_id.into())),
            )
            .json(request)
            .send()
            .await?;

        Ok(Self::check(response).await?.json().await?)
    }

    /// Delete a monitor by ID.
    pub async fn delete_monitor(
        &self,
        monitor_id: impl Into<String>,
    ) -> Result<(), IceLabMediaError> {
        let response = self
            .request(
                reqwest::Method::DELETE,
                self.url(&format!("/api/v1/monitors/{}", monitor_id.into())),
            )
            .send()
            .await?;

        Self::check(response).await?;
        Ok(())
    }

    /// List events for a monitor with optional filtering and pagination.
    pub async fn list_monitor_events(
        &self,
        monitor_id: impl Into<String>,
        matched_only: Option<bool>,
        limit: Option<u64>,
        offset: Option<u64>,
    ) -> Result<MonitorEventListResponse, IceLabMediaError> {
        let mut request = self.request(
            reqwest::Method::GET,
            self.url(&format!("/api/v1/monitors/{}/events", monitor_id.into())),
        );

        if let Some(v) = matched_only {
            request = request.query(&[("matched_only", v.to_string())]);
        }
        if let Some(v) = limit {
            request = request.query(&[("limit", v.to_string())]);
        }
        if let Some(v) = offset {
            request = request.query(&[("offset", v.to_string())]);
        }

        let response = request.send().await?;
        Ok(Self::check(response).await?.json().await?)
    }

    /// High-level convenience: create a monitor, poll for matched events,
    /// invoke the callback for each new match, and clean up on stop.
    ///
    /// Returns an `AlertHandle` whose `stop()` method cancels polling and
    /// deletes the monitor.
    pub async fn alert(
        &self,
        text: &str,
        callback: impl Fn(MonitorEvent) + Send + 'static,
        interval: Duration,
        opts: AlertOptions,
    ) -> Result<AlertHandle, IceLabMediaError> {
        let mut req = CreateMonitorRequest::new(text);
        req.slug = opts.slug;
        req.project_id = opts.project_id;
        req.asset_class = opts.asset_class;
        req.threshold = opts.threshold;

        let monitor = self.create_monitor(&req).await?;
        let monitor_id = monitor.id.clone();

        let effective_interval = opts
            .interval_ms
            .map(Duration::from_millis)
            .unwrap_or(interval);

        let stop_flag = Arc::new(AtomicBool::new(false));
        let flag_clone = Arc::clone(&stop_flag);
        let client_clone = self.clone();
        let mid = monitor_id.clone();

        let task = tokio::spawn(async move {
            let mut checkpoint: Option<String> = None;
            let mut consecutive_failures = 0;
            while !flag_clone.load(Ordering::Relaxed) {
                let mut offset = 0u64;
                let limit = 100u64;
                let mut next_checkpoint: Option<String> = None;
                let mut seen_this_poll: HashSet<String> = HashSet::new();
                let mut pending_events: Vec<MonitorEvent> = Vec::new();
                let mut page_count = 0;
                let mut poll_error = None;

                'pages: loop {
                    if page_count >= 1_000 {
                        return Err(IceLabMediaError::AlertPaginationOverflow);
                    }
                    page_count += 1;
                    let resp = match client_clone
                        .list_monitor_events(&mid, Some(true), Some(limit), Some(offset))
                        .await
                    {
                        Ok(response) => response,
                        Err(error) => {
                            poll_error = Some(error);
                            break;
                        }
                    };
                    let fetched_count = resp.items.len() as u64;

                    if next_checkpoint.is_none() {
                        next_checkpoint = resp.items.first().map(|event| event.id.clone());
                    }

                    for event in resp.items {
                        if checkpoint.as_deref() == Some(event.id.as_str()) {
                            break 'pages;
                        }
                        if flag_clone.load(Ordering::Relaxed) {
                            return Ok(());
                        }
                        if seen_this_poll.insert(event.id.clone()) {
                            pending_events.push(event);
                        }
                    }

                    offset += fetched_count;
                    if fetched_count < limit || offset >= resp.total {
                        break;
                    }
                }

                if let Some(error) = poll_error {
                    consecutive_failures += 1;
                    if consecutive_failures >= 3 || !is_retryable_alert_error(&error) {
                        return Err(error);
                    }
                    tokio::time::sleep(effective_interval).await;
                    continue;
                }
                consecutive_failures = 0;

                for event in pending_events.into_iter().rev() {
                    if flag_clone.load(Ordering::Relaxed) {
                        return Ok(());
                    }
                    callback(event);
                }

                if next_checkpoint.is_some() {
                    checkpoint = next_checkpoint;
                }
                tokio::time::sleep(effective_interval).await;
            }

            Ok(())
        });

        Ok(AlertHandle {
            monitor_id,
            stop_flag,
            task,
            client: self.clone(),
        })
    }
}

/// handle returned by `IceLabMedia::alert()`. call `stop()` to cancel
/// polling and delete the underlying monitor.
pub struct AlertHandle {
    pub monitor_id: String,
    stop_flag: Arc<AtomicBool>,
    task: tokio::task::JoinHandle<Result<(), IceLabMediaError>>,
    client: IceLabMedia,
}

impl AlertHandle {
    /// stop polling and delete the monitor. consumes the handle.
    pub async fn stop(self) -> Result<(), IceLabMediaError> {
        self.stop_flag.store(true, Ordering::Relaxed);
        self.task.abort();
        let poll_result = match self.task.await {
            Ok(result) => result,
            Err(error) if error.is_cancelled() => Ok(()),
            Err(error) => Err(error.into()),
        };
        let delete_result = self.client.delete_monitor(&self.monitor_id).await;

        match (poll_result, delete_result) {
            (Ok(()), Ok(())) => Ok(()),
            (Err(polling), Ok(())) => Err(polling),
            (Ok(()), Err(cleanup)) => Err(cleanup),
            (Err(polling), Err(cleanup)) => Err(IceLabMediaError::AlertCleanup {
                polling: polling.to_string(),
                cleanup: cleanup.to_string(),
            }),
        }
    }
}
