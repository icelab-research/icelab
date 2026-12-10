// a start that can't happen, then one that fails halfway, then a real one,
// then a second copy of the package trying to start too. prints what it saw.
import http from "node:http";
import { trace } from "@opentelemetry/api";
import { init, shutdown } from "@raidzero/sdk/node";

const endpoint = process.env.RAIDZERO_TEST_ENDPOINT;
const key = "rzi_test";
const recording = () => trace.getTracer("probe").startSpan("probe").isRecording();
const listeners = () => process.listenerCount("uncaughtException");

const before = [shutdown(), shutdown()];
init({ key, service: "retry-invalid", endpoint: "invalid" });
// a query or fragment on the endpoint could carry a secret, so it is refused.
init({ key, service: "retry-query", endpoint: `${endpoint}?tenant=a` });

// a read-only console.warn makes console capture throw halfway through starting.
const { warn } = console;
const baseline = listeners();
Object.defineProperty(console, "warn", { value: warn, writable: false, configurable: true });
init({ key, service: "retry-failed", endpoint, captureConsole: true });
const rolledBack = !recording() && listeners() === baseline;
Object.defineProperty(console, "warn", { value: warn, writable: true, configurable: true });

init({ key, service: "retry-api", endpoint, captureConsole: true });
const started = recording();
console.warn("after retry");

// another copy of the package: its own module state, the same global guard.
const copy = await import(new URL("../../dist/node/index.js?copy=2", import.meta.url).href);
copy.init({ key, service: "second-copy", endpoint, captureConsole: true });
console.warn("after second copy");

const server = http.createServer((_req, res) => res.end("ok"));
await new Promise((done) => server.listen(0, "127.0.0.1", done));
await fetch(`http://127.0.0.1:${server.address().port}/after-retry`);
server.close();
await shutdown();
process.stdout.write(
  JSON.stringify({ sameNoopPromise: before[0] === before[1], rolledBack, started }),
);
