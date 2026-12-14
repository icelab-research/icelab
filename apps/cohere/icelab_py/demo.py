"""
full ingest → poll → search flow shown twice:
  run_sync_demo   — uses IceLabMedia (blocking)
  run_async_demo  — uses AsyncIceLabMedia (awaitable)
"""

import hashlib
import time

from icelab import AsyncIceLabMedia, IceLabMedia, PollTaskOptions, UrlIngestRequest

from .config import config

POLL_OPTIONS: PollTaskOptions = {"interval_ms": 1500, "timeout_ms": 300_000}


def url_request(url: str) -> UrlIngestRequest:
    # Reuse the same asset on retries and across both demo clients.
    digest = hashlib.sha256(url.encode()).hexdigest()[:16]
    return {"source": "url", "url": url, "asset_id": f"python-example-{digest}"}


def _ms_to_time(ms: int) -> str:
    """
    Convert a duration in milliseconds to a minutes:seconds string.
    
    Parameters:
        ms (int): Duration in milliseconds.
    
    Returns:
        str: Time formatted as "M:SS" where minutes have no leading zeros and seconds are zero-padded to two digits.
    """
    s = ms // 1000
    return f"{s // 60}:{s % 60:02d}"


def run_sync_demo(url: str, query: str) -> None:
    """
    Run a synchronous end-to-end demo: ingest a media URL, wait for processing, then search the asset for a query and print results.
    
    Performs an ingest of the given media URL, polls the resulting task until it completes or fails, then executes a search for the provided query and prints scored match results to stdout.
    
    Parameters:
        url (str): Public URL of the media asset to ingest.
        query (str): Text query to search for in the processed asset.
    """
    client = IceLabMedia(api_key=config.api_key, base_url=config.base_url)

    print(f"  ingesting {url}")
    resp = client.ingest(url_request(url))
    print(f"  ✓ asset_id={resp.asset_id}  task_id={resp.task_id}")

    print("  ⏳ polling ", end="", flush=True)
    t0 = time.time()
    task = client.poll_task(resp.task_id, POLL_OPTIONS)
    elapsed = time.time() - t0

    if task.status == "failed":
        raise RuntimeError(f"indexing failed: {task.error}")

    print(f"\r  ✓ ready  ({elapsed:.1f}s)")

    print(f"  🔍 searching: \"{query}\"")
    results = client.search({"query": query, "asset_ids": [resp.asset_id]})
    if not results.results:
        print("  (no results)")
    for i, r in enumerate(results.results, 1):
        start, end = _ms_to_time(r.start_ms), _ms_to_time(r.end_ms)
        print(f"  {i}. score={r.score:.2f}  {start}–{end}  {r.match_type}")


async def run_async_demo(url: str, query: str) -> None:
    """
    Run an asynchronous end-to-end demo that ingests a media URL, waits for processing to complete, and searches the resulting asset.
    
    Performs an ingest of the given URL, polls the ingestion task until it succeeds or fails, prints asset and task identifiers and progress, and then executes a search for the provided query printing scored matches with human-readable start/end timestamps. A failed task raises RuntimeError before search.
    
    Parameters:
        url (str): Source URL of the media to ingest.
        query (str): Search query to run against the processed asset.
    """
    async with AsyncIceLabMedia(api_key=config.api_key, base_url=config.base_url) as client:
        print(f"  ingesting {url}")
        resp = await client.ingest(url_request(url))
        print(f"  ✓ asset_id={resp.asset_id}  task_id={resp.task_id}")

        print("  ⏳ polling ", end="", flush=True)
        t0 = time.time()
        task = await client.poll_task(resp.task_id, POLL_OPTIONS)
        elapsed = time.time() - t0

        if task.status == "failed":
            raise RuntimeError(f"indexing failed: {task.error}")

        print(f"\r  ✓ ready  ({elapsed:.1f}s)")

        print(f"  🔍 searching: \"{query}\"")
        results = await client.search({"query": query, "asset_ids": [resp.asset_id]})
        if not results.results:
            print("  (no results)")
        for i, r in enumerate(results.results, 1):
            start, end = _ms_to_time(r.start_ms), _ms_to_time(r.end_ms)
            print(f"  {i}. score={r.score:.2f}  {start}–{end}  {r.match_type}")
