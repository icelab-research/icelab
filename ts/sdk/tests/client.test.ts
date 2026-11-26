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
