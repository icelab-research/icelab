// the node entry end to end: the example service runs in its own process
// with `--import @raidzero/sdk/node/register` and no code changes, and what
// it does arrives at a mock otlp receiver when it exits. needs `pnpm build`.
import { execFile } from "node:child_process";
import { promisify } from "node:util";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain js helper shared with manual runs
import { startReceiver } from "../scripts/mock-receiver.mjs";

type Attrs = Record<string, unknown>;
type Received = {
  spans: { name: string; kind: number; traceId: string; spanId: string; parentSpanId: string; resource: Attrs; attributes: Attrs }[];
  logs: { severityText: string; body: unknown; traceId: string; resource: Attrs; attributes: Attrs }[];
  requests: { authorization: string; contentType: string }[];
  raw: Buffer[];
};
let receiver: { endpoint: string; received: Received; close: () => Promise<void> };

const run = (env: Record<string, string>, args = ["--import", "@raidzero/sdk/node/register", "examples/node.mjs"]) =>
  promisify(execFile)(process.execPath, args, {
    env: { PATH: process.env.PATH ?? "", OTEL_SERVICE_NAME: "example-api", ...env },
  });

const fromService = <T extends { resource: Attrs }>(records: T[], service: string) =>
  records.filter((r) => r.resource["service.name"] === service);

beforeAll(async () => {
  receiver = await startReceiver();
});
afterAll(() => receiver.close());

describe("node sdk", () => {
  it("stays off and out of the way without a key", async () => {
    const { stdout } = await run({});
    expect(stdout).toContain("status 200 ok");
    expect(receiver.received.requests).toHaveLength(0);
  });

  it("sends http spans, console logs and spend on exit", async () => {
    const { stdout } = await run({
      RAIDZERO_INGEST_KEY: "rzi_test",
      RAIDZERO_ENDPOINT: receiver.endpoint,
      RAIDZERO_ENVIRONMENT: "test",
      RAIDZERO_CAPTURE_CONSOLE: "true",
    });
    expect(stdout).toContain("status 200 ok");
    const { requests } = receiver.received;
    const spans = fromService(receiver.received.spans, "example-api");
    const logs = fromService(receiver.received.logs, "example-api");

    for (const request of requests) {
      expect(request.authorization).toBe("Bearer rzi_test");
      expect(request.contentType).toMatch(/^application\/x-protobuf/);
    }
    expect(spans[0]!.resource).toMatchObject({ "service.name": "example-api", "deployment.environment.name": "test" });
    expect(spans[0]!.resource).not.toHaveProperty("process.command_args");

    // the server span is a child of the fetch that called it: one trace across the hop.
    const server = spans.find((s) => s.kind === 2)!;
    const client = spans.find((s) => s.kind === 3 && s.traceId === server.traceId)!;
    expect(server.parentSpanId).toBe(client.spanId);
    expect(server.attributes["http.response.status_code"]).toBe(200);

    // the sdk never traces its own exports.
    expect(spans.filter((s) => String(s.attributes["server.port"]) === new URL(receiver.endpoint).port)).toHaveLength(0);

    const warning = logs.find((l) => l.severityText === "WARN")!;
    expect(String(warning.body)).toContain("slow path taken");
    expect(warning.traceId).toBe(server.traceId);

    const spend = logs.filter((l) => l.attributes.event === "provider.usage");
    expect(spend.map((l) => [l.attributes["usage.unit"], l.attributes["usage.quantity"]])).toEqual([
      ["input_token", 1200],
      ["output_token", 300],
    ]);
    expect(spend[0]!.traceId).toBe(server.traceId);
  });

  it("leaves the console alone unless asked", async () => {
    await run({ RAIDZERO_INGEST_KEY: "rzi_test", RAIDZERO_ENDPOINT: receiver.endpoint, OTEL_SERVICE_NAME: "quiet-api" });
    expect(fromService(receiver.received.spans, "quiet-api").length).toBeGreaterThan(0);
    const logs = fromService(receiver.received.logs, "quiet-api");
    expect(logs.filter((l) => l.severityText === "WARN")).toHaveLength(0);
    expect(logs.filter((l) => l.attributes.event === "provider.usage")).toHaveLength(2);
  });

  it("scrubs urls, credentials and secret fields from spans and logs", async () => {
    await run({ RAIDZERO_INGEST_KEY: "rzi_test", RAIDZERO_ENDPOINT: receiver.endpoint, OTEL_SERVICE_NAME: "scrub-api" }, [
      "--import",
      "./tests/fixtures/node-setup.mjs",
      "tests/fixtures/node-app.mjs",
    ]);
    const spans = fromService(receiver.received.spans, "scrub-api");
    const logs = fromService(receiver.received.logs, "scrub-api");
    // a server and a client span for each of the two requests.
    expect(spans.length).toBeGreaterThanOrEqual(4);
    // nothing secret crossed the wire: queries, fragments, url credentials,
    // path tokens (plain and percent-encoded), headers, cookies, passwords.
    const wire = Buffer.concat(receiver.received.raw).toString("latin1");
    for (const secret of ["tok_fetch", "tok_http", "q-fetch", "q-http", "frag", "s3cret-pass", "agent:", "sk_header_1", "YWdlbnQ6", "s3cret-cookie", "hunter2-pw", "fixture-secret"]) {
      expect(wire, secret).not.toContain(secret);
    }
    for (const span of spans) expect(span.attributes).not.toHaveProperty("url.query");
    const paths = spans.map((s) => s.attributes["url.path"] ?? s.attributes["url.full"]).filter(Boolean);
    expect(paths.some((p) => String(p).endsWith("/invite/[redacted]"))).toBe(true);
    const warnings = logs.filter((l) => l.severityText === "WARN").map((l) => String(l.body));
    expect(warnings).toHaveLength(7);
    // the logged path loses its query and its token; the object keeps its shape.
    expect(warnings[0]).toBe('request {"path":"/invite/[redacted]","headers":{"authorization":"[redacted]","cookie":"[redacted]"},"user":{"password":"[redacted]"}}');
    expect(warnings).toContain("Error: request failed https://example.test/path");
    expect(warnings).toContain("Error: request failed https://[::1]/x //host.test/x data:[redacted]");
    expect(warnings).toContain('pair {"cookie":"[redacted]"}');
    expect(warnings).toContain('headers {"cookie":"[redacted]"} {"authorization":"[redacted]"} {"set-cookie":"[redacted]"}');
    expect(spans.some((s) => String(s.attributes["url.path"]).endsWith("/reset/[redacted]"))).toBe(true);
    const own = spans.find((s) => s.name.startsWith("GET https://host.test"))!;
    expect(own.name).toBe("GET https://host.test/x");
    expect(own.attributes.values).toEqual(["Bearer [redacted]", "https://h.test/y"]);
  });

  it("starts once, and a failed shutdown still cleans up", async () => {
    const { stdout } = await run({}, ["tests/fixtures/node-lifecycle.mjs"]);
    expect(JSON.parse(stdout)).toEqual({ patched: true, samePromise: true, restored: true, restarted: false, rejections: [] });
  });

  it("stays off after an invalid or failed start, starts on the next init, and once across copies", async () => {
    const { stdout } = await run({ RAIDZERO_TEST_ENDPOINT: receiver.endpoint }, ["tests/fixtures/node-retry.mjs"]);
    expect(JSON.parse(stdout)).toEqual({ sameNoopPromise: true, rolledBack: true, started: true });
    const services = new Set([...receiver.received.spans, ...receiver.received.logs].map((r) => r.resource["service.name"]));
    for (const service of ["retry-invalid", "retry-query", "retry-failed", "second-copy"]) expect(services).not.toContain(service);
    const warnings = fromService(receiver.received.logs, "retry-api").filter((l) => l.severityText === "WARN");
    // one record per warning: the second copy didn't wrap the console again.
    expect(warnings.map((l) => l.body)).toEqual(["after retry", "after second copy"]);
    // node:http was imported before init, so the fetch client span is the one to expect.
    const clients = fromService(receiver.received.spans, "retry-api").filter((s) => s.kind === 3);
    expect(clients.map((s) => s.attributes["url.full"])).toEqual([expect.stringMatching(/\/after-retry$/)]);
  });
});
