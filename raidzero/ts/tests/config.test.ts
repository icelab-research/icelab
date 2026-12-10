import { describe, expect, it, vi } from "vitest";
import { DEFAULT_ENDPOINT, endpointPattern, exportHeaders, resolve, signalUrl } from "../src/config";

describe("resolve", () => {
  it("stays off without a key", () => {
    expect(resolve({ service: "web" })).toBeNull();
    expect(resolve({ key: "", service: "web" })).toBeNull();
    expect(resolve({ key: "   ", service: "web" })).toBeNull();
  });

  it("refuses anything that isn't an ingest key", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolve({ key: "sk_live_abc", service: "web" })).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("fills the defaults", () => {
    expect(resolve({ key: "rzi_abc", service: "web" })).toEqual({
      key: "rzi_abc",
      service: "web",
      environment: "production",
      endpoint: DEFAULT_ENDPOINT,
    });
  });

  it("never doubles the path on a trailing slash", () => {
    const config = resolve({ key: "rzi_abc", service: "web", endpoint: "http://localhost:4318/api/otel//" })!;
    expect(signalUrl(config, "traces")).toBe("http://localhost:4318/api/otel/v1/traces");
    expect(signalUrl(config, "logs")).toBe("http://localhost:4318/api/otel/v1/logs");
  });

  it("sends the key as a bearer token and recognises its own exports", () => {
    const config = resolve({ key: "rzi_abc", service: "web" })!;
    expect(exportHeaders(config)).toEqual({ Authorization: "Bearer rzi_abc" });
    expect(endpointPattern(config).test(`${DEFAULT_ENDPOINT}/v1/logs`)).toBe(true);
    expect(endpointPattern(config).test("https://api.raidzero.icu/api/other")).toBe(false);
  });

  it.each([
    "invalid",
    "ftp://collector.test/otel",
    "http://collector.test/otel?tenant=a",
    "http://collector.test/otel#x",
    "http://collector.test/otel?",
    "http://user:pw@collector.test/otel",
  ])("refuses the endpoint %s", (endpoint) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(resolve({ key: "rzi_abc", service: "web", endpoint })).toBeNull();
    expect(warn).toHaveBeenCalledOnce();
    warn.mockRestore();
  });

  it("builds signal urls through the url's path", () => {
    const config = resolve({ key: "rzi_abc", service: "web", endpoint: "http://collector.test:4318" })!;
    expect(signalUrl(config, "traces")).toBe("http://collector.test:4318/v1/traces");
  });
});
