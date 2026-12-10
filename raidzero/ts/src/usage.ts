// external ai & gpu provider spend. each call emits the same `provider.usage`
// log events as the rust sdk (`raidzero/rust/src/usage.rs`), which clickhouse's
// provider_usage_events_from_logs_mv turns into rows for /spend. the events
// carry the active trace and span, so spend can be traced back to a request.
// does nothing until `init` has run.

import { type Attributes, logs, SeverityNumber } from "@opentelemetry/api";

/** generic unit-based usage: gpu seconds, audio seconds, video seconds, requests. */
export interface ProviderUsage {
  /** provider slug, e.g. `modal`, `openai`, `twelvelabs`. */
  provider: string;
  /** resource or model, e.g. `gpu.l40s`, `whisper-1`, `marengo-2.7`. */
  resource: string;
  /** consumed quantity in `unit`. */
  quantity: number;
  /** e.g. `gpu_second`, `audio_second`, `video_second`, `request`. */
  unit: string;
  /** the provider's job or request id, so retries are counted once. */
  jobId?: string;
  /** exact usd cost if you know it. left out, raidzero prices it from its rate card. */
  costUsd?: number;
}

/** token usage of one llm or embedding call. */
export interface LlmUsage {
  /** e.g. `openai`, `anthropic`. */
  provider: string;
  /** defaults to `chat`. */
  operation?: string;
  requestModel: string;
  responseModel?: string;
  /** the provider's response id, so retries are counted once. */
  responseId?: string;
  inputTokens: number;
  outputTokens: number;
  cacheReadTokens?: number;
  reasoningTokens?: number;
  /** exact usd cost of the whole call if you know it. */
  costUsd?: number;
}

const EVENT = "provider.usage";
// the rust sdk stamps -1 when no cost is known; the view reads < 0 as "price it".
const UNKNOWN_COST = -1;

function emit(attributes: Attributes): void {
  logs.getLogger("raidzero.usage").emit({
    eventName: EVENT,
    severityNumber: SeverityNumber.INFO,
    severityText: "INFO",
    attributes: { event: EVENT, ...attributes },
  });
}

function knownCost(cost: number | undefined): number | undefined {
  return cost !== undefined && Number.isFinite(cost) && cost >= 0
    ? cost
    : undefined;
}

function count(n: number | undefined): number {
  return n !== undefined && Number.isFinite(n) && n > 0 ? Math.floor(n) : 0;
}

/** records unit-based provider usage, e.g. modal gpu seconds. */
export function recordProviderUsage(usage: ProviderUsage): void {
  if (!Number.isFinite(usage.quantity) || usage.quantity < 0) return;
  emit({
    "provider.name": usage.provider,
    "provider.resource": usage.resource,
    "usage.quantity": usage.quantity,
    "usage.unit": usage.unit,
    ...(usage.jobId ? { "provider.job_id": usage.jobId } : {}),
    "usage.cost_usd": knownCost(usage.costUsd) ?? UNKNOWN_COST,
  });
}

/** records llm token usage: one event per non-zero token kind, like the rust sdk. */
export function recordLlmUsage(usage: LlmUsage): void {
  const model = usage.responseModel || usage.requestModel;
  const operation = usage.operation || "chat";
  const buckets: [string, number][] = [
    ["input_token", count(usage.inputTokens)],
    ["output_token", count(usage.outputTokens)],
    ["cache_read_token", count(usage.cacheReadTokens)],
    ["reasoning_token", count(usage.reasoningTokens)],
  ];
  // an exact call cost goes on the first row and 0 on the rest, so server-side
  // pricing never adds rate-card estimates on top of it. a cost with no tokens
  // still gets one input_token row to carry it.
  const cost = knownCost(usage.costUsd);
  const costOnly =
    cost !== undefined && buckets.every(([, quantity]) => quantity === 0);
  let costEmitted = false;
  for (const [unit, quantity] of buckets) {
    if (quantity === 0 && !(costOnly && unit === "input_token")) continue;
    let rowCost = UNKNOWN_COST;
    if (cost !== undefined) {
      rowCost = costEmitted ? 0 : cost;
      costEmitted = true;
    }
    emit({
      "provider.name": usage.provider,
      "provider.resource": model,
      "usage.quantity": quantity,
      "usage.unit": unit,
      "provider.job_id": usage.responseId ?? "",
      "usage.cost_usd": rowCost,
      "gen_ai.provider.name": usage.provider,
      "gen_ai.operation.name": operation,
      "gen_ai.request.model": usage.requestModel,
      "gen_ai.response.model": usage.responseModel ?? "",
    });
  }
}
