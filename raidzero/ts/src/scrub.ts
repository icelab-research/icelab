// what never leaves the app: query strings, fragments and credentials of
// every url (in url attributes and anywhere in free text), `data:` payloads,
// segments of the app's sensitive routes, values of fields named like
// secrets, bearer and basic credentials in text, and whatever the app's own
// `redact` hides. shared by the browser and node entries, so both export the
// same scrubbed records. every scan is linear, and each field is capped
// before it is scanned, so no input can make scrubbing slow.

import type { AttributeValue, Attributes, Context } from "@opentelemetry/api";
import type {
  LogRecordProcessor,
  ReadWriteLogRecord,
} from "@opentelemetry/sdk-logs";
import type { Span, SpanProcessor } from "@opentelemetry/sdk-trace";

/** rewrites text before it leaves the app, e.g. to hide tokens in url paths. */
export type Redact = (text: string) => string;

/** what an app adds to the built-in scrubbing. */
export interface ScrubOptions {
  /**
   * routes whose `:name` segments hold secrets, e.g. `/invite/:token`. a
   * route matches the start of any path, compared after percent-decoding,
   * so `/Invite/%74ok` matches too, and the whole segment is replaced.
   */
  redactPaths?: string[] | undefined;
  /** runs last on every recorded string, for anything `redactPaths` can't express. */
  redact?: Redact | undefined;
}

export const REDACTED = "[redacted]";
/** the most text one field keeps. longer text is cut, and the cut marked, before anything scans it. */
export const MAX_TEXT = 16 * 1024;
export const TRUNCATED = "…[truncated]";

// attributes that only ever hold a query or fragment.
const DROPPED_KEYS = ["url.query", "url.fragment"];
// a run of text between whitespace, double quotes, angle brackets and
// backticks. `'` stays inside, so a quote in a password can't split it off.
const TOKEN = /[^\s"<>`]+/g;
// what may sit in front of a url or path inside a token: `(https://…`, `url=/x`.
const LEADING = /^[([{,;']*/;
// `data:` at the start of a token or after a non-scheme character.
const DATA = /(^|[^\w+.-])data:/i;
// a character that ends a token, or the end of the text.
const ENDS_TOKEN = /^$|[\s"<>`]/;
const CLOSING = ")]}>,.;'";
// `bearer` or `basic` and the value after it. anchored on the word, so linear.
const CREDENTIAL = /\b(bearer|basic)(\s+)([\w.~+/=-]+)/gi;

/**
 * true for field names that hold credentials: authorization, cookie,
 * set-cookie, password, secret, api key, and anything ending in token
 * (`access_token`, `csrfToken`). `input_tokens` is a count, not a secret.
 */
export function isSensitiveKey(key: string): boolean {
  const name = key.toLowerCase().replace(/[^a-z]/g, "");
  return (
    /authorization|cookie|password|passwd|secret|apikey/.test(name) ||
    name.endsWith("token")
  );
}

/** json for logging: headers, maps and `[name, value]` pairs become fields, then sensitive fields are replaced. */
export function safeJson(value: unknown): string | undefined {
  return JSON.stringify(value, (key, field: unknown) => {
    if (key && isSensitiveKey(key)) return REDACTED;
    return asFields(field) ?? field;
  });
}

// header-like containers serialize as `{}` or as tuples under numeric keys,
// which hides the names key-based redaction needs. turn them into fields.
function asFields(value: unknown): Record<string, unknown> | undefined {
  if (value instanceof Map) return Object.fromEntries(value);
  if (typeof Headers !== "undefined" && value instanceof Headers)
    return Object.fromEntries(value.entries());
  if (
    typeof URLSearchParams !== "undefined" &&
    value instanceof URLSearchParams
  )
    return Object.fromEntries(value.entries());
  if (!Array.isArray(value) || value.length === 0) return undefined;
  const isPair = (item: unknown): item is [string, unknown] =>
    Array.isArray(item) && item.length === 2 && typeof item[0] === "string";
  // one standalone pair counts only when its name is a secret's: `["cookie", "…"]`.
  if (isPair(value) && isSensitiveKey(value[0]))
    return Object.fromEntries([value]);
  return value.every(isPair) ? Object.fromEntries(value) : undefined;
}

// `%2566` → `%66` → `f`: decoded until it stops changing. a malformed
// escape like `%ZZ` stays as it is and doesn't stop the rest decoding.
function decodeFully(text: string): string {
  let current = text;
  for (let i = 0; i < 5; i++) {
    const next = current.replace(/(?:%[\da-f]{2})+/gi, (run) => {
      try {
        return decodeURIComponent(run);
      } catch {
        return run;
      }
    });
    if (next === current) return current;
    current = next;
  }
  return current;
}

// the segments a server would route on: without empty or `.` segments, and
// with `..` resolved, or kept as a segment when `resolve` is off.
function routable(
  segments: string[],
  resolve: boolean,
): { index: number; value: string }[] {
  const out: { index: number; value: string }[] = [];
  segments.forEach((value, index) => {
    if (value === "" || value === ".") return;
    if (value === ".." && resolve) out.pop();
    else out.push({ index, value });
  });
  return out;
}

const isDigit = (char: string | undefined) =>
  char !== undefined && char >= "0" && char <= "9";

// a stack frame's `:line:col` and closing brackets at the end of `text`,
// kept when the query in front of them goes. scanned from the end, once.
function tailOf(text: string): string {
  let start = text.length;
  while (start > 0 && CLOSING.includes(text[start - 1]!)) start--;
  let i = start;
  while (isDigit(text[i - 1])) i--;
  if (i < start && text[i - 1] === ":") {
    let j = i - 1;
    while (isDigit(text[j - 1])) j--;
    if (j < i - 1 && text[j - 1] === ":") start = j - 1;
  }
  return text.slice(start);
}

// a host without a scheme, as in `host.test/x`: dotted labels ending in letters, maybe a port.
function isHost(authority: string): boolean {
  const [host = "", port, extra] = authority.split(":");
  if (extra !== undefined || (port !== undefined && !/^\d+$/.test(port)))
    return false;
  const labels = host.split(".");
  return (
    labels.length > 1 &&
    labels.every((label) => /^[a-z\d-]+$/i.test(label)) &&
    /^[a-z]{2,}$/i.test(labels.at(-1)!)
  );
}

// `host.test` or `localhost`: no userinfo in front of a `?`.
// `u:123` could be a password, so a bare name only counts as `localhost`.
const isHostOrName = (text: string) =>
  isHost(text) || /^localhost(:\d+)?$/i.test(text);

// at most MAX_TEXT utf-8 bytes. the token the cut lands in goes too, so a
// url cut before its `@` can't leave its userinfo behind.
const encoder = new TextEncoder();
const decoder = new TextDecoder();
function capped(input: string): string {
  if (input.length <= MAX_TEXT / 3) return input;
  const head = input.slice(0, MAX_TEXT);
  const bytes = encoder.encode(head);
  if (head.length === input.length && bytes.length <= MAX_TEXT) return input;
  const kept = decoder
    .decode(bytes.subarray(0, MAX_TEXT))
    .replace(/\uFFFD$/, "");
  // the cut lands inside a token unless the next character ends one.
  let end = kept.length;
  if (!ENDS_TOKEN.test(input.charAt(end)))
    while (end > 0 && !ENDS_TOKEN.test(kept[end - 1]!)) end--;
  return kept.slice(0, end) + TRUNCATED;
}

// a basic credential is base64, and usually of `user:pass`.
function looksLikeBasic(value: string): boolean {
  if (
    value.length < 8 ||
    value.length % 4 !== 0 ||
    !/^[A-Za-z\d+/]+={0,2}$/.test(value)
  )
    return false;
  if (/[\d+/=]/.test(value)) return true;
  try {
    return atob(value).includes(":");
  } catch {
    return false;
  }
}

/** removes query, fragment and credentials from text, and the app's sensitive segments from paths. */
export class Scrubber {
  private readonly routes: string[][];
  private readonly redact: Redact | undefined;

  constructor(options: ScrubOptions = {}) {
    this.routes = (options.redactPaths ?? []).map((route) =>
      route
        .split("/")
        .filter(Boolean)
        .map((segment) =>
          segment.startsWith(":") ? ":" : decodeFully(segment).toLowerCase(),
        ),
    );
    this.redact = options.redact;
  }

  /**
   * a path (no query) with every segment a sensitive route names replaced.
   * routes match the fully decoded path, so an encoded `/` counts as a
   * separator. when the decoded segments don't line up with the raw ones,
   * everything from the first sensitive segment on is replaced.
   */
  path(pathname: string): string {
    if (this.routes.length === 0) return pathname;
    const whole = decodeFully(pathname).split("/");
    const raw = pathname.split("/");
    const rawDecoded = raw.map(decodeFully);
    let cut: string | undefined;
    // with `..` resolved, as a server routes, and as written, as it reads:
    // a match in either one is replaced.
    for (const resolve of [true, false]) {
      const decoded = routable(whole, resolve);
      const segments = routable(rawDecoded, resolve);
      const aligned =
        segments.length === decoded.length &&
        segments.every((s, i) => s.value === decoded[i]!.value);
      for (const route of this.routes) {
        if (route.length > decoded.length) continue;
        if (
          !route.every(
            (part, i) =>
              part === ":" || part === decoded[i]!.value.toLowerCase(),
          )
        )
          continue;
        route.forEach((part, i) => {
          if (part !== ":") return;
          if (aligned) {
            raw[segments[i]!.index] = REDACTED;
            return;
          }
          const kept = [
            "",
            ...decoded.slice(0, i).map((s) => s.value),
            REDACTED,
          ].join("/");
          if (cut === undefined || kept.length < cut.length) cut = kept;
        });
      }
    }
    return cut ?? raw.join("/");
  }

  /** free text: every url scrubbed, bare paths without query, credentials hidden, then `redact`. */
  text(input: string): string {
    // cut first, so nothing below ever scans more than MAX_TEXT.
    const text = capped(input);
    const scrubbed = text
      .replace(TOKEN, (token) => this.token(token))
      .replace(
        CREDENTIAL,
        (
          match,
          word: string,
          gap: string,
          value: string,
          offset: number,
          whole: string,
        ) => {
          // a value right after an `authorization` header, or one shaped like a credential.
          const afterHeader = /authori[sz]ation\W*$/i.test(
            whole.slice(Math.max(0, offset - 40), offset),
          );
          const shaped =
            word.toLowerCase() === "bearer"
              ? value.length >= 16
              : looksLikeBasic(value);
          return afterHeader || shaped ? `${word}${gap}${REDACTED}` : match;
        },
      );
    return this.redact ? this.redact(scrubbed) : scrubbed;
  }

  // one whitespace-free token. every `scheme://` in it starts its own url,
  // so a second url can't hide in the first one's path.
  private token(token: string): string {
    // a `data:` url loses everything after it, urls inside its payload too.
    // one after a `://` is inside that url (`u:p,data:x@host`), which scrubs it.
    const data = DATA.exec(token);
    const scheme = token.indexOf("://");
    if (data && (scheme === -1 || data.index < scheme)) {
      const cut = data.index + data[1]!.length;
      return this.token(token.slice(0, cut)) + `data:${REDACTED}`;
    }
    const pieces: { start: number; marker: number }[] = [];
    let from = 0;
    for (
      let marker = token.indexOf("://");
      marker !== -1;
      marker = token.indexOf("://", from)
    ) {
      // the scheme is the letters, digits, `+`, `.` and `-` right before `://`, starting with a letter.
      let start = marker;
      while (start > from && /[a-z\d+.-]/i.test(token[start - 1]!)) start--;
      while (start < marker && !/[a-z]/i.test(token[start]!)) start++;
      // a `://` after this url's `?` or `#` is part of its query, which goes,
      // unless a quote opens it: `['https://a?x','https://b']` is a list.
      const query = token.slice(from, start).search(/[?#]/);
      if (pieces.length > 0 && query !== -1 && token[start - 1] !== "'") break;
      pieces.push({ start, marker });
      from = marker + 3;
    }
    if (pieces.length === 0) return this.plain(token);
    let out = this.plain(token.slice(0, pieces[0]!.start));
    pieces.forEach(({ start, marker }, i) => {
      const end = pieces[i + 1]?.start ?? token.length;
      out += this.address(
        token.slice(start, marker + 3),
        token.slice(marker + 3, end),
      );
    });
    return out;
  }

  // a token with no `scheme://`: a scheme-less `//host` or `host.tld/…`, a `data:` url or a bare path.
  private plain(token: string): string {
    // what's left after a leading bracket, or after `name=`, decides what the token is.
    let lead = LEADING.exec(token)![0].length;
    const equals = token.indexOf("=");
    const slash = token.indexOf("/");
    if (equals !== -1 && (slash === -1 || equals < slash))
      lead = equals + 1 + LEADING.exec(token.slice(equals + 1))![0].length;
    const before = token.slice(0, lead);
    const rest = token.slice(lead);
    if (rest.startsWith("//"))
      return before + this.address("//", rest.slice(2));
    const firstSlash = rest.indexOf("/");
    if (firstSlash > 0) {
      const authority = rest.slice(0, firstSlash);
      if (isHost(authority.slice(authority.lastIndexOf("@") + 1)))
        return before + this.address("", rest);
    }
    if (rest.startsWith("/"))
      return before + this.withTail(rest, (path) => this.path(path));
    return token;
  }

  // everything after `scheme://`, `//` or nothing: userinfo goes, the host stays, the path is scrubbed.
  private address(scheme: string, rest: string): string {
    const slash = rest.indexOf("/");
    const authority = slash === -1 ? rest : rest.slice(0, slash);
    // userinfo ends at the last `@` before the path, even with `?`, `#` or
    // `:` in a password. when a `?` or `#` comes first and what's before it
    // is a plain host, the `@` is in the query (`?email=a@b.test`), which goes.
    const at = authority.lastIndexOf("@");
    const query = authority.search(/[?#]/);
    let hostAndPath = at === -1 ? rest : rest.slice(at + 1);
    if (
      at !== -1 &&
      query !== -1 &&
      query < at &&
      isHostOrName(authority.slice(0, query))
    ) {
      hostAndPath = rest.slice(0, query);
    }
    return (
      scheme +
      this.withTail(hostAndPath, (text) => {
        const pathStart = text.indexOf("/");
        return pathStart === -1
          ? text
          : text.slice(0, pathStart) + this.path(text.slice(pathStart));
      })
    );
  }

  // drops the query and fragment. a stack frame's `:line:col` and closing brackets after them stay.
  private withTail(
    text: string,
    scrub: (beforeQuery: string) => string,
  ): string {
    const query = text.search(/[?#]/);
    if (query === -1) return scrub(text);
    return scrub(text.slice(0, query)) + tailOf(text.slice(query));
  }

  /** the scrubbed value for one attribute, or undefined to drop it. */
  attribute(key: string, value: AttributeValue): AttributeValue | undefined {
    if (DROPPED_KEYS.includes(key)) return undefined;
    if (isSensitiveKey(key)) return REDACTED;
    if (Array.isArray(value))
      return value.map((item) =>
        typeof item === "string" ? this.text(item) : item,
      ) as AttributeValue;
    return typeof value === "string" ? this.text(value) : value;
  }

  /** scrubs an attributes object in place. */
  attributes(attributes: Attributes): void {
    for (const [key, value] of Object.entries(attributes)) {
      if (value === undefined) continue;
      const next = this.attribute(key, value);
      if (next === undefined) delete attributes[key];
      else attributes[key] = next;
    }
  }
}

/** scrubs every span as it ends, before any exporter sees it. */
export class ScrubSpanProcessor implements SpanProcessor {
  constructor(private readonly scrub: Scrubber) {}
  onStart(_span: Span, _parent: Context): void {}
  // the last moment a span can still change: every attribute is set by now.
  onEnding(span: Span): void {
    // instrumentations name spans after the route, the raw path or the whole url.
    span.updateName(this.scrub.text(span.name));
    this.scrub.attributes(span.attributes);
    for (const event of span.events)
      if (event.attributes) this.scrub.attributes(event.attributes);
  }
  onEnd(): void {}
  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}

/** scrubs every log record before it is queued for export. */
export class ScrubLogProcessor implements LogRecordProcessor {
  constructor(private readonly scrub: Scrubber) {}
  onEmit(record: ReadWriteLogRecord): void {
    if (typeof record.body === "string")
      record.setBody(this.scrub.text(record.body));
    // setAttribute can't remove a key, so scrub the record's own object.
    this.scrub.attributes(record.attributes);
  }
  forceFlush(): Promise<void> {
    return Promise.resolve();
  }
  shutdown(): Promise<void> {
    return Promise.resolve();
  }
}
