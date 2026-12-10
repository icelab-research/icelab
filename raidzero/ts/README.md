# Raidzero TypeScript SDK (`@raidzero/sdk`)

One line sets up OpenTelemetry for Raidzero in the browser and in Node. There's nothing to instrument by hand. It is built on the official OpenTelemetry JS packages and exports OTLP/HTTP protobuf to `api.raidzero.icu`, authenticated with your ingest key.

## Browser

```ts
import { init } from "@raidzero/sdk";

init({ key: "rzi_…", service: "web" });
```

Call it once at your app's entry, before it renders. The key is an ingest-only key (`rzi_…`) that can only write telemetry, so it is safe in browser code. With no key, for example in a local build, the SDK stays off.

From then on it records, without any more code:

| What | How it arrives |
| --- | --- |
| `fetch` and `XMLHttpRequest` calls | client spans with `http.request.method`, `url.full` (origin and path only, never the query or fragment) and `http.response.status_code`. `traceparent` goes to your own origin and to the origins in `propagateTo` |
| uncaught errors and unhandled rejections | `ERROR` logs (event `exception`) with `exception.type`, `exception.message` and `exception.stacktrace` |
| `console.warn` and `console.error`, with `captureConsole: true` | `WARN` and `ERROR` logs |
| Core Web Vitals (LCP, INP, CLS, FCP, TTFB) | `browser.web_vital` log events with `web_vital.name`, `web_vital.value` and `web_vital.rating` |
| the first page and every client-side route change | `route.change` spans with `url.path` |

Every record carries `session.id` (one per tab, kept across reloads) and `app.installation.id` (one per browser profile), the same resource attributes the mobile SDK sends, so the Raidzero sessions view works for web too. Logs also carry the page's `url.path`.

Options:

| Option | Default | Notes |
| --- | --- | --- |
| `key` | *(none: the SDK is off)* | `rzi_…` ingest key. Any other key is refused |
| `service` | *(required)* | `service.name` |
| `environment` | `production` | `deployment.environment.name` |
| `endpoint` | `https://api.raidzero.icu/api/otel` | base OTLP URL. The SDK adds `/v1/traces` and `/v1/logs` |
| `propagateTo` | `[]` | other origins (or `RegExp`s) that get `traceparent`. Each must allow the header in its CORS setup |
| `captureConsole` | `false` | also record `console.warn` and `console.error` |
| `redactPaths` | `[]` | routes whose `:name` segments hold secrets, e.g. `["/invite/:token"]`. See [What never leaves your app](#what-never-leaves-your-app) |
| `redact` | *(none)* | `(text) => text`, run last on every recorded string (URLs, log text, stack traces), for anything `redactPaths` can't express |

`init` starts once per page, even if two copies of the package end up in your bundle. After `shutdown()`, calling `init` again does nothing. Web Vitals can't be unsubscribed, so after `shutdown()` their listeners stay until the page goes but send nothing. The endpoint must be an http(s) URL without credentials, a query or a fragment. If `init` gets a bad endpoint, or fails partway, it logs a warning, undoes what it set up and stays off, and a later `init` can try again.

The SDK flushes when the page is hidden and on `pagehide`. Delivery while a page unloads is best effort. Browsers allow at most 64 KiB of `keepalive` requests in flight, so a larger last batch is sent as a plain `fetch`, which the browser may cancel.

`setUser({ id, email?, name? })` adds the signed-in person to every later span and log, so support can find their sessions. Pass `null` on sign-out.

The browser bundle is about 35 KB gzip with everything included (`pnpm size`).

## Node

Start it from the command line, the way `dd-trace` works:

```sh
RAIDZERO_INGEST_KEY=rzi_… OTEL_SERVICE_NAME=checkout-api \
  node --import @raidzero/sdk/node/register app.js
```

To pass options the environment can't carry, such as `redactPaths`, put `init` in a file and load that with `--import` instead:

```ts
// instrument.mjs, run as: node --import ./instrument.mjs app.js
import { init } from "@raidzero/sdk/node";

init({ service: "checkout-api", redactPaths: ["/invite/:token", "/reset/:token"] });
```

Load `init` before your app's own `import`s run. It installs the ESM loader hook, so modules imported after it are instrumented. Node can't remove a loader hook, so it stays for the life of the process: after `shutdown()` it still wraps the modules OpenTelemetry instruments, but nothing is recorded. A named import of a Node builtin, such as `import { get } from "node:http"`, is not traced by the OpenTelemetry http instrumentation. Import the module itself instead (`import http from "node:http"`).

It traces incoming and outgoing `http`, `fetch` and the common libraries (Express, Koa, pg, Redis, gRPC and the rest of the OpenTelemetry Node auto-instrumentations, except `fs`). It records uncaught errors as logs, and also `console.warn`/`console.error` if you turn on `captureConsole`. It sends what's left when the process exits. After an uncaught error the process still exits with code 1, as Node would. If your app has its own handler, it keeps control. `init` starts once per process, even with two copies of the package installed; after `shutdown()` it does nothing. A failed start undoes itself, as in the browser. `service` passed to `init` wins over `OTEL_SERVICE_NAME`.

| Variable | Default | Notes |
| --- | --- | --- |
| `RAIDZERO_INGEST_KEY` | *(none: the SDK is off)* | `rzi_…` ingest key |
| `OTEL_SERVICE_NAME` | `unknown_service:node` | `service.name` |
| `RAIDZERO_ENDPOINT` | `https://api.raidzero.icu/api/otel` | base OTLP URL |
| `RAIDZERO_ENVIRONMENT` | `production` | `deployment.environment.name` |
| `RAIDZERO_CAPTURE_CONSOLE` | `false` | `true` also records `console.warn`/`console.error` |
| `RAIDZERO_ENABLED` | `true` | `false` or `0` turns it off |

Options passed to `init` take precedence over the environment.

## What never leaves your app

Both entries scrub every span and log before export:

- **URLs, wherever they appear:** query strings, fragments and credentials (`user:pass@`) are dropped from every URL. That includes URL attributes, span names, exception messages and stack traces, log bodies and every string in an attribute array. A URL is anything with `://`, a leading `//`, or a `host.tld/…` without a scheme, and IPv6 hosts such as `[::1]` count. A path written into text without a host loses its query too. `data:` URLs become `data:[redacted]`. `url.query` and `url.fragment` are removed entirely. A stack frame keeps its `:line:col`.
- **Long text:** each string is cut at 16 KiB before it is scanned, and the cut is marked `…[truncated]`. The scan takes time in proportion to the text, whatever the text is.
- **Sensitive routes:** every path, in a URL or on its own, is matched against `redactPaths`. Matching is done after percent-decoding (`%66` is `f`, `%2566` is too), ignoring case, empty segments and `.`/`..`, and the whole matching segment becomes `[redacted]`. `/reset/:token` therefore catches `/Reset//%74ok`. If the decoded path holds a `/` that was encoded, as in `/invite%252Ftoken`, everything from the first sensitive segment on becomes `[redacted]`.
- **Secret fields:** attributes, and fields of logged objects, named like a credential get the value `[redacted]`. That covers `authorization`, `cookie`, `set-cookie`, `password`, `secret`, `api_key` and anything ending in `token`. `Headers`, `Map`, `URLSearchParams` and `[name, value]` pairs are turned into named fields first, so a logged header list is caught too.
- **Credentials in text:** a `Bearer …` or `Basic …` value written in text is replaced when it follows `Authorization`, or when it looks like a credential (a Bearer token of 16 or more characters, a Basic value that is base64). Prose such as "Basic settings" is left alone.
- **Your own rules:** `redact` runs last, for anything else.

## Spend

Both entries export `usage`, which records external AI and GPU spend as the same `provider.usage` events as the Rust SDK, so it shows up in Raidzero's spend view. Events are linked to the active trace.

```ts
import { usage } from "@raidzero/sdk/node"; // or "@raidzero/sdk"

usage.recordLlmUsage({ provider: "openai", requestModel: "gpt-4o-mini", responseId: res.id, inputTokens: 1200, outputTokens: 300 });
usage.recordProviderUsage({ provider: "modal", resource: "gpu.l40s", quantity: 14.2, unit: "gpu_second", jobId: "fc-01" });
```

Leave out `costUsd` and Raidzero prices the usage from its rate card. Pass it when you know the exact cost.

## Development

```sh
pnpm typecheck
pnpm test        # builds, then runs unit tests and both entries end to end against a mock OTLP receiver (needs Chromium)
pnpm size        # browser bundle size, minified and gzip
node scripts/mock-receiver.mjs 4318   # watch an app's telemetry locally: endpoint http://127.0.0.1:4318/api/otel
```
