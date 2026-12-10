// the test page: a real app would only have the `init` line. the rest makes
// the page do the things the sdk should notice on its own.
import { trace } from "@opentelemetry/api";
import { init, setUser, shutdown, usage } from "../../src/index";

declare global {
  interface Window {
    raidzeroTest: { endpoint: string; api: string };
    finish: () => Promise<void>;
  }
}

const { endpoint, api } = window.raidzeroTest;
const key = "rzi_test";
const sleep = (ms: number) => new Promise((done) => setTimeout(done, ms));
const report = (result: unknown) => {
  document.body.dataset.result = JSON.stringify(result);
};

function start() {
  init({
    key,
    service: "web",
    environment: "test",
    endpoint,
    propagateTo: [api],
    captureConsole: true,
    redactPaths: ["/reset/:token"],
    redact: (text) => text.replace(/(\/invite\/)[^/?#\s]+/g, "$1[redacted]"),
  });
  setUser({ id: "user_1", email: "a@example.com" });
  window.finish = shutdown;
}

async function run() {
  await fetch(`${api}/orders?card=4242`);
  // a reset token, percent-encoded so a plain text match would miss it.
  await fetch(`${api}/reset/%66ixture?key=fixture`);
  await new Promise<void>((done) => {
    const xhr = new XMLHttpRequest();
    xhr.open("POST", `${api}/cart?coupon=x`);
    xhr.onloadend = () => done();
    xhr.send("{}");
  });
  history.pushState({}, "", "/invite/tok_123");
  console.warn("opened /invite/tok_123");
  history.pushState({}, "", "/orders/7?tab=items");
  console.error("payment failed", new TypeError("card declined"));
  console.warn("slow");
  console.warn("signed in", { authorization: "Bearer sk_browser_1", cookie: "sid=c00kie", user: { password: "pw-browser" } });
  // a url with credentials and a query inside an error, and headers in the
  // shapes that serialize without their names.
  console.warn(new Error("request failed https://user:fixture@example.test/path?other=fixture"));
  console.warn(new Error("request failed https://[::1]/x?q=fixture //u:fixture@host.test/x host.test/x?q=fixture data:text/plain,fixture"));
  console.warn("pair", ["cookie", "fixture"]);
  console.warn("headers", [["cookie", "fixture"]], new Headers({ authorization: "Bearer fixture" }));
  usage.recordProviderUsage({ provider: "modal", resource: "gpu.l40s", quantity: 2, unit: "gpu_second" });
  setTimeout(() => {
    throw new RangeError("boom");
  });
  void Promise.reject(new Error("nobody caught me"));
  document.body.dataset.done = "1";
}
// /flaky: the collector is down. flushing on pagehide and shutting down must
// not raise unhandled rejections, and shutdown still undoes everything.
async function flaky() {
  const rejections: string[] = [];
  window.addEventListener("unhandledrejection", (event) => rejections.push(String(event.reason)));
  const { warn } = console;
  const { pushState } = history;
  init({ key, service: "flaky", endpoint, captureConsole: true });
  console.warn("this export will fail");
  window.dispatchEvent(new PageTransitionEvent("pagehide"));
  await sleep(1500);
  await shutdown();
  await sleep(200);
  report({ rejections, consoleRestored: console.warn === warn, historyRestored: history.pushState === pushState });
}

// /restart: init after shutdown does nothing, and shutdown hands back one promise.
async function restart() {
  init({ key, service: "restart-1", endpoint });
  const first = shutdown();
  const second = shutdown();
  await first;
  init({ key, service: "restart-2", endpoint, captureConsole: true });
  console.warn("after restart");
  await fetch(`${api}/after-restart`);
  await shutdown();
  report({ samePromise: first === second });
}

// /oversized: one batch far over the 64 KiB keepalive budget still arrives
// while the page stays open.
async function oversized() {
  init({ key, service: "oversized", endpoint, captureConsole: true });
  for (let i = 0; i < 150; i++) console.warn(`${i} ${"x".repeat(1000)}`);
  window.dispatchEvent(new PageTransitionEvent("pagehide"));
  await sleep(1000);
  report({ sent: 150 });
}

// /retry: a start that can't happen or fails halfway leaves nothing
// recording, and the next init starts for real.
async function retry() {
  const before = [shutdown(), shutdown()];
  const { pushState } = history;
  init({ key, service: "retry-invalid", endpoint: "invalid" });
  // assigning a read-only pushState throws halfway through starting.
  Object.defineProperty(history, "pushState", { value: pushState, writable: false, configurable: true });
  init({ key, service: "retry-failed", endpoint, captureConsole: true });
  // the globals are cleared again: nothing records.
  const rolledBack = !trace.getTracer("probe").startSpan("probe").isRecording();
  await fetch(`${api}/during-rollback`);
  Object.defineProperty(history, "pushState", { value: pushState, writable: true, configurable: true });
  init({ key, service: "retry", endpoint, captureConsole: true });
  const started = trace.getTracer("probe").startSpan("probe").isRecording();
  console.warn("after retry");
  await fetch(`${api}/after-retry`);
  // fetch spans end up to 300 ms later, once the resource timing is in.
  await sleep(600);
  await shutdown();
  report({ sameNoopPromise: before[0] === before[1], rolledBack, started });
}

const scenarios: Record<string, () => Promise<void>> = { "/flaky": flaky, "/restart": restart, "/oversized": oversized, "/retry": retry };
const scenario = scenarios[location.pathname];
if (scenario) void scenario();
else {
  start();
  // the /leaving page only loads, then the test navigates away from it.
  if (location.pathname === "/leaving") document.body.dataset.done = "1";
  else void run();
}
