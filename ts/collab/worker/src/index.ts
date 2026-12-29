import { DurableObject } from "cloudflare:workers";

interface Env {
  COLLAB_ROOM: DurableObjectNamespace<CollabRoom>;
  /** Comma-separated allowed origins (e.g. "https://docs.icelab.sh,https://icelab.sh"). */
  ALLOWED_ORIGINS?: string;
  /** Optional webhook URL notified with POST JSON `{ event: "comment:created", comment }` on new comments. */
  COMMENT_WEBHOOK_URL?: string;
}

interface PeerAttachment {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  isVerified: boolean;
}

interface CommentRow {
  id: string;
  page_path: string;
  page_url: string;
  anchor_id: string;
  excerpt: string;
  author_id: string;
  author_name: string;
  author_avatar: string | null;
  author_color: string;
  is_verified: number;
  resolved: number;
  body: string;
  created_at: string;
}

const DEFAULT_ORIGINS = [
  "https://docs.icelab.sh",
  "https://console.icelab.sh",
  "https://icelab.sh",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
];

function validPath(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.length > 200 || /[\s<>"]/.test(trimmed)) {
    return null;
  }
  return trimmed.replace(/\/+$/, "") || "/";
}

function safeAvatar(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

/** An http(s) link of at most 500 characters without credentials, or "" when the client sent none or a bad one. */
function safePageUrl(raw: unknown): string {
  if (typeof raw !== "string") return "";
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 500 || /\s/.test(trimmed)) return "";
  try {
    const { protocol, username, password } = new URL(trimmed);
    return (protocol === "https:" || protocol === "http:") && !username && !password ? trimmed : "";
  } catch {
    return "";
  }
}

function safeWebhookUrl(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  try {
    const url = new URL(trimmed);
    return url.protocol === "https:" || url.protocol === "http:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function safeColor(raw: unknown): string {
  if (typeof raw === "string" && /^#[0-9a-fA-F]{6}$/.test(raw)) return raw;
  return "#0070f3";
}

function corsHeaders(origin: string | null, env: Env): Record<string, string> {
  const configured = env.ALLOWED_ORIGINS
    ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()).filter(Boolean)
    : DEFAULT_ORIGINS;
  const allowed =
    origin &&
    (configured.includes(origin) || /^http:\/\/127\.\d+\.\d+\.\d+(:\d+)?$/.test(origin))
      ? origin
      : configured[0] ?? "https://docs.icelab.sh";
  return {
    "Access-Control-Allow-Origin": allowed,
    "Access-Control-Allow-Methods": "GET, POST, OPTIONS",
    "Access-Control-Allow-Headers": "Content-Type",
    Vary: "Origin",
  };
}

function invalidPathResponse(origin: string | null, env: Env): Response {
  return Response.json({ error: "invalid_path" }, { status: 400, headers: corsHeaders(origin, env) });
}

// One SQLite-backed Durable Object per room/page: hosts live multiplayer cursors,
// active presence, and persistent pinned comments over Hibernation WebSockets.
export class CollabRoom extends DurableObject<Env> {
  private room?: string;

  constructor(ctx: DurableObjectState, env: Env) {
    super(ctx, env);
    this.ctx.blockConcurrencyWhile(async () => {
      this.ctx.storage.sql.exec(`
        CREATE TABLE IF NOT EXISTS collab_comments (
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
        );
        CREATE INDEX IF NOT EXISTS idx_collab_comments_created ON collab_comments (created_at ASC);
      `);
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE collab_comments ADD COLUMN author_id TEXT NOT NULL DEFAULT ''`);
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE collab_comments ADD COLUMN edit_token TEXT NOT NULL DEFAULT ''`);
      } catch {
        // column already exists
      }
      try {
        this.ctx.storage.sql.exec(`ALTER TABLE collab_comments ADD COLUMN page_url TEXT NOT NULL DEFAULT ''`);
      } catch {
        // column already exists
      }
      this.room = await this.ctx.storage.get<string>("room");
    });
  }

  private listComments() {
    const rows = this.ctx.storage.sql
      .exec<CommentRow>(
        // the newest 250, oldest first, so a busy page still shows new threads.
        `SELECT * FROM (
           SELECT id, page_path, page_url, anchor_id, excerpt, author_id, author_name, author_avatar, author_color, is_verified, resolved, body, created_at
           FROM collab_comments
           ORDER BY created_at DESC
           LIMIT 250
         ) ORDER BY created_at ASC`,
      )
      .toArray();
    return rows.map((row) => ({
      ...row,
      is_verified: Boolean(row.is_verified),
      resolved: Boolean(row.resolved),
    }));
  }

  private listPeers(): PeerAttachment[] {
    const peers: PeerAttachment[] = [];
    for (const sock of this.ctx.getWebSockets()) {
      const meta = sock.deserializeAttachment() as PeerAttachment | null;
      if (meta?.id) peers.push(meta);
    }
    return peers;
  }

  private broadcast(payload: unknown, exclude?: WebSocket) {
    const encoded = JSON.stringify(payload);
    for (const sock of this.ctx.getWebSockets()) {
      if (sock === exclude) continue;
      try {
        sock.send(encoded);
      } catch {
        // socket closed mid-broadcast
      }
    }
  }

  async fetch(request: Request): Promise<Response> {
    const url = new URL(request.url);
    const origin = request.headers.get("Origin");
    const room = validPath(url.searchParams.get("path"));
    const knownRoom = this.room ?? this.ctx.id.name;
    if (!room || (knownRoom !== undefined && room !== knownRoom)) {
      return invalidPathResponse(origin, this.env);
    }

    if (request.method === "OPTIONS") {
      return new Response(null, { status: 204, headers: corsHeaders(origin, this.env) });
    }

    // one room per object, shared by all sockets across hibernation and peer updates.
    if (this.room === undefined) {
      await this.ctx.storage.put("room", room);
      this.room = room;
    }

    if (url.pathname === "/ws" && request.headers.get("Upgrade") === "websocket") {
      const pair = new WebSocketPair();
      const [client, server] = Object.values(pair);
      this.ctx.acceptWebSocket(server);
      server.send(
        JSON.stringify({
          type: "init",
          comments: this.listComments(),
          peers: this.listPeers(),
        }),
      );
      return new Response(null, { status: 101, webSocket: client });
    }

    if (url.pathname === "/comments" && request.method === "GET") {
      return new Response(JSON.stringify({ comments: this.listComments() }), {
        headers: { "Content-Type": "application/json", ...corsHeaders(origin, this.env) },
      });
    }

    return new Response("Not found", { status: 404, headers: corsHeaders(origin, this.env) });
  }

  async webSocketMessage(ws: WebSocket, raw: string | ArrayBuffer) {
    if (typeof raw !== "string" || raw.length > 8192) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === "join" && msg.peer && typeof msg.peer === "object") {
      const rawPeer = msg.peer as Record<string, unknown>;
      const attachment: PeerAttachment = {
        id: String(rawPeer.id || crypto.randomUUID().slice(0, 8)).slice(0, 32),
        name: String(rawPeer.name || "Visitor").trim().slice(0, 80) || "Visitor",
        avatar: safeAvatar(rawPeer.avatar),
        color: safeColor(rawPeer.color),
        isVerified: Boolean(rawPeer.isVerified),
      };
      ws.serializeAttachment(attachment);
      this.broadcast({ type: "peers", peers: this.listPeers() });
      return;
    }

    if (msg.type === "cursor") {
      const meta = ws.deserializeAttachment() as PeerAttachment | null;
      const x =
        typeof msg.x === "number" && Number.isFinite(msg.x) ? Math.min(1, Math.max(0, msg.x)) : null;
      const y =
        typeof msg.y === "number" && Number.isFinite(msg.y)
          ? Math.min(100000, Math.max(0, msg.y))
          : null;
      if (x === null || y === null) return;
      this.broadcast(
        {
          type: "cursor",
          peerId: meta?.id || String(msg.peerId || "").slice(0, 32),
          name: meta?.name || String(msg.name || "Visitor").slice(0, 80),
          avatar: meta?.avatar ?? null,
          color: meta?.color || safeColor(msg.color),
          isVerified: Boolean(meta?.isVerified),
          x,
          y,
          mode: msg.mode === "comment" ? "comment" : "select",
          hoveredAnchor:
            typeof msg.hoveredAnchor === "string" ? msg.hoveredAnchor.slice(0, 120) : null,
        },
        ws,
      );
      return;
    }

    if (msg.type === "typing" && typeof msg.anchorId === "string") {
      const anchorId = msg.anchorId.trim().slice(0, 120);
      if (!anchorId) return;
      const meta = ws.deserializeAttachment() as PeerAttachment | null;
      this.broadcast(
        {
          type: "typing",
          peerId: meta?.id || String(msg.peerId || "").slice(0, 32),
          name: meta?.name || String(msg.name || "Visitor").trim().slice(0, 80) || "Visitor",
          color: meta?.color || safeColor(msg.color),
          anchorId,
          typing: Boolean(msg.typing),
        },
        ws,
      );
      return;
    }

    if (msg.type === "comment:created" && msg.comment && typeof msg.comment === "object") {
      const rawComment = msg.comment as Record<string, unknown>;
      const anchorId =
        typeof rawComment.anchor_id === "string" ? rawComment.anchor_id.trim().slice(0, 120) : "";
      const body = typeof rawComment.body === "string" ? rawComment.body.trim() : "";
      if (!anchorId || !body || body.length > 2000) return;

      // sockets accepted before the room was persisted can recover it from the object name.
      const room = this.room ?? validPath(this.ctx.id.name ?? null);
      if (!room) {
        ws.close(1012, "Reconnect to restore the room");
        return;
      }

      const meta = ws.deserializeAttachment() as PeerAttachment | null;
      // keep the author's own id so their tabs drop the echo as a duplicate.
      const clientId = typeof rawComment.id === "string" ? rawComment.id : "";
      const comment = {
        id: /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(clientId)
          ? clientId.toLowerCase()
          : crypto.randomUUID(),
        page_path: room,
        page_url: safePageUrl(rawComment.page_url),
        anchor_id: anchorId,
        excerpt:
          typeof rawComment.excerpt === "string" ? rawComment.excerpt.trim().slice(0, 140) : "",
        author_id: meta?.id || "",
        author_name:
          meta?.name ||
          (typeof rawComment.author_name === "string"
            ? rawComment.author_name.trim().slice(0, 80)
            : "") ||
          "Visitor",
        author_avatar: meta?.avatar ?? safeAvatar(rawComment.author_avatar),
        author_color: meta?.color || safeColor(rawComment.author_color),
        is_verified: Boolean(meta?.isVerified || rawComment.is_verified),
        resolved: false,
        body,
        created_at: new Date().toISOString(),
      };

      const editToken =
        typeof msg.editToken === "string" ? msg.editToken.trim().slice(0, 64) : "";
      const insert = this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO collab_comments (id, page_path, page_url, anchor_id, excerpt, author_id, edit_token, author_name, author_avatar, author_color, is_verified, resolved, body, created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`,
        comment.id,
        comment.page_path,
        comment.page_url,
        comment.anchor_id,
        comment.excerpt,
        comment.author_id,
        editToken,
        comment.author_name,
        comment.author_avatar,
        comment.author_color,
        comment.is_verified ? 1 : 0,
        comment.body,
        comment.created_at,
      );
      // an id already taken is a replay, not a new comment.
      if (insert.rowsWritten === 0) return;

      this.broadcast({ type: "comment:created", comment });
      const webhookUrl = safeWebhookUrl(this.env.COMMENT_WEBHOOK_URL);
      if (webhookUrl) {
        this.ctx.waitUntil(
          fetch(webhookUrl, {
            method: "POST",
            headers: { "Content-Type": "application/json" },
            body: JSON.stringify({ event: "comment:created", comment }),
          }).catch(() => {}),
        );
      }
      return;
    }

    if (msg.type === "comment:updated" && typeof msg.id === "string" && typeof msg.body === "string") {
      const id = msg.id.trim().slice(0, 64);
      const body = msg.body.trim();
      const editToken = typeof msg.editToken === "string" ? msg.editToken.trim().slice(0, 64) : "";
      if (!id || !body || body.length > 2000 || !editToken) return;
      const updated = this.ctx.storage.sql.exec(
        `UPDATE collab_comments SET body = ? WHERE id = ? AND edit_token != '' AND edit_token = ?`,
        body,
        id,
        editToken,
      );
      if (updated.rowsWritten === 0) return;
      this.broadcast({ type: "comment:updated", id, body });
      return;
    }

    if (
      msg.type === "comment:moved" &&
      typeof msg.anchorId === "string" &&
      typeof msg.nextAnchorId === "string"
    ) {
      const anchorId = msg.anchorId.trim().slice(0, 120);
      const nextAnchorId = msg.nextAnchorId.trim().slice(0, 120);
      const excerpt =
        typeof msg.excerpt === "string" ? msg.excerpt.trim().slice(0, 140) : null;
      if (!anchorId || !nextAnchorId || anchorId === nextAnchorId) return;
      if (!/^xy:\d+(?:\.\d+)?:\d+(?:\.\d+)?$/.test(nextAnchorId)) return;
      const updated =
        excerpt !== null
          ? this.ctx.storage.sql.exec(
              `UPDATE collab_comments SET anchor_id = ?, excerpt = ? WHERE anchor_id = ?`,
              nextAnchorId,
              excerpt,
              anchorId,
            )
          : this.ctx.storage.sql.exec(
              `UPDATE collab_comments SET anchor_id = ? WHERE anchor_id = ?`,
              nextAnchorId,
              anchorId,
            );
      if (updated.rowsWritten === 0) return;
      this.broadcast({
        type: "comment:moved",
        anchorId,
        nextAnchorId,
        ...(excerpt !== null ? { excerpt } : {}),
      });
      return;
    }

    if (msg.type === "comment:resolve" && typeof msg.anchorId === "string") {
      const rawAnchorId = msg.anchorId.trim();
      const resolved = Boolean(msg.resolved);
      const requestId = typeof msg.requestId === "string" ? msg.requestId.trim().slice(0, 64) : "";
      if (!rawAnchorId) return;
      if (rawAnchorId.length > 120) {
        try {
          ws.send(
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
      const updated = this.ctx.storage.sql.exec(
        `UPDATE collab_comments SET resolved = ? WHERE anchor_id = ?`,
        resolved ? 1 : 0,
        anchorId,
      );
      if (updated.rowsWritten === 0) {
        try {
          ws.send(
            JSON.stringify({
              type: "comment:resolve:error",
              anchorId,
              resolved,
              reason: "not_found",
              ...(requestId ? { requestId } : {}),
            }),
          );
        } catch {
          // socket closed
        }
        return;
      }
      this.broadcast({ type: "comment:resolved", anchorId, resolved });
      if (requestId) {
        try {
          ws.send(JSON.stringify({ type: "comment:resolve:ok", anchorId, resolved, requestId }));
        } catch {
          // socket closed
        }
      }
    }
  }

  async webSocketClose(ws: WebSocket, code: number, reason: string) {
    ws.close(code, reason);
    this.broadcast({ type: "peers", peers: this.listPeers() }, ws);
  }

  async webSocketError(ws: WebSocket) {
    try {
      ws.close(1011, "WebSocket error");
    } catch {
      // already closed
    }
    this.broadcast({ type: "peers", peers: this.listPeers() }, ws);
  }
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pagePath = validPath(url.searchParams.get("path"));
    if (!pagePath) {
      return invalidPathResponse(request.headers.get("Origin"), env);
    }
    const stub = env.COLLAB_ROOM.get(env.COLLAB_ROOM.idFromName(pagePath));
    return stub.fetch(request);
  },
};
