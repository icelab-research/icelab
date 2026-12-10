// init, a failed shutdown, then init again, against a collector that is down.
// prints what it saw as json for the test to check.
import { createServer } from "node:http";
import { init, shutdown } from "@raidzero/sdk/node";

const collector = createServer((_req, res) => res.writeHead(500).end());
await new Promise((done) => collector.listen(0, "127.0.0.1", done));
const endpoint = `http://127.0.0.1:${collector.address().port}/api/otel`;

const rejections = [];
process.on("unhandledRejection", (reason) => rejections.push(String(reason)));
const original = console.warn;

init({ key: "rzi_test", service: "lifecycle", endpoint, captureConsole: true });
const patched = console.warn !== original;
console.warn("one record, so there is something to fail to send");
const first = shutdown();
const second = shutdown();
await first;
const restored = console.warn === original;

init({ key: "rzi_test", service: "lifecycle-again", endpoint, captureConsole: true });
const restarted = console.warn !== original;
await shutdown();

collector.close();
process.stdout.write(JSON.stringify({ patched, samePromise: first === second, restored, restarted, rejections }));
