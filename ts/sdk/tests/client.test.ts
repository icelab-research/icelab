import { expect, test } from "bun:test";
import {
  IceLabMedia,
  IceLabMediaError,
  IceLabMediaPollTimeoutError,
  IceLabMediaRequestTimeoutError,
} from "../src/index.js";

test("API failures use the public Ice Lab error type", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async () => new Response(
    JSON.stringify({ error: { code: "unauthorized", message: "invalid key" } }),
    { status: 401, headers: { "content-type": "application/json" } },
  )) as typeof fetch;
  try {
    const client = new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "test-key" });
    await expect(client.search({ query: "video" })).rejects.toBeInstanceOf(IceLabMediaError);
    await expect(client.search({ query: "video" })).rejects.toMatchObject({
      name: "IceLabMediaError", code: "unauthorized", status: 401,
    });
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("timeouts expose the canonical public error names", () => {
  expect(new IceLabMediaRequestTimeoutError(100).name).toBe("IceLabMediaRequestTimeoutError");
  expect(new IceLabMediaPollTimeoutError("task-1", 100).name).toBe("IceLabMediaPollTimeoutError");
});

test("file ingest uses direct /api/v1/ingest/sessions without leaking bearer token to storage", async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; method: string; headers: Record<string, string>; body: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const headers = (init?.headers ?? {}) as Record<string, string>;
    calls.push({ url, method: init?.method ?? "GET", headers, body: init?.body });
    if (url.endsWith("/api/v1/ingest/sessions")) {
      return Response.json({
        session_id: "sess-1",
        asset_id: "clip-1",
        parts: [{ part_number: 1, url: "https://silo.example.test/put/1" }],
        chunk_size_bytes: 5 * 1024 * 1024,
        multipart: false,
        expires_at: "2099-01-01T00:00:00Z",
      });
    }
    if (url.startsWith("https://silo.example.test/put/")) {
      return new Response(null, { status: 200, headers: { ETag: '"etag-1"' } });
    }
    if (url.endsWith("/api/v1/ingest/sessions/sess-1/complete")) {
      return Response.json({ document_id: "doc-1", job_id: "job-1" });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;

  try {
    const client = new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "sk_secret" });
    const res = await client.ingest({
      source: "file",
      asset_id: "clip-1",
      asset_class: "idx",
      file: new Uint8Array([1, 2, 3, 4]),
      filename: "clip.mp4",
      content_type: "video/mp4",
      recorded_at: "2026-12-06T10:00:00Z",
      file_last_modified_ms: 1700000000000,
    });
    expect(res).toEqual({ asset_id: "clip-1", task_id: "job-1", status: "pending" });
    expect(calls.map((c) => c.url)).toEqual([
      "https://api.example.test/api/v1/ingest/sessions",
      "https://silo.example.test/put/1",
      "https://api.example.test/api/v1/ingest/sessions/sess-1/complete",
    ]);
    const createPayload = JSON.parse(String(calls[0]?.body));
    expect(createPayload.recorded_at).toBe("2026-12-06T10:00:00Z");
    expect(createPayload.file_last_modified_ms).toBe(1700000000000);
    expect(calls[1]?.headers.Authorization).toBeUndefined();
    expect(calls[1]?.headers["Content-Type"]).toBe("video/mp4");
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("s3 ingest normalizes legacy s3_key to canonical bucket_key on the wire", async () => {
  const originalFetch = globalThis.fetch;
  let sent: Record<string, unknown> = {};
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    sent = JSON.parse(String(init?.body ?? "{}"));
    return Response.json({ asset_id: "a1", task_id: "t1", status: "pending" });
  }) as typeof fetch;
  try {
    const client = new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "sk_secret" });
    await client.ingest({ source: "s3", asset_id: "a1", s3_key: "raw/a1.mp4" });
    expect(sent.bucket_key).toBe("raw/a1.mp4");
    expect(sent.s3_key).toBeUndefined();
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("file ingest forwards media_kind and returns existing task without uploading bytes", async () => {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; body: unknown }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    calls.push({ url: String(input), body: init?.body });
    return Response.json({
      session_id: "",
      asset_id: "audio-1",
      parts: [],
      chunk_size_bytes: 0,
      existing: { document_id: "doc-old", job_id: "job-old", status: "ready" },
      expires_at: "2099-01-01T00:00:00Z",
    });
  }) as typeof fetch;
  try {
    const client = new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "sk_secret" });
    const res = await client.ingest({
      source: "file",
      asset_id: "audio-1",
      file: new Uint8Array([1, 2, 3]),
      filename: "audio.bin",
      media_type: "audio",
    });
    expect(res).toEqual({ asset_id: "audio-1", task_id: "job-old", status: "ready" });
    expect(calls).toHaveLength(1);
    const createPayload = JSON.parse(String(calls[0]?.body));
    expect(createPayload.media_kind).toBe("audio");
    expect(createPayload.reuse_existing).toBe(true);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("file ingest applies timeoutMs to storage PUTs and surfaces IceLabMediaRequestTimeoutError", async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/v1/ingest/sessions")) {
      return Response.json({
        session_id: "sess-t",
        asset_id: "slow-1",
        parts: [{ part_number: 1, url: "https://silo.example.test/put/slow" }],
        chunk_size_bytes: 5 * 1024 * 1024,
        multipart: false,
        expires_at: "2099-01-01T00:00:00Z",
      });
    }
    if (url.includes("/put/slow")) {
      return new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          const err = new Error("aborted");
          err.name = "AbortError";
          reject(err);
        });
      });
    }
    return new Response(null, { status: 204 });
  }) as typeof fetch;
  try {
    const client = new IceLabMedia({
      baseUrl: "https://api.example.test",
      apiKey: "sk_secret",
      timeoutMs: 30,
    });
    await expect(
      client.ingest({
        source: "file",
        asset_id: "slow-1",
        file: new Uint8Array([1, 2, 3]),
        filename: "slow.mp4",
      }),
    ).rejects.toBeInstanceOf(IceLabMediaRequestTimeoutError);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test("file ingest stops scheduling remaining parts and settles active workers before DELETE", async () => {
  const originalFetch = globalThis.fetch;
  const startedParts: number[] = [];
  let activeWorkers = 0;
  let activeAtDelete = -1;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.endsWith("/api/v1/ingest/sessions")) {
      return Response.json({
        session_id: "sess-fail",
        asset_id: "multi-1",
        parts: [1, 2, 3, 4, 5].map((n) => ({
          part_number: n,
          url: `https://silo.example.test/put/${n}`,
        })),
        chunk_size_bytes: 2,
        multipart: true,
        expires_at: "2099-01-01T00:00:00Z",
      });
    }
    if (url.startsWith("https://silo.example.test/put/")) {
      const partNo = Number(url.split("/").pop());
      startedParts.push(partNo);
      activeWorkers++;
      try {
        if (partNo === 1) {
          return new Response("boom", { status: 500 });
        }
        await new Promise((resolve) => setTimeout(resolve, 25));
        return new Response(null, { status: 200, headers: { ETag: `"e-${partNo}"` } });
      } finally {
        activeWorkers--;
      }
    }
    if (init?.method === "DELETE") {
      activeAtDelete = activeWorkers;
      return new Response(null, { status: 204 });
    }
    return new Response("unexpected", { status: 500 });
  }) as typeof fetch;
  try {
    const client = new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "sk_secret" });
    await expect(
      client.ingest({
        source: "file",
        asset_id: "multi-1",
        file: new Uint8Array(10),
        filename: "multi.mp4",
      }),
    ).rejects.toBeInstanceOf(IceLabMediaError);
    expect(startedParts).not.toContain(5);
    expect(activeAtDelete).toBe(0);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

/** swaps global fetch for one test, recording every request it sees. */
async function withFetch(
  respond: (url: string, init: RequestInit) => Response,
  run: (calls: { url: string; init: RequestInit }[]) => Promise<void>,
): Promise<void> {
  const originalFetch = globalThis.fetch;
  const calls: { url: string; init: RequestInit }[] = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init: init ?? {} });
    return respond(url, init ?? {});
  }) as typeof fetch;
  try {
    await run(calls);
  } finally {
    globalThis.fetch = originalFetch;
  }
}

const client = () => new IceLabMedia({ baseUrl: "https://api.example.test", apiKey: "test-key" });

test("search sends the new options as snake_case wire fields", async () => {
  const body = {
    search_query_id: "q1",
    results: [{
      clip_id: "d1:0:1000", document_id: "d1", index: null, score: 0.9, start_ms: 0, end_ms: 1000, match_type: "visual",
      provenance: [{ source: "visual" }, { source: "screen_text", snippet: "ERR_42" }],
      deep_links: { hls_seek_url: "https://x.test/v.mp4#t=0.000,1.000" },
    }],
    page_info: { total: 1, page: 1, limit: 10 },
    processing: [{
      document_id: "d2", asset_id: "a2", project_id: null, index: null,
      searchable_until_ms: 5000, duration_ms: 10000,
    }],
    heatbar: [0.1, 0.9],
    clusters: [{ cluster_id: 0, medoid_clip_id: "d1:0:1000:0", member_clip_ids: ["d1:0:1000:0"], cohesion: 1.0 }],
    grounded_answer: { text: "it drops [1]", citations: [1], removed_citations: [], cause_after_event: false },
  };
  await withFetch(() => Response.json(body), async (calls) => {
    const res = await client().search({
      query: "gripper drops the cup",
      image_url: "https://x.test/frame.jpg",
      clip_ref: { video_id: "d0", start_ms: 0, end_ms: 2000 },
      feedback: { positive_ids: ["d1"], negative_ids: ["d2"] },
      accuracy: "high",
      answer: true,
      group_by_episode: true,
      exclude_source_episode: true,
      export_format: "lerobot_jsonl",
    });
    expect(calls[0]?.url).toBe("https://api.example.test/api/v1/search");
    expect(JSON.parse(String(calls[0]?.init.body))).toEqual({
      query: "gripper drops the cup",
      image_url: "https://x.test/frame.jpg",
      clip_ref: { video_id: "d0", start_ms: 0, end_ms: 2000 },
      feedback: { positive_ids: ["d1"], negative_ids: ["d2"] },
      accuracy: "high",
      answer: true,
      group_by_episode: true,
      exclude_source_episode: true,
      export_format: "lerobot_jsonl",
    });
    expect(res.results[0]?.clip_id).toBe("d1:0:1000");
    expect(res.clusters?.[0]?.member_clip_ids).toEqual(["d1:0:1000:0"]);
    expect(res.grounded_answer?.text).toBe("it drops [1]");
    expect(res.heatbar).toEqual([0.1, 0.9]);
  });
});

test("a plain search body is unchanged", async () => {
  await withFetch(
    () => Response.json({ search_query_id: "q", results: [], page_info: { total: 0, page: 1, limit: 10 } }),
    async (calls) => {
      await client().search({ query: "video", asset_class: "c", limit: 5 });
      expect(JSON.parse(String(calls[0]?.init.body))).toEqual({ query: "video", asset_class: "c", limit: 5 });
    },
  );
});

test("search refuses stream: true", async () => {
  await withFetch(() => Response.json({}), async (calls) => {
    await expect(client().search({ query: "x", stream: true })).rejects.toBeInstanceOf(TypeError);
    expect(calls.length).toBe(0);
  });
});

test("searchStream yields server-sent events across torn chunks and ignores unterminated EOF frames", async () => {
  const chunks = [
    'event: hits\r\ndata: {"results":[{"document_id":"d1"}]}\r',
    "\n\n: keep-alive\n\nevent: answer\ndata: line one\n",
    'data: line two\n\ndata: {"done":true}\n\nevent: reasoning_done\ndata: {"partial":',
  ];
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      for (const chunk of chunks) controller.enqueue(new TextEncoder().encode(chunk));
      controller.close();
    },
  });
  await withFetch(
    () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
    async (calls) => {
      const events = [];
      for await (const event of client().searchStream({ query: "x", answer: true })) events.push(event);
      expect(events).toEqual([
        { event: "hits", data: { results: [{ document_id: "d1" }] } },
        { event: "answer", data: "line one\nline two" },
        { event: "message", data: { done: true } },
      ]);
      const sent = JSON.parse(String(calls[0]?.init.body));
      expect(sent).toEqual({ query: "x", answer: true, stream: true });
      expect((calls[0]?.init.headers as Record<string, string>).Accept).toBe("text/event-stream");
    },
  );
});

test("searchStream cancels the underlying stream on early break", async () => {
  let cancelled = false;
  const stream = new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(new TextEncoder().encode('event: hits\ndata: {"ok":true}\n\n'));
    },
    cancel() {
      cancelled = true;
    },
  });
  await withFetch(
    () => new Response(stream, { headers: { "content-type": "text/event-stream" } }),
    async () => {
      const seen = [];
      for await (const event of client().searchStream({ query: "x" })) {
        seen.push(event);
        break;
      }
      expect(seen).toEqual([{ event: "hits", data: { ok: true } }]);
      expect(cancelled).toBe(true);
    },
  );
});

test("searchStream refuses export_format: lerobot_jsonl", async () => {
  await withFetch(() => Response.json({}), async (calls) => {
    const run = async () => {
      for await (const _ of client().searchStream({
        query: "x",
        export_format: "lerobot_jsonl" as unknown as "json",
      })) {
        // unreachable
      }
    };
    await expect(run()).rejects.toBeInstanceOf(TypeError);
    expect(calls.length).toBe(0);
  });
});

test("searchStream refuses a 200 that is not text/event-stream", async () => {
  await withFetch(
    () => Response.json({ search_query_id: "q", results: [] }),
    async () => {
      const run = async () => {
        for await (const _ of client().searchStream({ query: "x" })) {
          // unreachable
        }
      };
      await expect(run()).rejects.toBeInstanceOf(IceLabMediaError);
      await expect(run()).rejects.toMatchObject({ code: "invalid_stream_response", status: 200 });
    },
  );
});

test("searchStream raises API errors before reading events", async () => {
  await withFetch(
    () => Response.json({ error: { code: "rate_limited", message: "slow down" } }, { status: 429 }),
    async () => {
      const run = async () => {
        for await (const _ of client().searchStream({ query: "x" })) {
          // unreachable
        }
      };
      await expect(run()).rejects.toMatchObject({ name: "IceLabMediaError", code: "rate_limited", status: 429 });
    },
  );
});
