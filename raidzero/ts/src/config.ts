// what both entries share: the endpoint, the auth header and the key check.

import type { Redact } from "./scrub";

/** base otlp/http url. the sdk adds `/v1/traces` and `/v1/logs` itself. */
export const DEFAULT_ENDPOINT = "https://api.raidzero.icu/api/otel";
export const DEFAULT_ENVIRONMENT = "production";

export interface Options {
  /** the ingest-only key (`rzi_…`). it can only write telemetry. empty or missing turns the sdk off. */
  key?: string | undefined;
  /** `service.name`, e.g. `console` or `checkout-api`. */
  service: string;
  /** `deployment.environment.name`. defaults to `production`. */
  environment?: string | undefined;
  /** base otlp url. defaults to `https://api.raidzero.icu/api/otel`. */
  endpoint?: string | undefined;
  /**
   * also record `console.warn` and `console.error` as logs. off by default:
   * console output is free-form. objects are logged with the values of
   * fields like `authorization`, `cookie` or `password` replaced.
   */
  captureConsole?: boolean | undefined;
  /**
   * routes whose `:name` segments hold secrets, e.g. `["/invite/:token"]`.
   * matched against every recorded path and url after percent-decoding,
   * and the whole segment is replaced. query strings, fragments and url
   * credentials are always dropped, wherever a url appears.
   */
  redactPaths?: string[] | undefined;
  /** runs last on every recorded string (urls, log text, stack traces), for anything else. */
  redact?: Redact | undefined;
}

export interface Resolved {
  key: string;
  service: string;
  environment: string;
  endpoint: string;
}

/**
 * fills defaults, or returns null when the sdk should stay off. a key that
 * isn't an ingest key is refused, so a secret pasted by mistake never ships.
 */
export function resolve(options: Options): Resolved | null {
  const key = options.key?.trim();
  if (!key) return null;
  if (!key.startsWith("rzi_")) {
    console.warn(
      "[raidzero] the key is not an ingest key (rzi_…); telemetry is off",
    );
    return null;
  }
  const endpoint = baseUrl(options.endpoint || DEFAULT_ENDPOINT);
  if (!endpoint) {
    console.warn(
      "[raidzero] the endpoint must be an http(s) url without credentials, query or fragment; telemetry is off",
    );
    return null;
  }
  return {
    key,
    service: options.service,
    environment: options.environment || DEFAULT_ENVIRONMENT,
    endpoint,
  };
}

// origin + path, without a trailing slash, or null when it isn't a plain
// http(s) base. a query or fragment would end up after `/v1/traces` and
// change where the data goes; credentials have no place in a base url.
function baseUrl(text: string): string | null {
  let url: URL;
  try {
    url = new URL(text);
  } catch {
    return null;
  }
  if (url.protocol !== "http:" && url.protocol !== "https:") return null;
  if (
    url.search ||
    url.hash ||
    text.includes("?") ||
    text.includes("#") ||
    url.username ||
    url.password
  )
    return null;
  return url.origin + url.pathname.replace(/\/+$/, "");
}

/** the url for one signal, e.g. `traces` → `…/api/otel/v1/traces`. */
export function signalUrl(config: Resolved, signal: "traces" | "logs"): string {
  const url = new URL(config.endpoint);
  url.pathname = `${url.pathname.replace(/\/+$/, "")}/v1/${signal}`;
  return url.href;
}

export function exportHeaders(config: Resolved): Record<string, string> {
  return { Authorization: `Bearer ${config.key}` };
}

/** matches the sdk's own export requests, so they never trace themselves. */
export function endpointPattern(config: Resolved): RegExp {
  return new RegExp(`^${escapeRegExp(config.endpoint)}(/|$)`);
}

export function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}
