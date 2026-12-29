// server-side collab: the bundled worker's websocket protocol for any runtime,
// with comments saved to your own database through a small store interface.
import type { CollabComment } from "./types";

/** Where a self-hosted collab server keeps comments. Every call is scoped to one page path. */
export interface CollabStore {
  /** The newest 250 comments on a page, oldest first. */
  list(pagePath: string): Promise<CollabComment[]>;
  /** Saves a new comment. Returns false when the id already exists (a replayed message). */
  insert(comment: CollabComment, editToken: string): Promise<boolean>;
  /** Changes a comment's body. Returns false unless `editToken` matches the one it was created with. */
  update(pagePath: string, id: string, body: string, editToken: string): Promise<boolean>;
  /** Re-pins a thread to a new anchor. Returns false when no comment had `anchorId`. */
  move(pagePath: string, anchorId: string, nextAnchorId: string, excerpt: string | null): Promise<boolean>;
  /** Marks a thread resolved or open. Returns false when no comment had `anchorId` (legacy void results require snapshot verification). */
  resolve(pagePath: string, anchorId: string, resolved: boolean): Promise<boolean | void>;
}

type Row = Record<string, unknown>;
/** Runs one parameterized statement and returns its rows. */
export type SqlQuery = (text: string, params: unknown[]) => Promise<ArrayLike<Row>> | ArrayLike<Row>;

/** A SQLite handle with `prepare(sql).all(...params)`: `bun:sqlite`, `node:sqlite` or `better-sqlite3`. */
export interface SqliteDatabase {
  prepare(sql: string): { all(...params: unknown[]): unknown[]; run(...params: unknown[]): unknown };
}

export interface SqlStoreOptions {
  /** Table name (default `"collab_comments"`), created on first use. */
  table?: string;
}

const LIST_LIMIT = 250;

/** Keeps comments in process memory. Lost on restart; for local development. */
export function memoryStore(): CollabStore {
  const rows: { comment: CollabComment; editToken: string }[] = [];
  const onPage = (pagePath: string) => rows.filter((r) => r.comment.page_path === pagePath);
  return {
    async list(pagePath) {
      return onPage(pagePath)
        .slice(-LIST_LIMIT)
        .map((r) => ({ ...r.comment }));
    },
    async insert(comment, editToken) {
      if (rows.some((r) => r.comment.id === comment.id)) return false;
      rows.push({ comment: { ...comment }, editToken });
      return true;
    },
    async update(pagePath, id, body, editToken) {
      const row = onPage(pagePath).find((r) => r.comment.id === id);
      if (!row || !row.editToken || row.editToken !== editToken) return false;
      row.comment.body = body;
      return true;
    },
    async move(pagePath, anchorId, nextAnchorId, excerpt) {
      const moved = onPage(pagePath).filter((r) => r.comment.anchor_id === anchorId);
      for (const r of moved) {
        r.comment.anchor_id = nextAnchorId;
        if (excerpt !== null) r.comment.excerpt = excerpt;
      }
      return moved.length > 0;
    },
    async resolve(pagePath, anchorId, resolved) {
      const matched = onPage(pagePath).filter((r) => r.comment.anchor_id === anchorId);
      for (const r of matched) r.comment.resolved = resolved;
      return matched.length > 0;
    },
  };
}

/**
 * Saves comments in Postgres. Pass a connection string (Bun only, uses `Bun.SQL`)
 * or a query function for any client, e.g. `(text, params) => pool.query(text, params).then((r) => r.rows)`.
 */
export function postgresStore(db: string | SqlQuery, options: SqlStoreOptions = {}): CollabStore {
  let query: SqlQuery;
  if (typeof db === "string") {
    const bun = (globalThis as { Bun?: { SQL: new (url: string) => { unsafe: SqlQuery } } }).Bun;
    if (!bun) throw new Error("postgresStore(connectionString) needs Bun; on Node pass a query function instead");
    const sql = new bun.SQL(db);
    query = (text, params) => sql.unsafe(text, params);
  } else {
    query = db;
  }
  // postgres numbers its placeholders.
  return sqlStore((text, params) => {
    let n = 0;
    return query(text.replace(/\?/g, () => `$${++n}`), params);
  }, options, false);
}

/** Saves comments in SQLite. Pass a file path (Bun only, uses `bun:sqlite`) or an open database handle. */
export function sqliteStore(db: string | SqliteDatabase, options: SqlStoreOptions = {}): CollabStore {
  const handle: Promise<SqliteDatabase> =
    typeof db === "string"
      ? import(/* @vite-ignore */ "bun:sqlite" as string).then(
          (mod: { Database: new (path: string) => SqliteDatabase }) => new mod.Database(db),
        )
      : Promise.resolve(db);
  return sqlStore(async (text, params) => {
    const statement = (await handle).prepare(text);
    // better-sqlite3 only allows all() on statements that return rows.
    if (/^\s*SELECT\b|\bRETURNING\b/i.test(text)) return statement.all(...params) as Row[];
    statement.run(...params);
    return [];
  }, options, true);
}

function sqlStore(query: SqlQuery, { table = "collab_comments" }: SqlStoreOptions, sqlite: boolean): CollabStore {
  if (!/^[A-Za-z_][A-Za-z0-9_]{0,62}$/.test(table)) throw new Error(`invalid collab table name: ${table}`);
  const columns =
    "id, page_path, page_url, anchor_id, excerpt, author_id, author_name, author_avatar, author_color, is_verified, resolved, body, created_at";
  let ready: Promise<unknown> | null = null;
  const run = async (text: string, params: unknown[] = []) => {
    ready ??= (async () => {
      await query(
        `CREATE TABLE IF NOT EXISTS ${table} (
          id TEXT PRIMARY KEY,
          page_path TEXT NOT NULL,
          page_url TEXT NOT NULL DEFAULT '',
          anchor_id TEXT NOT NULL,
          excerpt TEXT NOT NULL DEFAULT '',
          author_id TEXT NOT NULL DEFAULT '',
          edit_token TEXT NOT NULL DEFAULT '',
          author_name TEXT NOT NULL,
          author_avatar TEXT,
          author_color TEXT NOT NULL DEFAULT '#0070f3',
          is_verified INTEGER NOT NULL DEFAULT 0,
          resolved INTEGER NOT NULL DEFAULT 0,
          body TEXT NOT NULL,
          created_at TEXT NOT NULL
        )`,
        [],
      );
      // tables from older versions lack these columns: the README's old sqlite sample
      // had no author_id or edit_token, and 0.2.x had no page_url.
      for (const column of sqlite ? ["author_id", "edit_token", "page_url"] : ["page_url"]) {
        // postgres locks the whole table for ALTER even when the column exists, so look first.
        if (!sqlite) {
          const found = await query(
            "SELECT 1 FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = ? AND column_name = ?",
            [table.toLowerCase(), column],
          );
          if (Array.from(found).length > 0) continue;
        }
        try {
          await query(`ALTER TABLE ${table} ADD COLUMN ${sqlite ? "" : "IF NOT EXISTS "}${column} TEXT NOT NULL DEFAULT ''`, []);
        } catch (err) {
          // only an existing column is fine; anything else (e.g. SQLITE_BUSY) fails setup so it retries.
          // postgres says `column ... already exists`.
          if (!/duplicate column|already exists/i.test(String((err as Error)?.message ?? err))) throw err;
        }
      }
      await query(`CREATE INDEX IF NOT EXISTS ${table}_page_created ON ${table} (page_path, created_at)`, []);
    })().catch((err) => {
      ready = null; // retry setup on the next call
      throw err;
    });
    await ready;
    return Array.from(await query(text, params));
  };

  return {
    async list(pagePath) {
      const rows = await run(
        `SELECT * FROM (
           SELECT ${columns} FROM ${table} WHERE page_path = ? ORDER BY created_at DESC LIMIT ${LIST_LIMIT}
         ) recent ORDER BY created_at ASC`,
        [pagePath],
      );
      return rows.map((row) => ({
        ...(row as unknown as CollabComment),
        is_verified: Boolean(Number(row.is_verified)),
        resolved: Boolean(Number(row.resolved)),
      }));
    },
    async insert(c, editToken) {
      const rows = await run(
        `INSERT INTO ${table} (${columns}, edit_token) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
         ON CONFLICT (id) DO NOTHING RETURNING id`,
        [
          c.id, c.page_path, c.page_url ?? "", c.anchor_id, c.excerpt, c.author_id ?? "", c.author_name, c.author_avatar,
          c.author_color, c.is_verified ? 1 : 0, c.resolved ? 1 : 0, c.body, c.created_at, editToken,
        ],
      );
      return rows.length > 0;
    },
    async update(pagePath, id, body, editToken) {
      const rows = await run(
        `UPDATE ${table} SET body = ? WHERE page_path = ? AND id = ? AND edit_token <> '' AND edit_token = ? RETURNING id`,
        [body, pagePath, id, editToken],
      );
      return rows.length > 0;
    },
    async move(pagePath, anchorId, nextAnchorId, excerpt) {
      const rows = await run(
        `UPDATE ${table} SET anchor_id = ?, excerpt = COALESCE(?, excerpt) WHERE page_path = ? AND anchor_id = ? RETURNING id`,
        [nextAnchorId, excerpt, pagePath, anchorId],
      );
      return rows.length > 0;
    },
    async resolve(pagePath, anchorId, resolved) {
      const rows = await run(
        `UPDATE ${table} SET resolved = ? WHERE page_path = ? AND anchor_id = ? RETURNING id`,
        [resolved ? 1 : 0, pagePath, anchorId],
      );
      return rows.length > 0;
    },
  };
}

/** Anything with `send(string)`: a Bun `ServerWebSocket`, a `ws` socket, a Deno `WebSocket`. */
export interface CollabSocket {
  send(data: string): void;
}

export interface CollabServerOptions {
  /** Where comments are saved. Defaults to `memoryStore()`. */
  store?: CollabStore;
  /** Called after a new comment is saved, e.g. to notify a coding agent or a chat channel. */
  onComment?: (comment: CollabComment) => void | Promise<void>;
}

interface Peer {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  isVerified: boolean;
}

interface Connection {
  room: string;
  verified: boolean;
  peer: Peer | null;
  /** false until the socket has its `init` snapshot, so no live frame can arrive before it. */
  ready: boolean;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function validPath(raw: string | null): string | null {
  const trimmed = raw?.trim() ?? "";
  if (!trimmed.startsWith("/") || trimmed.length > 200 || /[\s<>"]/.test(trimmed)) return null;
  return trimmed.replace(/\/+$/, "") || "/";
}

function str(raw: unknown, max: number): string {
  return typeof raw === "string" ? raw.trim().slice(0, max) : "";
}

function safeColor(raw: unknown): string {
  return typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw) ? raw : "#0070f3";
}

/** An http(s) link of at most 500 characters without credentials, or "" when the client sent none or a bad one. */
function safePageUrl(raw: unknown): string {
  const value = str(raw, 501);
  if (!value || value.length > 500 || /\s/.test(value)) return "";
  try {
    const { protocol, username, password } = new URL(value);
    return (protocol === "https:" || protocol === "http:") && !username && !password ? value : "";
  } catch {
    return "";
  }
}

function safeAvatar(raw: unknown): string | null {
  const value = str(raw, 512);
  try {
    return value && new URL(value).protocol === "https:" ? value : null;
  } catch {
    return null;
  }
}

/**
 * The collab protocol for a self-hosted WebSocket server. Wire `open`, `message`
 * and `close` to your server's socket events; comments go to `options.store`.
 */
export function createCollabServer(options: CollabServerOptions = {}) {
  const store = options.store ?? memoryStore();
  const connections = new Map<CollabSocket, Connection>();
  // comment writes and snapshots run one at a time per room, in the order they arrived.
  const queues = new Map<string, Promise<unknown>>();
  const inOrder = <T>(room: string, task: () => Promise<T>): Promise<T> => {
    const next = (queues.get(room) ?? Promise.resolve()).catch(() => {}).then(task);
    queues.set(room, next);
    void next.catch(() => {}).then(() => {
      if (queues.get(room) === next) queues.delete(room);
    });
    return next;
  };

  const inRoom = (room: string) => [...connections].filter(([, c]) => c.room === room);
  const peers = (room: string) => inRoom(room).flatMap(([, c]) => (c.peer ? [c.peer] : []));
  const broadcast = (room: string, payload: unknown, except?: CollabSocket) => {
    const frame = JSON.stringify(payload);
    for (const [socket, conn] of inRoom(room)) {
      if (socket === except || !conn.ready) continue;
      try {
        socket.send(frame);
      } catch {
        // socket closed mid-broadcast
      }
    }
  };

  return {
    /**
     * Registers a socket for the room in the upgrade URL's `?path=`. Returns false
     * for an invalid path; close the socket then. Set `verified` only for users your
     * own session has checked: it shows the brand badge next to their comments.
     */
    async open(socket: CollabSocket, url: string | URL, identity: { verified?: boolean } = {}): Promise<boolean> {
      const room = validPath(new URL(url, "http://localhost").searchParams.get("path"));
      if (!room) return false;
      const conn: Connection = { room, verified: Boolean(identity.verified), peer: null, ready: false };
      connections.set(socket, conn);
      await inOrder(room, async () => {
        const comments = await store.list(room);
        if (connections.get(socket) !== conn) return; // closed while loading
        socket.send(JSON.stringify({ type: "init", comments, peers: peers(room) }));
        conn.ready = true;
      });
      return true;
    },

    async message(socket: CollabSocket, raw: string): Promise<void> {
      const conn = connections.get(socket);
      if (!conn || typeof raw !== "string" || raw.length > 8192) return;
      let msg: Record<string, unknown>;
      try {
        msg = JSON.parse(raw) as Record<string, unknown>;
      } catch {
        return;
      }
      const { room } = conn;

      if (msg.type === "join" && msg.peer && typeof msg.peer === "object") {
        const p = msg.peer as Record<string, unknown>;
        conn.peer = {
          id: str(p.id, 32) || crypto.randomUUID().slice(0, 8),
          name: str(p.name, 80) || "Visitor",
          avatar: safeAvatar(p.avatar),
          color: safeColor(p.color),
          isVerified: conn.verified,
        };
        broadcast(room, { type: "peers", peers: peers(room) });
      } else if (msg.type === "cursor" && conn.peer) {
        if (typeof msg.x !== "number" || !Number.isFinite(msg.x)) return;
        if (typeof msg.y !== "number" || !Number.isFinite(msg.y)) return;
        const { id, ...peer } = conn.peer;
        broadcast(
          room,
          {
            type: "cursor",
            peerId: id,
            ...peer,
            x: Math.min(1, Math.max(0, msg.x)),
            y: Math.min(100000, Math.max(0, msg.y)),
            mode: msg.mode === "comment" ? "comment" : "select",
            hoveredAnchor: str(msg.hoveredAnchor, 120) || null,
          },
          socket,
        );
      } else if (msg.type === "typing" && conn.peer) {
        const anchorId = str(msg.anchorId, 120);
        if (!anchorId) return;
        const { id, name, color } = conn.peer;
        broadcast(room, { type: "typing", peerId: id, name, color, anchorId, typing: Boolean(msg.typing) }, socket);
      } else if (typeof msg.type === "string" && msg.type.startsWith("comment:")) {
        const peer = conn.peer; // the author as of this message, not a later join
        await inOrder(room, () => applyComment(socket, conn, peer, msg));
      }
    },

    close(socket: CollabSocket): void {
      const conn = connections.get(socket);
      if (!conn) return;
      connections.delete(socket);
      broadcast(conn.room, { type: "peers", peers: peers(conn.room) });
    },
  };

  async function applyComment(
    socket: CollabSocket,
    conn: Connection,
    peer: Peer | null,
    msg: Record<string, unknown>,
  ): Promise<void> {
    const { room } = conn;
    if (msg.type === "comment:created" && msg.comment && typeof msg.comment === "object") {
      const c = msg.comment as Record<string, unknown>;
      const anchorId = str(c.anchor_id, 120);
      const body = typeof c.body === "string" ? c.body.trim() : "";
      if (!anchorId || !body || body.length > 2000) return;
      // keep the author's own id so their tabs drop the echo as a duplicate.
      const clientId = typeof c.id === "string" && UUID.test(c.id) ? c.id.toLowerCase() : "";
      const comment: CollabComment = {
        id: clientId || crypto.randomUUID(),
        page_path: room,
        page_url: safePageUrl(c.page_url),
        anchor_id: anchorId,
        excerpt: str(c.excerpt, 140),
        author_id: peer?.id ?? "",
        author_name: peer?.name ?? (str(c.author_name, 80) || "Visitor"),
        author_avatar: peer?.avatar ?? null,
        author_color: peer?.color ?? safeColor(c.author_color),
        is_verified: conn.verified,
        resolved: false,
        body,
        created_at: new Date().toISOString(),
      };
      if (!(await store.insert(comment, str(msg.editToken, 64)))) return;
      broadcast(room, { type: "comment:created", comment });
      if (options.onComment) {
        Promise.resolve()
          .then(() => options.onComment?.(comment))
          .catch(() => {});
      }
    } else if (msg.type === "comment:updated") {
      const id = str(msg.id, 64);
      const body = typeof msg.body === "string" ? msg.body.trim() : "";
      const editToken = str(msg.editToken, 64);
      if (!id || !body || body.length > 2000 || !editToken) return;
      if (await store.update(room, id, body, editToken)) broadcast(room, { type: "comment:updated", id, body });
    } else if (msg.type === "comment:moved") {
      const anchorId = str(msg.anchorId, 120);
      const nextAnchorId = str(msg.nextAnchorId, 120);
      const excerpt = typeof msg.excerpt === "string" ? msg.excerpt.trim().slice(0, 140) : null;
      if (!anchorId || !nextAnchorId || anchorId === nextAnchorId) return;
      if (!/^xy:\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(nextAnchorId)) return;
      if (await store.move(room, anchorId, nextAnchorId, excerpt)) {
        broadcast(room, { type: "comment:moved", anchorId, nextAnchorId, ...(excerpt !== null ? { excerpt } : {}) });
      }
    } else if (msg.type === "comment:resolve") {
      const rawAnchorId = typeof msg.anchorId === "string" ? msg.anchorId.trim() : "";
      const requestId = str(msg.requestId, 64);
      const resolved = Boolean(msg.resolved);
      if (!rawAnchorId) return;
      if (rawAnchorId.length > 120) {
        try {
          socket.send(
            JSON.stringify({
              type: "comment:resolve:error",
              anchorId: rawAnchorId,
              resolved,
              reason: "invalid_anchor",
              ...(requestId ? { requestId } : {}),
            }),
          );
        } catch {
          // socket closed
        }
        return;
      }
      const anchorId = rawAnchorId;
      let matched = await store.resolve(room, anchorId, resolved);
      if (matched === undefined) {
        const comments = await store.list(room);
        const inSnapshot = comments.filter((c) => c.anchor_id === anchorId);
        // A capped list cannot distinguish a missing thread from one outside the window.
        if (inSnapshot.length > 0) {
          if (inSnapshot.every((c) => Boolean(c.resolved) === resolved)) matched = true;
        } else if (comments.length < LIST_LIMIT) {
          matched = false;
        }
      }
      if (!matched) {
        try {
          socket.send(
            JSON.stringify({
              type: "comment:resolve:error",
              anchorId,
              resolved,
              reason: matched === false ? "not_found" : "unconfirmed",
              ...(requestId ? { requestId } : {}),
            }),
          );
        } catch {
          // socket closed
        }
        return;
      }
      broadcast(room, { type: "comment:resolved", anchorId, resolved });
      if (requestId) {
        try {
          socket.send(JSON.stringify({ type: "comment:resolve:ok", anchorId, resolved, requestId }));
        } catch {
          // socket closed
        }
      }
    }
  }
}

export type CollabServer = ReturnType<typeof createCollabServer>;
