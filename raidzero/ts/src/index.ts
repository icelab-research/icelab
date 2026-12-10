// @raidzero/sdk for the browser. one `init` call traces fetch and xhr (with
// traceparent to your own origin and the origins you list), and records
// uncaught errors, web vitals, route changes and, if asked, console output.

import { context, logs, propagation, trace } from "@opentelemetry/api";
import { W3CTraceContextPropagator } from "@opentelemetry/core";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import { registerInstrumentations } from "@opentelemetry/instrumentation";
import { FetchInstrumentation } from "@opentelemetry/instrumentation-fetch";
import { XMLHttpRequestInstrumentation } from "@opentelemetry/instrumentation-xml-http-request";
import { resourceFromAttributes } from "@opentelemetry/resources";
import {
  BatchLogRecordProcessor,
  LoggerProvider,
} from "@opentelemetry/sdk-logs";
import {
  BatchSpanProcessor,
  StackContextManager,
  TracerProvider,
} from "@opentelemetry/sdk-trace";
import { captureConsole } from "./capture";
import {
  endpointPattern,
  escapeRegExp,
  exportHeaders,
  type Options,
  resolve,
  signalUrl,
} from "./config";
import {
  installationId,
  LiveAttributes,
  LiveLogProcessor,
  LiveSpanProcessor,
  sessionId,
  type User,
} from "./browser/identity";
import { captureErrors, captureRoutes, captureWebVitals } from "./browser/page";
import { ScrubLogProcessor, Scrubber, ScrubSpanProcessor } from "./scrub";
import { clearGlobals, ignore, sdkState, shutdownOnce, undoAll } from "./state";
import * as usage from "./usage";

export { usage };
export type { LlmUsage, ProviderUsage } from "./usage";
export type { User } from "./browser/identity";
export type { Redact } from "./scrub";

export interface BrowserOptions extends Options {
  /**
   * other origins that get a `traceparent` header, e.g. `https://api.example.com`.
   * your own origin always does. each one must allow the header in its cors setup.
   */
  propagateTo?: (string | RegExp)[];
}

const live = new LiveAttributes();

/**
 * starts raidzero. call it once, as early as you can. with no key it does
 * nothing, so builds without one run as before. on the server (ssr) it does
 * nothing. it starts once per page, even with two copies of the package
 * installed: after `shutdown`, `init` does nothing. if starting fails, it
 * warns, undoes what it set up and stays off; a later `init` can try again.
 */
export function init(options: BrowserOptions): void {
  const state = sdkState();
  if (typeof window === "undefined" || state.started) return;
  const config = resolve(options);
  if (!config) return;

  const resource = resourceFromAttributes({
    "service.name": config.service,
    "deployment.environment.name": config.environment,
    "session.id": sessionId(),
    "app.installation.id": installationId(),
    "telemetry.sdk.name": "raidzero",
    "telemetry.sdk.language": "webjs",
  });
  const headers = exportHeaders(config);
  const scrub = new Scrubber(options);
  const tracerProvider = new TracerProvider({
    resource,
    spanProcessors: [
      new LiveSpanProcessor(live),
      new ScrubSpanProcessor(scrub),
      new BatchSpanProcessor({
        exporter: new OTLPTraceExporter({
          url: signalUrl(config, "traces"),
          headers,
        }),
      }),
    ],
  });
  const loggerProvider = new LoggerProvider({
    resource,
    logRecordLimits: { attributeValueLengthLimit: 8192 },
    processors: [
      new LiveLogProcessor(live),
      new ScrubLogProcessor(scrub),
      new BatchLogRecordProcessor({
        exporter: new OTLPLogExporter({
          url: signalUrl(config, "logs"),
          headers,
        }),
      }),
    ],
  });
  const closeProviders = () =>
    Promise.allSettled([tracerProvider.shutdown(), loggerProvider.shutdown()]);

  // everything the page is changed by, undone newest first on stop or on a failed start.
  const undo: (() => void)[] = [clearGlobals];
  try {
    context.setGlobalContextManager(new StackContextManager().enable());
    propagation.setGlobalPropagator(new W3CTraceContextPropagator());
    trace.setGlobalTracerProvider(tracerProvider);
    logs.setGlobalLoggerProvider(loggerProvider);

    const logger = logs.getLogger("raidzero.browser");
    undo.push(
      captureErrors(logger),
      captureRoutes(trace.getTracer("raidzero.browser")),
    );
    if (options.captureConsole) undo.push(captureConsole(logger));
    // web-vitals has no unsubscribe: its listeners stay for the life of the
    // page and report nothing once stopped.
    undo.push(captureWebVitals(logger));

    // web-vitals adds its hidden-page listeners after the batch processors add
    // theirs, so flush once more after it has reported. pagehide covers a full
    // navigation away, which doesn't always hide the page first. delivery while
    // the page unloads is best effort: browsers cap keepalive requests at 64 KiB
    // in flight, and a bigger batch goes as a plain fetch the browser may cancel.
    // a failed flush is dropped here, never raised as an unhandled rejection
    // (which the sdk itself would record, and try to send, again).
    const flushNow = () => {
      tracerProvider.forceFlush().catch(ignore);
      loggerProvider.forceFlush().catch(ignore);
    };
    const flushIfHidden = () => {
      if (document.visibilityState === "hidden") flushNow();
    };
    document.addEventListener("visibilitychange", flushIfHidden);
    window.addEventListener("pagehide", flushNow);
    undo.push(() => {
      document.removeEventListener("visibilitychange", flushIfHidden);
      window.removeEventListener("pagehide", flushNow);
    });

    // last: fetch and xhr instrumentation can stop recording but never
    // unwrap. nothing after this can fail, so a failed start leaves no
    // dormant wrapper on fetch or xhr.
    const http = {
      ignoreUrls: [endpointPattern(config)],
      propagateTraceHeaderCorsUrls: (options.propagateTo ?? []).map(
        originPattern,
      ),
    };
    undo.push(
      registerInstrumentations({
        tracerProvider,
        instrumentations: [
          new FetchInstrumentation({ ...http, clearTimingResources: true }),
          new XMLHttpRequestInstrumentation({
            ...http,
            clearTimingResources: true,
          }),
        ],
      }),
    );
  } catch (error) {
    undoAll(undo);
    void closeProviders();
    console.warn("[raidzero] could not start; telemetry is off", error);
    return;
  }

  state.started = true;
  state.stop = async () => {
    // the page's own hooks come off first; the globals go once the last export is done.
    const globalsLast = undo.shift()!;
    undoAll(undo);
    // a collector that is down fails the last export; shutdown still finishes.
    await closeProviders();
    globalsLast();
  };
}

/** attaches the signed-in person to every span and log from now on. pass `null` on sign-out. */
export function setUser(user: User | null): void {
  live.setUser(user);
}

/**
 * stops raidzero and sends what's left. mainly for tests; pages don't need it.
 * it never rejects, and calling it again returns the same promise.
 */
export function shutdown(): Promise<void> {
  return shutdownOnce();
}

// a plain origin string matches that origin's urls, not only the exact string.
function originPattern(origin: string | RegExp): RegExp {
  return typeof origin === "string"
    ? new RegExp(`^${escapeRegExp(origin.replace(/\/+$/, ""))}(/|$)`)
    : origin;
}
