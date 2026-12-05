use raidzero_otel::{usage, Config};

#[tokio::main]
async fn main() -> Result<(), Box<dyn std::error::Error>> {
    let Some(cfg) = Config::from_env("raidzero-rust-example")? else {
        eprintln!("Set RAIDZERO_INGEST_KEY=rzi_... to export telemetry.");
        return Ok(());
    };
    let guard = raidzero_otel::init(cfg)?;

    {
        let span = tracing::info_span!("example.modal_job", job.kind = "video_embed");
        let _entered = span.enter();
        usage::record_gpu_job(&usage::GpuUsage {
            provider: "modal".into(),
            gpu_type: "L40S".into(),
            gpu_seconds: 8.4,
            job_id: Some("fc-example-1".into()),
            ..Default::default()
        });
    }

    tokio::task::spawn_blocking(move || guard.shutdown()).await??;
    Ok(())
}
