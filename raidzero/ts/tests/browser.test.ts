// the browser entry end to end, in real chromium, against a mock otlp
// receiver: what the page does on its own arrives as protobuf, with the
// ingest key as a bearer token.
import { createServer, type Server } from "node:http";
import { build } from "esbuild";
import { chromium, type Browser } from "playwright-core";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
// @ts-expect-error plain js helper shared with manual runs
import { startReceiver } from "../scripts/mock-receiver.mjs";

type Attrs = Record<string, unknown>;
type Received = {
  spans: { name: string; traceId: string; spanId: string; resource: Attrs; attributes: Attrs }[];
  logs: { severityText: string; body: unknown; eventName: string; resource: Attrs; attributes: Attrs }[];
  requests: { authorization: string; contentType: string }[];
  raw: Buffer[];
};

type Receiver = { endpoint: string; received: Received; close: () => Promise<void> };
let receiver: Receiver;
// the lifecycle and size scenarios report here, so the main page's records stay apart.
let scenarioReceiver: Receiver;
let browser: Browser;
const results: Record<string, Record<string, unknown>> = {};
const servers: Server[] = [];
const apiHeaders: (string | undefined)[] = [];

async function listen(server: Server): Promise<string> {
  servers.push(server);
  await new Promise<void>((done) => server.listen(0, "127.0.0.1", done));
  return `http://127.0.0.1:${(server.address() as { port: number }).port}`;
}

beforeAll(async () => {
  receiver = await startReceiver();
  scenarioReceiver = await startReceiver();
  // a collector that is down: every export fails.
  const down = await listen(
    createServer((req, res) => {
      res
        .writeHead(req.method === "OPTIONS" ? 204 : 500, {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "authorization, content-type",
        })
        .end();
    }),
  );
  const endpointFor = (path: string) =>
    path === "/flaky" ? `${down}/api/otel` : ["/restart", "/oversized", "/retry"].includes(path) ? scenarioReceiver.endpoint : receiver.endpoint;
  // the app's api, on another origin. it fails, so the request shows up as an error.
  const api = await listen(
    createServer((req, res) => {
      if (req.method !== "OPTIONS") apiHeaders.push(req.headers.traceparent as string | undefined);
      res
        .writeHead(req.method === "OPTIONS" ? 204 : 500, {
          "access-control-allow-origin": "*",
          "access-control-allow-headers": "traceparent, content-type",
          "access-control-allow-methods": "GET, POST",
        })
        .end();
    }),
  );
  const bundle = await build({
    entryPoints: ["tests/fixtures/page.ts"],
    bundle: true,
    format: "esm",
    write: false,
  });
  const script = bundle.outputFiles[0]!.text;
  const page = await listen(
    createServer((req, res) => {
      if (req.url === "/app.js") {
        res.writeHead(200, { "content-type": "text/javascript" }).end(script);
        return;
      }
      res.writeHead(200, { "content-type": "text/html" }).end(
        `<!doctype html><title>t</title><h1>hello</h1>` +
          `<script>window.raidzeroTest = ${JSON.stringify({ endpoint: endpointFor(new URL(req.url ?? "/", "http://x").pathname), api })}</script>` +
          `<script type="module" src="/app.js"></script>`,
      );
    }),
  );
  browser = await chromium.launch();
  const profile = await browser.newContext();
  const tab = await profile.newPage();
  await tab.goto(`${page}/start?invite=secret`);
  await tab.waitForSelector("body[data-done]");
  await tab.click("h1"); // an interaction, so web-vitals can settle lcp and inp.
  await tab.waitForTimeout(300);
  // hiding the page is when web-vitals reports, and when the sdk flushes.
  await tab.evaluate(() => {
    Object.defineProperty(document, "visibilityState", { configurable: true, get: () => "hidden" });
    document.dispatchEvent(new Event("visibilitychange"));
  });
  await tab.evaluate(() => window.finish());
  // a second tab that leaves by full navigation: its telemetry still arrives.
  const leaving = await profile.newPage();
  await leaving.goto(`${page}/leaving`);
  await leaving.waitForSelector("body[data-done]");
  await leaving.goto("about:blank");

  const scenarios = await browser.newContext();
  for (const path of ["/flaky", "/restart", "/oversized", "/retry"]) {
    const tab = await scenarios.newPage();
    await tab.goto(`${page}${path}`);
    const result = await tab.waitForSelector("body[data-result]", { timeout: 15000 });
    results[path] = JSON.parse((await result.getAttribute("data-result")) ?? "{}");
  }
});

afterAll(async () => {
  await browser?.close();
  await receiver?.close();
  await scenarioReceiver?.close();
  for (const server of servers) server.close();
});

describe("browser sdk in chromium", () => {
  it("authenticates every export with the ingest key, as protobuf", () => {
    const { requests } = receiver.received;
    expect(requests.length).toBeGreaterThan(0);
    for (const request of requests) {
      expect(request.authorization).toBe("Bearer rzi_test");
      expect(request.contentType).toMatch(/^application\/x-protobuf/);
    }
  });

  it("gives each tab its own session and the browser one installation", () => {
    const { spans, logs } = receiver.received;
    const resources = [...spans, ...logs].map((r) => r.resource);
    const sessions = new Set(resources.map((r) => r["session.id"]));
    expect(sessions.size).toBe(2);
    for (const session of sessions) expect(session).toMatch(/^[0-9a-f-]{36}$/);
    expect(new Set(resources.map((r) => r["app.installation.id"])).size).toBe(1);
    expect(resources[0]).toMatchObject({ "service.name": "web", "deployment.environment.name": "test" });
  });

  it("traces fetch and xhr with traceparent, status and no query string", () => {
    const http = receiver.received.spans.filter((s) => s.attributes["http.request.method"]);
    const fetchSpan = http.find((s) => s.attributes["http.request.method"] === "GET")!;
    const xhrSpan = http.find((s) => s.attributes["http.request.method"] === "POST")!;
    expect(String(fetchSpan.attributes["url.full"])).toMatch(/\/orders$/);
    expect(String(xhrSpan.attributes["url.full"])).toMatch(/\/cart$/);
    expect(fetchSpan.attributes["http.response.status_code"]).toBe(500);
    expect(fetchSpan.attributes["user.id"]).toBe("user_1");
    expect(apiHeaders).toContain(`00-${fetchSpan.traceId}-${fetchSpan.spanId}-01`);
    expect(apiHeaders).toContain(`00-${xhrSpan.traceId}-${xhrSpan.spanId}-01`);
  });

  it("never traces its own exports", () => {
    for (const span of receiver.received.spans) {
      expect(String(span.attributes["url.full"] ?? "")).not.toContain(receiver.endpoint);
    }
  });

  it("records the first page and route changes, paths only", () => {
    const routes = receiver.received.spans.filter((s) => s.name === "route.change");
    expect(routes.map((s) => s.attributes["url.path"])).toEqual(["/start", "/invite/[redacted]", "/orders/7", "/leaving"]);
  });

  it("runs every recorded string through redact", () => {
    const { spans, logs } = receiver.received;
    const everything = JSON.stringify([spans, logs]);
    expect(everything).not.toContain("tok_123");
    expect(logs.find((l) => l.body === "opened /invite/[redacted]")?.attributes["url.path"]).toBe("/invite/[redacted]");
  });

  it("records uncaught errors, unhandled rejections and console output", () => {
    const { logs } = receiver.received;
    const exceptions = logs.filter((l) => l.eventName === "exception").map((l) => l.attributes);
    expect(exceptions).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ "exception.type": "RangeError", "exception.message": "boom" }),
        expect.objectContaining({ "exception.message": "nobody caught me", "url.path": "/orders/7" }),
      ]),
    );
    expect(logs.find((l) => l.body === "payment failed TypeError: card declined")).toMatchObject({
      severityText: "ERROR",
      attributes: { "exception.type": "TypeError", "user.email": "a@example.com" },
    });
    expect(logs.find((l) => l.body === "slow")?.severityText).toBe("WARN");
  });

  it("hides secret fields in logged objects", () => {
    const signedIn = receiver.received.logs.find((l) => String(l.body).startsWith("signed in"))!;
    expect(signedIn.body).toBe('signed in {"authorization":"[redacted]","cookie":"[redacted]","user":{"password":"[redacted]"}}');
    const everything = JSON.stringify(receiver.received);
    for (const secret of ["sk_browser_1", "c00kie", "pw-browser", "card=4242", "coupon=x", "invite=secret"]) {
      expect(everything, secret).not.toContain(secret);
    }
  });

  it("scrubs urls in errors, encoded route segments and header shapes, on the wire", () => {
    const wire = Buffer.concat(receiver.received.raw).toString("latin1");
    expect(wire).toContain("request failed https://example.test/path");
    expect(wire).toContain("/reset/[redacted]");
    expect(wire).toContain('[redacted]');
    expect(wire).not.toContain("fixture");
    const failed = receiver.received.logs.find((l) => String(l.body).includes("request failed"))!;
    expect(failed.body).toBe("Error: request failed https://example.test/path");
    expect(failed.attributes["exception.message"]).toBe("request failed https://example.test/path");
    const headers = receiver.received.logs.find((l) => String(l.body).startsWith("headers"))!;
    expect(headers.body).toBe('headers {"cookie":"[redacted]"} {"authorization":"[redacted]"}');
    const bodies = receiver.received.logs.map((l) => String(l.body));
    expect(bodies).toContain("Error: request failed https://[::1]/x //host.test/x host.test/x data:[redacted]");
    expect(bodies).toContain('pair {"cookie":"[redacted]"}');
    const reset = receiver.received.spans.find((s) => String(s.attributes["url.full"]).includes("/reset/"))!;
    expect(reset.attributes["url.full"]).toMatch(/\/reset\/\[redacted\]$/);
  });

  it("stays off after an invalid or failed start, then starts on the next init", () => {
    expect(results["/retry"]).toEqual({ sameNoopPromise: true, rolledBack: true, started: true });
    const services = new Set([...scenarioReceiver.received.spans, ...scenarioReceiver.received.logs].map((r) => r.resource["service.name"]));
    expect(services).toContain("retry");
    expect(services).not.toContain("retry-invalid");
    expect(services).not.toContain("retry-failed");
    const warnings = scenarioReceiver.received.logs.filter((l) => l.resource["service.name"] === "retry" && l.severityText === "WARN");
    expect(warnings.map((l) => l.body)).toEqual(["after retry"]);
    // one span per request after the retry, none while rolled back.
    const urls = scenarioReceiver.received.spans.map((s) => String(s.attributes["url.full"] ?? ""));
    expect(urls.filter((u) => u.endsWith("/after-retry"))).toHaveLength(1);
    expect(urls.filter((u) => u.endsWith("/during-rollback"))).toHaveLength(0);
  });

  it("drops a failed flush quietly, and a failed shutdown still undoes everything", () => {
    expect(results["/flaky"]).toEqual({ rejections: [], consoleRestored: true, historyRestored: true });
  });

  it("starts once per page and shares the pending shutdown", () => {
    expect(results["/restart"]).toEqual({ samePromise: true });
    const services = new Set([...scenarioReceiver.received.spans, ...scenarioReceiver.received.logs].map((r) => r.resource["service.name"]));
    expect(services).toContain("restart-1");
    expect(services).not.toContain("restart-2");
  });

  it("delivers a batch over the 64 KiB keepalive budget while the page is open", async () => {
    const count = () => scenarioReceiver.received.logs.filter((l) => l.resource["service.name"] === "oversized" && l.severityText === "WARN").length;
    for (let i = 0; i < 50 && count() < 150; i++) await new Promise((done) => setTimeout(done, 100));
    expect(count()).toBe(150);
  });

  it("records web vitals", () => {
    const vitals = receiver.received.logs.filter((l) => l.eventName === "browser.web_vital");
    const names = new Set(vitals.map((l) => l.attributes["web_vital.name"]));
    for (const name of ["TTFB", "FCP", "LCP"]) expect(names).toContain(name);
    expect(typeof vitals[0]!.attributes["web_vital.value"]).toBe("number");
  });

  it("records spend in the shape /spend reads", () => {
    const spend = receiver.received.logs.find((l) => l.attributes.event === "provider.usage")!;
    expect(spend.attributes).toMatchObject({ "provider.name": "modal", "usage.quantity": 2, "usage.cost_usd": -1 });
  });
});
