// the collab wire protocol, input checks and comment table, shared by the self-hosted
// server (./server.ts) and the cloudflare worker (../worker/src/index.ts).
// keep this file free of imports: the npm package ships it alone so the worker can bundle it.

/** Comments sent in one `init` snapshot. */
export const LIST_LIMIT = 250;
export const MAX_FRAME_BYTES = 8192;
export const MAX_BODY_LENGTH = 2000;
export const MAX_PATH_LENGTH = 200;
export const MAX_ANCHOR_LENGTH = 120;
export const MAX_EXCERPT_LENGTH = 140;
export const MAX_NAME_LENGTH = 80;
export const MAX_PEER_ID_LENGTH = 32;
const MAX_REQUEST_ID_LENGTH = 64;
export const MAX_COMMENT_ID_LENGTH = 64;
export const MAX_EDIT_TOKEN_LENGTH = 64;
/** Longest `page_url`. */
export const MAX_URL_LENGTH = 500;
/** Longest avatar or webhook link. */
export const MAX_EXTERNAL_URL_LENGTH = 512;
export const MAX_CURSOR_Y = 100000;
export const DEFAULT_COLOR = "#0070f3";
export const DEFAULT_NAME = "Visitor";
export const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** A free-floating pin, the only anchor a thread can be moved to. */
export const XY_ANCHOR_RE = /^xy:\d+(?:\.\d+)?:\d+(?:\.\d+)?$/;

export interface CollabComment {
  id: string;
  page_path: string;
  /** Full URL of the page (origin + path) the comment was left on, as the browser reported it. Empty for older comments. */
  page_url?: string;
  anchor_id: string;
  excerpt: string;
  author_id?: string;
  author_name: string;
  author_avatar: string | null;
  author_color: string;
  is_verified: boolean;
  resolved?: boolean;
  body: string;
  created_at: string;
}

/** Who a socket belongs to, as the server announces it to the room. */
export interface PeerIdentity {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  isVerified: boolean;
}

/** Every frame a collab server sends. */
export type ServerMessage =
  | { type: "init"; comments: CollabComment[]; peers: PeerIdentity[] }
  | { type: "peers"; peers: PeerIdentity[] }
  | ({
      type: "cursor";
      peerId: string;
      x: number;
      y: number;
      mode: "select" | "comment";
      hoveredAnchor: string | null;
    } & Omit<PeerIdentity, "id">)
  | { type: "typing"; peerId: string; name: string; color: string; anchorId: string; typing: boolean }
  | { type: "comment:created"; comment: CollabComment }
  | { type: "comment:updated"; id: string; body: string }
  | { type: "comment:moved"; anchorId: string; nextAnchorId: string; excerpt?: string }
  | { type: "comment:resolved"; anchorId: string; resolved: boolean }
  | { type: "comment:resolve:ok"; anchorId: string; resolved: boolean; requestId: string }
  | {
      type: "comment:resolve:error";
      anchorId: string;
      resolved: boolean;
      reason: "not_found" | "invalid_anchor" | "unconfirmed";
      requestId?: string;
    };

/** Reply only to the requester. Older clients expect just the room broadcast on success. */
export function sendResolveReply(
  socket: { send(data: string): void },
  anchorId: string,
  resolved: boolean,
  rawRequestId: unknown,
  reason?: Extract<ServerMessage, { type: "comment:resolve:error" }>["reason"],
): void {
  const requestId = str(rawRequestId, MAX_REQUEST_ID_LENGTH);
  if (!reason && !requestId) return;
  const reply: ServerMessage = reason
    ? { type: "comment:resolve:error", anchorId, resolved, reason, ...(requestId ? { requestId } : {}) }
    : { type: "comment:resolve:ok", anchorId, resolved, requestId };
  try {
    socket.send(JSON.stringify(reply));
  } catch {
    // requester disconnected after the write
  }
}

/** The room for a page path, without trailing slashes, or null when it isn't one. */
export function validPath(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed.startsWith("/") || trimmed.length > MAX_PATH_LENGTH || /[\s<>"]/.test(trimmed)) return null;
  return trimmed.replace(/\/+$/, "") || "/";
}

/** Trimmed text cut to `max` characters, or "" for anything but a string. */
export function str(raw: unknown, max: number): string {
  return typeof raw === "string" ? raw.trim().slice(0, max) : "";
}

export function safeColor(raw: unknown): string {
  return typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : DEFAULT_COLOR;
}

/** An http(s) link of at most 500 characters without credentials, or "" when the client sent none or a bad one. */
export function safePageUrl(raw: unknown): string {
  const value = str(raw, MAX_URL_LENGTH + 1);
  if (!value || value.length > MAX_URL_LENGTH || /\s/.test(value)) return "";
  try {
    const { protocol, username, password } = new URL(value);
    return (protocol === "https:" || protocol === "http:") && !username && !password ? value : "";
  } catch {
    return "";
  }
}

/** The parsed form of a link using one of `protocols`, or null when it's bad or too long. */
function parsedUrl(raw: unknown, protocols: string[]): string | null {
  const value = str(raw, MAX_EXTERNAL_URL_LENGTH + 1);
  if (!value || value.length > MAX_EXTERNAL_URL_LENGTH) return null;
  try {
    const url = new URL(value);
    return protocols.includes(url.protocol) ? url.toString() : null;
  } catch {
    return null;
  }
}

/**
 * An https avatar link, or null. By default a long link is cut and the text kept as sent
 * (self-hosted server); `normalize` rejects long links and returns the parsed form (worker).
 */
export function safeAvatar(raw: unknown, { normalize = false }: { normalize?: boolean } = {}): string | null {
  if (normalize) return parsedUrl(raw, ["https:"]);
  const value = str(raw, MAX_EXTERNAL_URL_LENGTH);
  if (!value) return null;
  try {
    return new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

export function safeWebhookUrl(raw: unknown): string | null {
  return parsedUrl(raw, ["https:", "http:"]);
}

export const COLLAB_COMMENTS_TABLE = "collab_comments";

/** Every column sent to clients: all but `edit_token`, which must never leave the server. */
export const COLLAB_COMMENTS_COLUMNS =
  "id, page_path, page_url, anchor_id, excerpt, author_id, author_name, author_avatar, author_color, is_verified, resolved, body, created_at";

/** Text columns missing from sqlite tables made by older versions. */
export const LEGACY_SQLITE_COLUMNS = ["author_id", "edit_token", "page_url"] as const;
/** Text columns missing from postgres tables made by older versions. */
export const LEGACY_POSTGRES_COLUMNS = ["page_url"] as const;

/** Creates the comment table in sqlite or postgres. `table` is not escaped: pass a checked name. */
export function createCollabCommentsTableSql(table = COLLAB_COMMENTS_TABLE): string {
  return `CREATE TABLE IF NOT EXISTS ${table} (
    id TEXT PRIMARY KEY,
    page_path TEXT NOT NULL,
    page_url TEXT NOT NULL DEFAULT '',
    anchor_id TEXT NOT NULL,
    excerpt TEXT NOT NULL DEFAULT '',
    author_id TEXT NOT NULL DEFAULT '',
    edit_token TEXT NOT NULL DEFAULT '',
    author_name TEXT NOT NULL,
    author_avatar TEXT,
    author_color TEXT NOT NULL DEFAULT '${DEFAULT_COLOR}',
    is_verified INTEGER NOT NULL DEFAULT 0,
    resolved INTEGER NOT NULL DEFAULT 0,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`;
}

/** Adds one legacy text column. sqlite has no `IF NOT EXISTS` here and throws when the column is there. */
export function addCollabColumnSql(table: string, column: string, { ifNotExists = false } = {}): string {
  return `ALTER TABLE ${table} ADD COLUMN ${ifNotExists ? "IF NOT EXISTS " : ""}${column} TEXT NOT NULL DEFAULT ''`;
}
