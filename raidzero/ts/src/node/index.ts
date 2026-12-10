// @raidzero/sdk/node. one `init` call traces incoming and outgoing http, fetch
// and the common libraries (express, pg, redis, …) through the opentelemetry
// node auto-instrumentations, records uncaught errors (and, if asked, console
// warnings and errors), and sends what's left when the process exits.

import { register as registerAsyncHooks } from "node:module";
import { logs } from "@opentelemetry/api";
import { getNodeAutoInstrumentations } from "@opentelemetry/auto-instrumentations-node";
import { OTLPLogExporter } from "@opentelemetry/exporter-logs-otlp-proto";
import { OTLPTraceExporter } from "@opentelemetry/exporter-trace-otlp-proto";
import {
  envDetector,
  hostDetector,
  osDetector,
  resourceFromAttributes,
} from "@opentelemetry/resources";
import { BatchLogRecordProcessor } from "@opentelemetry/sdk-logs";
import { NodeSDK } from "@opentelemetry/sdk-node";
import { BatchSpanProcessor } from "@opentelemetry/sdk-trace";
import {
  register as registerSyncHooks,
  supportsSyncHooks,
} from "import-in-the-middle/register-hooks.mjs";
import { captureConsole, emitError } from "../capture";
import { exportHeaders, signalUrl } from "../config";
import { ScrubLogProcessor, Scrubber, ScrubSpanProcessor } from "../scrub";
import { clearGlobals, sdkState, shutdownOnce, undoAll } from "../state";
import * as usage from "../usage";
import { type NodeOptions, settings } from "./settings";

export { usage };
export type { LlmUsage, ProviderUsage } from "../usage";
export type { Redact } from "../scrub";

export type { NodeOptions } from "./settings";

/** how long exit waits for the last export. */
const EXIT_FLUSH_MS = 5000;

/**
 * starts raidzero. call it before anything else loads: from a file passed to
 * `node --import`, or run the app with `node --import @raidzero/sdk/node/register`.
 * anything left out comes from `RAIDZERO_INGEST_KEY`, `RAIDZERO_ENDPOINT`,
 * `RAIDZERO_ENVIRONMENT`, `RAIDZERO_CAPTURE_CONSOLE` and `OTEL_SERVICE_NAME`;
 * `RAIDZERO_ENABLED=false` turns it off. with no key it does nothing. it
 * starts once per process, even with two copies of the package installed:
 * after `shutdown`, `init` does nothing. if starting fails, it warns, undoes
 * what it set up and stays off; a later `init` can try again.
 */
export function init(options: NodeOptions = {}): void {
  const state = sdkState();
  if (state.started) return;
  const config = settings(options);
  if (!config) return;

  const headers = exportHeaders(config);
  const exportHost = new URL(config.endpoint).host;
  const scrub = new Scrubber(options);
  let sdk: NodeSDK | undefined;
  const flush = () =>
    sdk ? withTimeout(sdk.shutdown(), EXIT_FLUSH_MS) : Promise.resolve();

  // everything the process is changed by, undone newest first on stop or on
  // a failed start. the node sdk's own shutdown leaves the first two in place.
  const undo: (() => void)[] = [clearGlobals];
  try {
    // instrumentations patch as soon as they are made, so they are made inside the boundary.
    const instrumentations = getNodeAutoInstrumentations({
      // a span per file read drowns everything else.
      "@opentelemetry/instrumentation-fs": { enabled: false },
      "@opentelemetry/instrumentation-http": {
        // the sdk's own exports never trace themselves.
        ignoreOutgoingRequestHook: (request) =>
          request.host === exportHost || request.hostname === exportHost,
      },
    });
    undo.push(() => instrumentations.forEach((i) => i.disable()));
    sdk = new NodeSDK({
      resource: resourceFromAttributes({
        "service.name": config.service,
        "deployment.environment.name": config.environment,
      }),
      // no process detector: it records the command line, which can hold secrets.
      resourceDetectors: [envDetector, hostDetector, osDetector],
      // merged after the detectors, so `init({ service })` beats OTEL_SERVICE_NAME.
      serviceName: config.service,
      spanProcessors: [
        new ScrubSpanProcessor(scrub),
        new BatchSpanProcessor({
          exporter: new OTLPTraceExporter({
            url: signalUrl(config, "traces"),
            headers,
          }),
        }),
      ],
      logRecordProcessors: [
        new ScrubLogProcessor(scrub),
        new BatchLogRecordProcessor({
          exporter: new OTLPLogExporter({
            url: signalUrl(config, "logs"),
            headers,
          }),
        }),
      ],
      // no metrics: raidzero reads traces and logs. left unset, the sdk would
      // export metrics to localhost:4318 and stall exit retrying.
      metricReaders: [],
      instrumentations,
    });
    // the esm loader hook goes in before the sdk starts, so `import`s from
    // here on are instrumented: in-thread hooks where node supports them, the
    // loader thread elsewhere. it is the one step nothing can undo (node has
    // no way to take a loader hook out), so it comes after everything that
    // can be checked up front, and only once per process. after a shutdown
    // or a failed start it only wraps modules; nothing records.
    if (!state.hooked) {
      if (supportsSyncHooks()) registerSyncHooks();
      else registerAsyncHooks("import-in-the-middle/hook.mjs", import.meta.url);
      state.hooked = true;
    }
    sdk.start();
    const logger = logs.getLogger("raidzero.node");
    if (config.captureConsole) undo.push(captureConsole(logger));

    // an uncaught error (or an unhandled rejection, which node raises as one)
    // is recorded and sent, then the process exits 1 the way node would have.
    // an app with its own handler keeps control of what happens next.
    const onUncaught = (error: Error) => {
      emitError(logger, error);
      if (process.listenerCount("uncaughtException") > 1) return;
      process.stderr.write(`${error?.stack ?? String(error)}\n`);
      void flush().finally(() => process.exit(1));
    };
    // a signal is passed on once the data is sent, unless the app handles it itself.
    const onSignal = (signal: NodeJS.Signals) => {
      const handledByApp = process.listenerCount(signal) > 1;
      process.removeListener(signal, onSignal);
      void flush().finally(() => {
        if (!handledByApp) process.kill(process.pid, signal);
      });
    };
    const onBeforeExit = () => void flush();
    process.on("uncaughtException", onUncaught);
    process.once("beforeExit", onBeforeExit);
    process.once("SIGTERM", onSignal);
    process.once("SIGINT", onSignal);
    undo.push(() => {
      process.removeListener("uncaughtException", onUncaught);
      process.removeListener("beforeExit", onBeforeExit);
      process.removeListener("SIGTERM", onSignal);
      process.removeListener("SIGINT", onSignal);
    });
  } catch (error) {
    undoAll(undo);
    void flush();
    console.warn("[raidzero] could not start; telemetry is off", error);
    return;
  }

  state.started = true;
  state.stop = async () => {
    // the app's hooks come off first; instrumentation and globals once the last export is done.
    const [globalsLast, instrumentationLast] = undo.splice(0, 2);
    undoAll(undo);
    await flush();
    undoAll([globalsLast!, instrumentationLast!]);
  };
}

/**
 * sends what's left and stops. exit does this for you; call it in tests or
 * before a manual `process.exit`. it never rejects, and calling it again
 * returns the same promise.
 */
export function shutdown(): Promise<void> {
  return shutdownOnce();
}

function withTimeout(work: Promise<void>, ms: number): Promise<void> {
  let timer: NodeJS.Timeout | undefined;
  const timeout = new Promise<void>((done) => {
    timer = setTimeout(done, ms);
    timer.unref();
  });
  return Promise.race([work.catch(() => {}), timeout]).finally(() =>
    clearTimeout(timer),
  );
}
