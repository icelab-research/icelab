// options → settings for node: anything left out comes from the environment,
// with the same variable names as the rust sdk.

import { type Options, type Resolved, resolve } from "../config";

export interface NodeOptions extends Partial<Options> {}

export interface NodeSettings extends Resolved {
  captureConsole: boolean;
}

/** null when the sdk should stay off: no key, or `RAIDZERO_ENABLED=false`. */
export function settings(options: NodeOptions = {}): NodeSettings | null {
  if (/^(0|false)$/i.test(process.env.RAIDZERO_ENABLED ?? "")) return null;
  const resolved = resolve({
    key: options.key ?? process.env.RAIDZERO_INGEST_KEY,
    service:
      options.service ??
      process.env.OTEL_SERVICE_NAME ??
      "unknown_service:node",
    environment: options.environment ?? process.env.RAIDZERO_ENVIRONMENT,
    endpoint: options.endpoint ?? process.env.RAIDZERO_ENDPOINT,
  });
  if (!resolved) return null;
  const captureConsole =
    options.captureConsole ??
    /^(1|true)$/i.test(process.env.RAIDZERO_CAPTURE_CONSOLE ?? "");
  return { ...resolved, captureConsole };
}
