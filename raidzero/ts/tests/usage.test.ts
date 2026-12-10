import { logs } from "@opentelemetry/api";
import { InMemoryLogRecordExporter, LoggerProvider, SimpleLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { recordLlmUsage, recordProviderUsage } from "../src/usage";

const exporter = new InMemoryLogRecordExporter();
logs.setGlobalLoggerProvider(new LoggerProvider({ processors: [new SimpleLogRecordProcessor({ exporter })] }));
afterAll(() => logs.disable());
beforeEach(() => exporter.reset());

const rows = () => exporter.getFinishedLogRecords().map((r) => r.attributes);

describe("recordProviderUsage", () => {
  it("emits the provider.usage event the spend view reads", () => {
    recordProviderUsage({ provider: "modal", resource: "gpu.l40s", quantity: 14.2, unit: "gpu_second", jobId: "fc-01" });
    const [record] = exporter.getFinishedLogRecords();
    expect(record!.instrumentationScope.name).toBe("raidzero.usage");
    expect(record!.attributes).toEqual({
      event: "provider.usage",
      "provider.name": "modal",
      "provider.resource": "gpu.l40s",
      "usage.quantity": 14.2,
      "usage.unit": "gpu_second",
      "provider.job_id": "fc-01",
      "usage.cost_usd": -1,
    });
  });

  it("leaves job_id out when there is none and keeps a known cost", () => {
    recordProviderUsage({ provider: "replicate", resource: "flux", quantity: 1, unit: "request", costUsd: 0.003 });
    expect(rows()[0]).not.toHaveProperty("provider.job_id");
    expect(rows()[0]!["usage.cost_usd"]).toBe(0.003);
  });

  it("drops quantities that can't be real", () => {
    recordProviderUsage({ provider: "x", resource: "y", quantity: -1, unit: "request" });
    recordProviderUsage({ provider: "x", resource: "y", quantity: Number.NaN, unit: "request" });
    expect(rows()).toHaveLength(0);
  });
});

describe("recordLlmUsage", () => {
  it("emits one row per non-zero token kind, unpriced", () => {
    recordLlmUsage({ provider: "openai", requestModel: "gpt-4o", responseModel: "gpt-4o-2024-08-06", responseId: "r1", inputTokens: 100, outputTokens: 20, cacheReadTokens: 0 });
    expect(rows().map((r) => [r["usage.unit"], r["usage.quantity"], r["usage.cost_usd"]])).toEqual([
      ["input_token", 100, -1],
      ["output_token", 20, -1],
    ]);
    expect(rows()[0]).toMatchObject({
      "provider.resource": "gpt-4o-2024-08-06",
      "provider.job_id": "r1",
      "gen_ai.provider.name": "openai",
      "gen_ai.operation.name": "chat",
      "gen_ai.request.model": "gpt-4o",
      "gen_ai.response.model": "gpt-4o-2024-08-06",
    });
  });

  it("puts an exact cost on the first row and zero on the rest", () => {
    recordLlmUsage({ provider: "anthropic", requestModel: "claude", inputTokens: 10, outputTokens: 5, reasoningTokens: 3, costUsd: 0.02 });
    expect(rows().map((r) => r["usage.cost_usd"])).toEqual([0.02, 0, 0]);
    expect(rows()[0]!["provider.job_id"]).toBe("");
  });

  it("carries a cost with no tokens on one input_token row", () => {
    recordLlmUsage({ provider: "openai", requestModel: "m", inputTokens: 0, outputTokens: 0, costUsd: 0 });
    expect(rows().map((r) => [r["usage.unit"], r["usage.quantity"], r["usage.cost_usd"]])).toEqual([["input_token", 0, 0]]);
  });
});
