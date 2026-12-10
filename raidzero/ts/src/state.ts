// one sdk per page or process, even when two copies of the package are
// installed: the guard lives on a global symbol both copies share.

import { context, logs, propagation, trace } from "@opentelemetry/api";

interface SdkState {
  started: boolean;
  /** the esm loader hook is in (node). node can't take it out again. */
  hooked?: boolean;
  stop?: () => Promise<void>;
  stopping?: Promise<void>;
}

const KEY = Symbol.for("raidzero.sdk");
const DONE = Promise.resolve();

export function sdkState(): SdkState {
  const scope = globalThis as { [KEY]?: SdkState };
  scope[KEY] ??= { started: false };
  return scope[KEY];
}

/** the started sdk's stop, run once; before any start, one resolved promise. */
export function shutdownOnce(): Promise<void> {
  const state = sdkState();
  if (!state.stop) return DONE;
  state.stopping ??= state.stop();
  return state.stopping;
}

/** runs undo steps newest first; one failing doesn't stop the rest. */
export function undoAll(steps: (() => void)[]): void {
  for (const step of steps.reverse()) {
    try {
      step();
    } catch {
      // keep undoing.
    }
  }
}

/** clears the opentelemetry globals, so a later start can set them again. */
export function clearGlobals(): void {
  trace.disable();
  logs.disable();
  propagation.disable();
  context.disable();
}

export function ignore(): void {}
