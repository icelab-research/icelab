// a local stand-in for the raidzero otlp ingest: accepts protobuf on any
// …/v1/{traces,logs} path (the real one is /api/otel/v1/…), answers cors preflights like a browser needs,
// decodes every request and keeps it. used by the tests, and on its own to
// watch an app's telemetry without sending anything to production:
//
//   node scripts/mock-receiver.mjs 4318   # then init({ endpoint: "http://localhost:4318/api/otel" })
//
// prints one json line per span or log record it receives.

import { createServer } from "node:http";
import { gunzipSync } from "node:zlib";

// ---- a minimal protobuf reader: enough of the otlp schema to check what arrives.

function fields(bytes) {
  const out = new Map();
  let at = 0;
  const varint = () => {
    let result = 0n;
    let shift = 0n;
    for (;;) {
      const byte = bytes[at++];
      result |= BigInt(byte & 0x7f) << shift;
      if (byte < 0x80) return result;
      shift += 7n;
    }
  };
  while (at < bytes.length) {
    const key = Number(varint());
    const number = key >>> 3;
    const wire = key & 7;
    let value;
    if (wire === 0) value = varint();
    else if (wire === 1) {
      value = bytes.subarray(at, at + 8);
      at += 8;
    } else if (wire === 2) {
      const length = Number(varint());
      value = bytes.subarray(at, at + length);
      at += length;
    } else if (wire === 5) {
      value = bytes.subarray(at, at + 4);
      at += 4;
    } else throw new Error(`unsupported wire type ${wire}`);
    if (!out.has(number)) out.set(number, []);
    out.get(number).push(value);
  }
  return out;
}

const text = (bytes) => (bytes ? new TextDecoder().decode(bytes) : "");
const hex = (bytes) => (bytes ? Buffer.from(bytes).toString("hex") : "");
const all = (map, n) => map.get(n) ?? [];
const one = (map, n) => all(map, n)[0];

function anyValue(bytes) {
  const f = fields(bytes);
  if (f.has(1)) return text(one(f, 1));
  if (f.has(2)) return one(f, 2) === 1n;
  if (f.has(3)) return Number(BigInt.asIntN(64, one(f, 3)));
  if (f.has(4)) return Buffer.from(one(f, 4)).readDoubleLE(0);
  // array_value: an ArrayValue whose field 1 repeats AnyValue.
  if (f.has(5)) return (fields(one(f, 5)).get(1) ?? []).map(anyValue);
  return null;
}

function attributes(list) {
  const out = {};
  for (const bytes of list) {
    const kv = fields(bytes);
    out[text(one(kv, 1))] = kv.has(2) ? anyValue(one(kv, 2)) : null;
  }
  return out;
}

const resourceOf = (bytes) => (bytes ? attributes(all(fields(bytes), 1)) : {});
const scopeOf = (bytes) => (bytes ? text(one(fields(bytes), 1)) : "");

export function decodeTraces(bytes) {
  const spans = [];
  for (const rs of all(fields(bytes), 1)) {
    const r = fields(rs);
    const resource = resourceOf(one(r, 1));
    for (const ss of all(r, 2)) {
      const s = fields(ss);
      const scope = scopeOf(one(s, 1));
      for (const sp of all(s, 2)) {
        const f = fields(sp);
        spans.push({
          resource,
          scope,
          traceId: hex(one(f, 1)),
          spanId: hex(one(f, 2)),
          parentSpanId: hex(one(f, 4)),
          name: text(one(f, 5)),
          kind: Number(one(f, 6) ?? 0n),
          attributes: attributes(all(f, 9)),
        });
      }
    }
  }
  return spans;
}

export function decodeLogs(bytes) {
  const records = [];
  for (const rl of all(fields(bytes), 1)) {
    const r = fields(rl);
    const resource = resourceOf(one(r, 1));
    for (const sl of all(r, 2)) {
      const s = fields(sl);
      const scope = scopeOf(one(s, 1));
      for (const lr of all(s, 2)) {
        const f = fields(lr);
        records.push({
          resource,
          scope,
          severityNumber: Number(one(f, 2) ?? 0n),
          severityText: text(one(f, 3)),
          body: f.has(5) ? anyValue(one(f, 5)) : null,
          attributes: attributes(all(f, 6)),
          traceId: hex(one(f, 9)),
          spanId: hex(one(f, 10)),
          eventName: text(one(f, 12)),
        });
      }
    }
  }
  return records;
}

// ---- the server.

const CORS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "POST, OPTIONS",
  "access-control-allow-headers": "authorization, content-type, content-encoding",
  "access-control-max-age": "600",
};

/** starts the receiver. `port` 0 picks a free one. */
export async function startReceiver({ port = 0, onRecord } = {}) {
  // `raw` holds every request body as sent (after gzip), so a test can check
  // what crossed the wire, not only what the decoder understood.
  const received = { spans: [], logs: [], requests: [], raw: [] };
  const server = createServer((req, res) => {
    if (req.method === "OPTIONS") {
      res.writeHead(204, CORS).end();
      return;
    }
    const chunks = [];
    req.on("data", (chunk) => chunks.push(chunk));
    req.on("end", () => {
      let body = Buffer.concat(chunks);
      if (req.headers["content-encoding"] === "gzip") body = gunzipSync(body);
      received.raw.push(body);
      received.requests.push({
        path: req.url,
        authorization: req.headers.authorization ?? "",
        contentType: req.headers["content-type"] ?? "",
      });
      try {
        if (req.url?.endsWith("/v1/traces")) {
          for (const span of decodeTraces(body)) {
            received.spans.push(span);
            onRecord?.("span", span);
          }
        } else if (req.url?.endsWith("/v1/logs")) {
          for (const log of decodeLogs(body)) {
            received.logs.push(log);
            onRecord?.("log", log);
          }
        } else {
          res.writeHead(404, CORS).end();
          return;
        }
      } catch (error) {
        res.writeHead(400, CORS).end(String(error));
        return;
      }
      // an empty ExportServiceResponse is zero protobuf bytes.
      res.writeHead(200, { ...CORS, "content-type": "application/x-protobuf" }).end();
    });
  });
  await new Promise((done) => server.listen(port, "127.0.0.1", done));
  const address = server.address();
  return {
    endpoint: `http://127.0.0.1:${address.port}/api/otel`,
    received,
    close: () => new Promise((done) => server.close(() => done())),
  };
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const port = Number(process.argv[2] ?? 4318);
  const receiver = await startReceiver({
    port,
    onRecord: (signal, record) => console.log(JSON.stringify({ signal, ...record })),
  });
  console.error(`mock otlp receiver on ${receiver.endpoint}`);
}
