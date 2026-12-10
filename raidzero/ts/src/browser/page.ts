// what the page itself reports: uncaught errors, route changes and web vitals.
// each function returns its own undo, so `init` can be torn down in tests.

import { type Logger, SeverityNumber, type Tracer } from "@opentelemetry/api";
import { onCLS, onFCP, onINP, onLCP, onTTFB, type Metric } from "web-vitals";
import { emitError } from "../capture";

/** uncaught errors and unhandled promise rejections. */
export function captureErrors(logger: Logger): () => void {
  const onError = (event: ErrorEvent) =>
    emitError(logger, event.error ?? event.message);
  const onRejection = (event: PromiseRejectionEvent) =>
    emitError(logger, event.reason);
  window.addEventListener("error", onError);
  window.addEventListener("unhandledrejection", onRejection);
  return () => {
    window.removeEventListener("error", onError);
    window.removeEventListener("unhandledrejection", onRejection);
  };
}

/**
 * one `route.change` span per new path: the first page, every pushState and
 * replaceState, and back/forward. query strings and fragments are never recorded.
 */
export function captureRoutes(tracer: Tracer): () => void {
  let current = "";
  const record = () => {
    const path = location.pathname;
    if (path === current) return;
    current = path;
    tracer
      .startSpan("route.change", {
        attributes: {
          "url.path": path,
          "url.full": `${location.origin}${path}`,
        },
      })
      .end();
  };
  const { pushState, replaceState } = history;
  history.pushState = function (...args: Parameters<History["pushState"]>) {
    pushState.apply(this, args);
    record();
  };
  history.replaceState = function (
    ...args: Parameters<History["replaceState"]>
  ) {
    replaceState.apply(this, args);
    record();
  };
  window.addEventListener("popstate", record);
  record();
  return () => {
    history.pushState = pushState;
    history.replaceState = replaceState;
    window.removeEventListener("popstate", record);
  };
}

/**
 * core web vitals as `browser.web_vital` log events. web-vitals reports most
 * when the page is hidden. it can't unsubscribe, so the returned stop only
 * mutes it: its listeners stay until the page goes.
 */
export function captureWebVitals(logger: Logger): () => void {
  let live = true;
  const report = (metric: Metric) =>
    live &&
    logger.emit({
      eventName: "browser.web_vital",
      severityNumber: SeverityNumber.INFO,
      severityText: "INFO",
      body: `${metric.name} ${metric.value}`,
      attributes: {
        "web_vital.name": metric.name,
        "web_vital.value": metric.value,
        "web_vital.rating": metric.rating,
        "web_vital.id": metric.id,
        "web_vital.navigation_type": metric.navigationType,
      },
    });
  onCLS(report);
  onFCP(report);
  onINP(report);
  onLCP(report);
  onTTFB(report);
  return () => {
    live = false;
  };
}
