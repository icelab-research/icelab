// what the scrubber takes out of spans and logs before export. every secret
// below is the word `fixture`, so one check proves none of them got through.
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { InMemorySpanExporter, SimpleSpanProcessor, TracerProvider } from "@opentelemetry/sdk-trace";
import { describe as group, expect, it } from "vitest";
import { describe } from "../src/capture";
import { isSensitiveKey, MAX_TEXT, safeJson, ScrubLogProcessor, Scrubber, ScrubSpanProcessor, TRUNCATED } from "../src/scrub";

const scrub = new Scrubber({ redactPaths: ["/invite/:token", "/reset/:token", "/api/orgs/:org/keys/:key"] });

group("isSensitiveKey", () => {
  it("matches credential fields and leaves token counts alone", () => {
    for (const key of ["authorization", "Cookie", "set-cookie", "password", "client_secret", "apiKey", "x-api-key", "access_token", "csrfToken", "http.request.header.authorization"]) {
      expect(isSensitiveKey(key), key).toBe(true);
    }
    for (const key of ["gen_ai.usage.input_tokens", "max_tokens", "url.path", "user.email", "session.id"]) {
      expect(isSensitiveKey(key), key).toBe(false);
    }
  });
});

group("path", () => {
  it.each([
    ["/invite/fixture", "/invite/[redacted]"],
    ["/reset/%66ixture", "/reset/[redacted]"],
    ["/reset/%2566ixture", "/reset/[redacted]"],
    ["/%52eset/fixture", "/%52eset/[redacted]"],
    ["/RESET//fixture/", "/RESET//[redacted]/"],
    ["/x/../reset/fixture", "/x/../reset/[redacted]"],
    ["/reset/./fixture", "/reset/./[redacted]"],
    ["/reset/fix%2Fture", "/reset/[redacted]"],
    ["/invite/fixture/accept", "/invite/[redacted]/accept"],
    ["/api/orgs/fixture/keys/fixture", "/api/orgs/[redacted]/keys/[redacted]"],
    ["/resets/fixture", "/resets/fixture"],
    ["/reset", "/reset"],
    // the readme's example.
    ["/Reset//%74ok", "/Reset//[redacted]"],
    // an encoded `/` splits the decoded path; the raw segments can't be mapped
    // back, so everything from the first sensitive segment on goes.
    ["/invite%252Ffixture", "/invite/[redacted]"],
    ["/invite%2Ffixture/more", "/invite/[redacted]"],
  ])("%s → %s", (path, expected) => {
    expect(scrub.path(path)).toBe(expected);
  });

  it("matches inside full urls", () => {
    expect(scrub.text("https://h.test/x/%2e%2e/reset/%66ixture?k=fixture")).toBe("https://h.test/x/%2e%2e/reset/[redacted]");
    expect(scrub.text("https://h.test/invite%252Ffixture")).toBe("https://h.test/invite/[redacted]");
  });
});

group("text", () => {
  it.each([
    ["GET https://user:fixture@host.test/x?key=fixture", "GET https://host.test/x"],
    ["request failed https://user:fixture@example.test/path?other=fixture", "request failed https://example.test/path"],
    ["at load (https://cdn.test/app.js?v=fixture:10:5)", "at load (https://cdn.test/app.js:10:5)"],
    ["at https://cdn.test/app.js:10:5", "at https://cdn.test/app.js:10:5"],
    ["db down: postgres://app:fixture@db.test:5432/main?sslmode=fixture", "db down: postgres://db.test:5432/main"],
    ["GET /reset/%66ixture?key=fixture", "GET /reset/[redacted]"],
    ['{"url":"https://h.test/invite/fixture?a=fixture"}', '{"url":"https://h.test/invite/[redacted]"}'],
    ["sent Authorization: Bearer fixture", "sent Authorization: Bearer [redacted]"],
    ["2 of 3 done", "2 of 3 done"],
    ["https://user:fixture@api.example.com/a/b?invite=fixture#fixture", "https://api.example.com/a/b"],
    ["/a/b?invite=fixture", "/a/b"],
    // round 3: hosts, userinfo and schemes the first scanner missed.
    ["see https://[::1]/x?q=fixture", "see https://[::1]/x"],
    ["see https://u:fixture@[::1]:8080/x?q=fixture", "see https://[::1]:8080/x"],
    ["see host.test/x?q=fixture", "see host.test/x"],
    ["see u:fixture@host.test/x", "see host.test/x"],
    ["see https://u:p(a)ss@h.test/x?q=fixture", "see https://h.test/x"],
    ["see https://u:fix?t#ure@h.test/x", "see https://h.test/x"],
    ["see //u:fixture@host.test/x?q=fixture", "see //host.test/x"],
    ["see data:text/plain,fixture", "see data:[redacted]"],
    ["see url(data:image/png;base64,Zml4dHVyZQ==)", "see url(data:[redacted]"],
    ["a,data:text/plain,fixture", "a,data:[redacted]"],
    ["a=https://x.test/a,https://u:fixture@h.test/b?q=fixture", "a=https://x.test/a,https://h.test/b"],
    ["next=/invite/fixture?q=fixture", "next=/invite/[redacted]"],
    ["at file:///srv/app.mjs:27:14", "at file:///srv/app.mjs:27:14"],
    ["index.ts:10 and src/app.ts?x", "index.ts:10 and src/app.ts?x"],
    // bearer and basic: after an authorization header, or shaped like a credential.
    ["Basic settings", "Basic settings"],
    ["the bearer of bad news", "the bearer of bad news"],
    ["Authorization: Basic Zml4dHVyZQ==", "Authorization: Basic [redacted]"],
    ["got Basic dXNlcjpmaXh0dXJl from the proxy", "got Basic [redacted] from the proxy"],
    ["token Bearer fixture-0123456789abcdef", "token Bearer [redacted]"],
    ["Bearer short", "Bearer short"],
  ])("%s", (text, expected) => {
    expect(scrub.text(text)).toBe(expected);
  });

  it("cuts a field at MAX_TEXT before scanning, and marks the cut", () => {
    const long = `${"x".repeat(MAX_TEXT)} https://u:fixture@h.test/x`;
    const out = scrub.text(long);
    expect(out).toBe(`${"x".repeat(MAX_TEXT)}${TRUNCATED}`);
    expect(out).not.toContain("fixture");
  });

  it("drops the token a cut lands in, so userinfo cut before its @ goes", () => {
    const out = scrub.text(
      " https://u:fixture".padStart(MAX_TEXT, "x") + "@host.test/path",
    );
    expect(out).not.toContain("fixture");
    expect(out.endsWith(TRUNCATED)).toBe(true);
  });

  it("caps a field at MAX_TEXT utf-8 bytes", () => {
    const out = scrub.text("é".repeat(MAX_TEXT));
    expect(new TextEncoder().encode(out).length).toBeLessThanOrEqual(
      MAX_TEXT + new TextEncoder().encode(TRUNCATED).length,
    );
  });

  it.each([
    ["an @ in the query", "https://example.test?email=user@fixture-email.test"],
    ["a url in the query", "https://example.test/path?next=https://fixture-next.test/page"],
    ["a url in a data: payload", "data:text/plain,https://fixture-data.test/page"],
    ["an apostrophe in userinfo", "https://u'fixture:pw@h.test/x"],
    ["a route behind a malformed escape", "https://h.test/%69nvite/fixture/%ZZ"],
    ["data: inside userinfo", "https://u:fixture,data:pw@h.test/path"],
    ["a quoted scheme-less url after =", "url='//u:fixture@h.test/invite/fixture?key=fixture'"],
    ["a dot segment before a malformed escape", "https://h.test/invite/fixture/%2e%2e/%ZZ"],
  ])("keeps nothing of %s", (_, input) => {
    expect(scrub.text(`see ${input}`)).not.toContain("fixture");
  });

  it("keeps both urls of a quoted list", () => {
    expect(scrub.text("['https://one.test/a?x=fixture','https://two.test/b']")).toBe(
      "['https://one.test/a','https://two.test/b']",
    );
  });

  it("reads a port-like password before ? as userinfo", () => {
    expect(scrub.text("https://u:123?fixture@h.test/x")).toBe("https://h.test/x");
  });

  it("keeps the host of a query that holds an email", () => {
    expect(scrub.text("https://example.test?email=user@fixture.test")).toBe("https://example.test");
  });

  // linear scanning: 64 KiB of the inputs that make backtracking regexes slow.
  it.each([
    ["a-", "a-".repeat(32 * 1024)],
    ["a://", "a://".repeat(16 * 1024)],
    ["slashes", "/".repeat(64 * 1024)],
    ["dotted host", `${"a.".repeat(32 * 1024)}/x?`],
    ["closing brackets after a query", `/x?${")".repeat(64 * 1024)}`],
    ["at signs", `https://${"@".repeat(64 * 1024)}`],
    ["bearer words", "bearer ".repeat(9 * 1024)],
    ["percent escapes", `/invite/${"%25".repeat(21 * 1024)}`],
    ["one long token", `https://h.test/${"a/".repeat(32 * 1024)}`],
  ])("scrubs 64 KiB of %s in under 20 ms", (_name, input) => {
    scrub.text(input); // warm up the jit.
    const started = performance.now();
    scrub.text(input);
    expect(performance.now() - started).toBeLessThan(20);
  });

  it("runs the app's redact last", () => {
    const custom = new Scrubber({ redact: (text) => text.replace("fixture", "[gone]") });
    expect(custom.text("note fixture")).toBe("note [gone]");
  });
});

group("describe", () => {
  it("replaces sensitive fields at any depth before serializing", () => {
    const text = describe({ path: "/x", headers: { authorization: "Bearer fixture", cookie: "fixture" }, user: { password: "fixture", apiKey: "fixture" }, input_tokens: 5 });
    expect(text).toBe('{"path":"/x","headers":{"authorization":"[redacted]","cookie":"[redacted]"},"user":{"password":"[redacted]","apiKey":"[redacted]"},"input_tokens":5}');
  });

  it("turns headers, maps, search params and header tuples into fields first", () => {
    expect(describe([["cookie", "fixture"], ["accept", "text/html"]])).toBe('{"cookie":"[redacted]","accept":"text/html"}');
    expect(describe({ headers: new Headers({ Authorization: "Bearer fixture", "X-Trace": "1" }) })).toBe(
      '{"headers":{"authorization":"[redacted]","x-trace":"1"}}',
    );
    expect(describe(new Map<string, unknown>([["set-cookie", "fixture"], ["n", 1]]))).toBe('{"set-cookie":"[redacted]","n":1}');
    expect(describe(new URLSearchParams("access_token=fixture&page=2"))).toBe('{"access_token":"[redacted]","page":"2"}');
    expect(describe([[1, 2]])).toBe("[[1,2]]");
    // one standalone pair whose name is a secret's.
    expect(safeJson(["cookie", "fixture"])).toBe('{"cookie":"[redacted]"}');
    expect(safeJson({ header: ["Authorization", "Bearer fixture"] })).toBe('{"header":{"Authorization":"[redacted]"}}');
    // other pairs keep their shape.
    expect(safeJson(["page", 2])).toBe('["page",2]');
  });
});

group("ScrubSpanProcessor", () => {
  it("scrubs the name, every string attribute and array element, and exception events", async () => {
    const exporter = new InMemorySpanExporter();
    const provider = new TracerProvider({ spanProcessors: [new ScrubSpanProcessor(scrub), new SimpleSpanProcessor({ exporter })] });
    const span = provider.getTracer("t").startSpan("GET https://user:fixture@host.test/reset/%66ixture?key=fixture", {
      attributes: {
        "url.full": "https://u:fixture@api.example.com/invite/fixture?invite=fixture#fixture",
        "http.url": "http://api.example.com/x?code=fixture",
        "http.target": "/invite/fixture?invite=fixture",
        "url.path": "/reset/%66ixture",
        "url.query": "invite=fixture",
        "http.request.header.authorization": ["Bearer fixture"],
        values: ["Bearer fixture-0123456789abcdef", "https://u:fixture@h.test/x?k=fixture", "plain"],
        counts: [1, 2],
        "http.response.status_code": 200,
        note: "sent Authorization: Bearer fixture",
      },
    });
    const error = new Error("failed https://u:fixture@h.test/invite/fixture?k=fixture");
    error.stack = `Error: ${error.message}\n    at load (https://cdn.test/app.js?v=fixture:10:5)`;
    span.recordException(error);
    span.end();
    await provider.forceFlush();
    const [finished] = exporter.getFinishedSpans();
    expect(finished!.name).toBe("GET https://host.test/reset/[redacted]");
    expect(finished!.attributes).toEqual({
      "url.full": "https://api.example.com/invite/[redacted]",
      "http.url": "http://api.example.com/x",
      "http.target": "/invite/[redacted]",
      "url.path": "/reset/[redacted]",
      "http.request.header.authorization": "[redacted]",
      values: ["Bearer [redacted]", "https://h.test/x", "plain"],
      counts: [1, 2],
      "http.response.status_code": 200,
      note: "sent Authorization: Bearer [redacted]",
    });
    expect(finished!.events[0]!.attributes).toMatchObject({
      "exception.message": "failed https://h.test/invite/[redacted]",
      "exception.stacktrace": "Error: failed https://h.test/invite/[redacted]\n    at load (https://cdn.test/app.js:10:5)",
    });
    expect(JSON.stringify([finished!.name, finished!.attributes, finished!.events])).not.toContain("fixture");
  });
});

group("ScrubLogProcessor", () => {
  it("scrubs the body and attributes", () => {
    const exporter = new InMemoryLogRecordExporter();
    const provider = new LoggerProvider({ processors: [new ScrubLogProcessor(scrub), new SimpleLogRecordProcessor({ exporter })] });
    provider.getLogger("t").emit({
      body: "opened https://u:fixture@x.test/invite/%66ixture?code=fixture with bearer fixture-0123456789abcdef",
      attributes: {
        cookie: "fixture",
        "url.full": "https://x.test/invite/fixture?code=fixture",
        "url.query": "code=fixture",
        "exception.stacktrace": "Error\n    at https://cdn.test/a.js?t=fixture:1:2",
        count: 3,
      },
    });
    const [record] = exporter.getFinishedLogRecords();
    expect(record!.body).toBe("opened https://x.test/invite/[redacted] with bearer [redacted]");
    expect(record!.attributes).toEqual({
      cookie: "[redacted]",
      "url.full": "https://x.test/invite/[redacted]",
      "exception.stacktrace": "Error\n    at https://cdn.test/a.js:1:2",
      count: 3,
    });
  });
});
