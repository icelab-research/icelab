// who and where: the session and installation ids, and the signed-in user.

import type { Attributes, Context } from "@opentelemetry/api";
import type {
  ReadWriteLogRecord,
  LogRecordProcessor,
} from "@opentelemetry/sdk-logs";
import type { Span, SpanProcessor } from "@opentelemetry/sdk-trace";

/** the signed-in person, stamped on every span and log after `setUser`. */
export interface User {
  id: string;
  email?: string;
  name?: string;
}

const SESSION_KEY = "raidzero.session.id";
const INSTALLATION_KEY = "raidzero.installation.id";

function randomId(): string {
  if (typeof crypto.randomUUID === "function") return crypto.randomUUID();
  // randomUUID needs a secure context; plain http still gets a v4 uuid.
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6]! & 0x0f) | 0x40;
  bytes[8] = (bytes[8]! & 0x3f) | 0x80;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}

function remembered(storage: () => Storage, key: string): string {
  try {
    const store = storage();
    const saved = store.getItem(key);
    if (saved) return saved;
    const fresh = randomId();
    store.setItem(key, fresh);
    return fresh;
  } catch {
    // storage can be blocked (private mode, sandboxed frames); fall back to one per page.
    return randomId();
  }
}

/**
 * `session.id`: one per tab, kept across reloads, gone when the tab closes.
 * the browser's version of the mobile sdk's one-per-launch session.
 */
export function sessionId(): string {
  return remembered(() => window.sessionStorage, SESSION_KEY);
}

/** `app.installation.id`: one per browser profile, like one install of the mobile app. */
export function installationId(): string {
  return remembered(() => window.localStorage, INSTALLATION_KEY);
}

/** attributes that change while the page runs, stamped on records as they are made. */
export class LiveAttributes {
  private values: Attributes = {};

  setUser(user: User | null): void {
    const next: Attributes = { ...this.values };
    delete next["user.id"];
    delete next["user.email"];
    delete next["user.full_name"];
    if (user) {
      next["user.id"] = user.id;
      if (user.email) next["user.email"] = user.email;
      if (user.name) next["user.full_name"] = user.name;
    }
    this.values = next;
  }

  /** the user, plus the page's path for logs. spans skip the path: on an http span `url.path` means the request's. */
  snapshot(withPage: boolean): Attributes {
    return withPage
      ? { "url.path": location.pathname, ...this.values }
      : this.values;
  }
}

export class LiveSpanProcessor implements SpanProcessor {
  constructor(private readonly live: LiveAttributes) {}
  onStart(span: Span, _parent: Context): void {
    // span-specific attributes set later still win.
    span.setAttributes(this.live.snapshot(false));
  }
  onEnd(): void {}
  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

export class LiveLogProcessor implements LogRecordProcessor {
  constructor(private readonly live: LiveAttributes) {}
  onEmit(record: ReadWriteLogRecord): void {
    // attributes the record already has win, so a log can still say who it is about.
    for (const [key, value] of Object.entries(this.live.snapshot(true))) {
      if (record.attributes[key] === undefined) record.setAttribute(key, value);
    }
  }
  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
