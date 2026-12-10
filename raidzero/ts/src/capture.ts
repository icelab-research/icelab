// turns errors and console output into log records. shared by both entries.

import {
  type Attributes,
  type Logger,
  SeverityNumber,
} from "@opentelemetry/api";
import { safeJson } from "./scrub";

const MAX_BODY = 4096;

/** `exception.*` attributes, the ones raidzero groups errors by. */
export function exceptionAttributes(error: unknown): Attributes {
  if (error instanceof Error) {
    return {
      "exception.type": error.name || "Error",
      "exception.message": error.message,
      ...(error.stack ? { "exception.stacktrace": error.stack } : {}),
    };
  }
  return {
    "exception.type": typeof error,
    "exception.message": describe(error),
  };
}

/** records one uncaught error or unhandled rejection. */
export function emitError(
  logger: Logger,
  error: unknown,
  extra: Attributes = {},
): void {
  const attributes = exceptionAttributes(error);
  logger.emit({
    eventName: "exception",
    severityNumber: SeverityNumber.ERROR,
    severityText: "ERROR",
    body: String(attributes["exception.message"] ?? ""),
    attributes: { ...attributes, ...extra },
  });
}

/**
 * best-effort text for anything that was logged, capped so one log can't be
 * huge. objects are json with the values of fields like `authorization`,
 * `cookie` or `password` replaced, so a logged request never ships its credentials.
 */
export function describe(value: unknown): string {
  if (typeof value === "string") return value.slice(0, MAX_BODY);
  if (value instanceof Error)
    return `${value.name}: ${value.message}`.slice(0, MAX_BODY);
  try {
    return (safeJson(value) ?? String(value)).slice(0, MAX_BODY);
  } catch {
    return String(value).slice(0, MAX_BODY);
  }
}

const LEVELS = {
  warn: [SeverityNumber.WARN, "WARN"],
  error: [SeverityNumber.ERROR, "ERROR"],
} as const;

/**
 * mirrors console.warn and console.error into logs. the original console
 * still prints first. returns a function that puts the console back. off
 * unless the app opts in: console output is free-form and can hold anything.
 */
export function captureConsole(
  logger: Logger,
  extra: () => Attributes = () => ({}),
): () => void {
  const originals = { warn: console.warn, error: console.error };
  // a log that logs (an exporter warning, say) must not loop back in here.
  let busy = false;
  for (const level of ["warn", "error"] as const) {
    const original = originals[level];
    console[level] = (...args: unknown[]) => {
      original.apply(console, args);
      if (busy) return;
      busy = true;
      try {
        const [severityNumber, severityText] = LEVELS[level];
        const error = args.find((arg) => arg instanceof Error);
        logger.emit({
          severityNumber,
          severityText,
          body: args.map(describe).join(" ").slice(0, MAX_BODY),
          attributes: {
            ...(error ? exceptionAttributes(error) : {}),
            ...extra(),
          },
        });
      } catch {
        // telemetry never breaks the app's own logging.
      } finally {
        busy = false;
      }
    };
  }
  return () => {
    console.warn = originals.warn;
    console.error = originals.error;
  };
}
