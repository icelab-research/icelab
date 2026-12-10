// a tiny node service, started with zero code changes:
//
//   RAIDZERO_INGEST_KEY=rzi_… OTEL_SERVICE_NAME=example-api RAIDZERO_CAPTURE_CONSOLE=true \
//     node --import @raidzero/sdk/node/register examples/node.mjs
//
// it serves one request, calls itself over fetch, logs a warning and records
// llm spend, then exits. every step shows up in raidzero.
import { createServer } from "node:http";
import { usage } from "@raidzero/sdk/node";

const server = createServer((req, res) => {
  console.warn("slow path taken", { path: req.url });
  // spend recorded inside a request is linked to that request's trace.
  usage.recordLlmUsage({
    provider: "openai",
    requestModel: "gpt-4o-mini",
    responseId: "chatcmpl-example",
    inputTokens: 1200,
    outputTokens: 300,
  });
  res.end("ok");
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const { port } = server.address();

const response = await fetch(`http://127.0.0.1:${port}/hello`);
console.log("status", response.status, await response.text());
server.close();
