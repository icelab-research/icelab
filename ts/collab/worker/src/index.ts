import { DurableObject } from "cloudflare:workers";
import {
  addCollabColumnSql,
  COLLAB_COMMENTS_COLUMNS,
  COLLAB_COMMENTS_TABLE,
  createCollabCommentsTableSql,
  DEFAULT_NAME,
  LEGACY_SQLITE_COLUMNS,
  LIST_LIMIT,
  MAX_ANCHOR_LENGTH,
  MAX_BODY_LENGTH,
  MAX_COMMENT_ID_LENGTH,
  MAX_CURSOR_Y,
  MAX_EDIT_TOKEN_LENGTH,
  MAX_EXCERPT_LENGTH,
  MAX_FRAME_BYTES,
  MAX_NAME_LENGTH,
  MAX_PEER_ID_LENGTH,
  safeAvatar,
  safeColor,
  safePageUrl,
  safeWebhookUrl,
  sendResolveReply,
  str,
  UUID_RE,
  validPath,
  XY_ANCHOR_RE,
} from "../../src/protocol";
import type { CollabComment, PeerIdentity, ServerMessage } from "../../src/protocol";

interface Env {
  COLLAB_ROOM: DurableObjectNamespace<CollabRoom>;
  /** Comma-separated allowed origins (e.g. "https://docs.icelab.sh,https://icelab.sh"). */
  ALLOWED_ORIGINS?: string;
  /** Optional webhook URL notified with POST JSON `{ event: "comment:created", comment }` on new comments. */
  COMMENT_WEBHOOK_URL?: string;
}

/** A stored comment: sqlite keeps the flags as 0 or 1. */
type CommentRow = Omit<CollabComment, "is_verified" | "resolved"> & { is_verified: number; resolved: number };

const DEFAULT_ORIGINS = [
  "https://docs.icelab.sh",
  "https://console.icelab.sh",
  "https://icelab.sh",
  "http://localhost:3000",
  "http://localhost:3001",
  "http://localhost:3002",
];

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
        ${createCollabCommentsTableSql()};
        CREATE INDEX IF NOT EXISTS idx_collab_comments_created ON ${COLLAB_COMMENTS_TABLE} (created_at ASC);
      `);
      for (const column of LEGACY_SQLITE_COLUMNS) {
        try {
          this.ctx.storage.sql.exec(addCollabColumnSql(COLLAB_COMMENTS_TABLE, column));
        } catch {
          // column already exists
        }
      }
      this.room = await this.ctx.storage.get<string>("room");
    });
  }

  private listComments() {
    const rows = this.ctx.storage.sql
      .exec<CommentRow>(
        // the newest 250, oldest first, so a busy page still shows new threads.
        `SELECT * FROM (
           SELECT ${COLLAB_COMMENTS_COLUMNS}
           FROM ${COLLAB_COMMENTS_TABLE}
           ORDER BY created_at DESC
           LIMIT ${LIST_LIMIT}
         ) ORDER BY created_at ASC`,
      )
      .toArray();
    return rows.map((row) => ({
      ...row,
      is_verified: Boolean(row.is_verified),
      resolved: Boolean(row.resolved),
    }));
  }

  private listPeers(): PeerIdentity[] {
    const peers: PeerIdentity[] = [];
    for (const sock of this.ctx.getWebSockets()) {
      const meta = sock.deserializeAttachment() as PeerIdentity | null;
      if (meta?.id) peers.push(meta);
    }
    return peers;
  }

  private broadcast(payload: ServerMessage, exclude?: WebSocket) {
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
    if (typeof raw !== "string" || raw.length > MAX_FRAME_BYTES) return;
    let msg: Record<string, unknown>;
    try {
      msg = JSON.parse(raw) as Record<string, unknown>;
    } catch {
      return;
    }

    if (msg.type === "join" && msg.peer && typeof msg.peer === "object") {
      const rawPeer = msg.peer as Record<string, unknown>;
      const attachment: PeerIdentity = {
        id: String(rawPeer.id || crypto.randomUUID().slice(0, 8)).slice(0, MAX_PEER_ID_LENGTH),
        name: String(rawPeer.name || DEFAULT_NAME).trim().slice(0, MAX_NAME_LENGTH) || DEFAULT_NAME,
        avatar: safeAvatar(rawPeer.avatar, { normalize: true }),
        color: safeColor(rawPeer.color),
        isVerified: Boolean(rawPeer.isVerified),
      };
      ws.serializeAttachment(attachment);
      this.broadcast({ type: "peers", peers: this.listPeers() });
      return;
    }

    if (msg.type === "cursor") {
      const meta = ws.deserializeAttachment() as PeerIdentity | null;
      const x =
        typeof msg.x === "number" && Number.isFinite(msg.x) ? Math.min(1, Math.max(0, msg.x)) : null;
      const y =
        typeof msg.y === "number" && Number.isFinite(msg.y)
          ? Math.min(MAX_CURSOR_Y, Math.max(0, msg.y))
          : null;
      if (x === null || y === null) return;
      this.broadcast(
        {
          type: "cursor",
          peerId: meta?.id || String(msg.peerId || "").slice(0, MAX_PEER_ID_LENGTH),
          name: meta?.name || String(msg.name || DEFAULT_NAME).slice(0, MAX_NAME_LENGTH),
          avatar: meta?.avatar ?? null,
          color: meta?.color || safeColor(msg.color),
          isVerified: Boolean(meta?.isVerified),
          x,
          y,
          mode: msg.mode === "comment" ? "comment" : "select",
          hoveredAnchor:
            typeof msg.hoveredAnchor === "string" ? msg.hoveredAnchor.slice(0, MAX_ANCHOR_LENGTH) : null,
        },
        ws,
      );
      return;
    }

    if (msg.type === "typing" && typeof msg.anchorId === "string") {
      const anchorId = str(msg.anchorId, MAX_ANCHOR_LENGTH);
      if (!anchorId) return;
      const meta = ws.deserializeAttachment() as PeerIdentity | null;
      this.broadcast(
        {
          type: "typing",
          peerId: meta?.id || String(msg.peerId || "").slice(0, MAX_PEER_ID_LENGTH),
          name: meta?.name || String(msg.name || DEFAULT_NAME).trim().slice(0, MAX_NAME_LENGTH) || DEFAULT_NAME,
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
      const anchorId = str(rawComment.anchor_id, MAX_ANCHOR_LENGTH);
      const body = typeof rawComment.body === "string" ? rawComment.body.trim() : "";
      if (!anchorId || !body || body.length > MAX_BODY_LENGTH) return;

      // sockets accepted before the room was persisted can recover it from the object name.
      const room = this.room ?? validPath(this.ctx.id.name ?? null);
      if (!room) {
        ws.close(1012, "Reconnect to restore the room");
        return;
      }

      const meta = ws.deserializeAttachment() as PeerIdentity | null;
      // keep the author's own id so their tabs drop the echo as a duplicate.
      const clientId = typeof rawComment.id === "string" ? rawComment.id : "";
      const comment: CollabComment & { page_url: string; author_id: string } = {
        id: UUID_RE.test(clientId) ? clientId.toLowerCase() : crypto.randomUUID(),
        page_path: room,
        page_url: safePageUrl(rawComment.page_url),
        anchor_id: anchorId,
        excerpt: str(rawComment.excerpt, MAX_EXCERPT_LENGTH),
        author_id: meta?.id || "",
        author_name: meta?.name || str(rawComment.author_name, MAX_NAME_LENGTH) || DEFAULT_NAME,
        author_avatar: meta?.avatar ?? safeAvatar(rawComment.author_avatar, { normalize: true }),
        author_color: meta?.color || safeColor(rawComment.author_color),
        is_verified: Boolean(meta?.isVerified || rawComment.is_verified),
        resolved: false,
        body,
        created_at: new Date().toISOString(),
      };

      const editToken = str(msg.editToken, MAX_EDIT_TOKEN_LENGTH);
      const insert = this.ctx.storage.sql.exec(
        `INSERT OR IGNORE INTO ${COLLAB_COMMENTS_TABLE} (id, page_path, page_url, anchor_id, excerpt, author_id, edit_token, author_name, author_avatar, author_color, is_verified, resolved, body, created_at)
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
      const id = str(msg.id, MAX_COMMENT_ID_LENGTH);
      const body = msg.body.trim();
      const editToken = str(msg.editToken, MAX_EDIT_TOKEN_LENGTH);
      if (!id || !body || body.length > MAX_BODY_LENGTH || !editToken) return;
      const updated = this.ctx.storage.sql.exec(
        `UPDATE ${COLLAB_COMMENTS_TABLE} SET body = ? WHERE id = ? AND edit_token != '' AND edit_token = ?`,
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
      const anchorId = str(msg.anchorId, MAX_ANCHOR_LENGTH);
      const nextAnchorId = str(msg.nextAnchorId, MAX_ANCHOR_LENGTH);
      const excerpt =
        typeof msg.excerpt === "string" ? str(msg.excerpt, MAX_EXCERPT_LENGTH) : null;
      if (!anchorId || !nextAnchorId || anchorId === nextAnchorId) return;
      if (!XY_ANCHOR_RE.test(nextAnchorId)) return;
      const updated =
        excerpt !== null
          ? this.ctx.storage.sql.exec(
              `UPDATE ${COLLAB_COMMENTS_TABLE} SET anchor_id = ?, excerpt = ? WHERE anchor_id = ?`,
              nextAnchorId,
              excerpt,
              anchorId,
            )
          : this.ctx.storage.sql.exec(
              `UPDATE ${COLLAB_COMMENTS_TABLE} SET anchor_id = ? WHERE anchor_id = ?`,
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
      if (!rawAnchorId) return;
      if (rawAnchorId.length > MAX_ANCHOR_LENGTH) {
        sendResolveReply(ws, rawAnchorId, resolved, msg.requestId, "invalid_anchor");
        return;
      }
      const anchorId = rawAnchorId;
      const updated = this.ctx.storage.sql.exec(
        `UPDATE ${COLLAB_COMMENTS_TABLE} SET resolved = ? WHERE anchor_id = ?`,
        resolved ? 1 : 0,
        anchorId,
      );
      if (updated.rowsWritten === 0) {
        sendResolveReply(ws, anchorId, resolved, msg.requestId, "not_found");
        return;
      }
      this.broadcast({ type: "comment:resolved", anchorId, resolved });
      sendResolveReply(ws, anchorId, resolved, msg.requestId);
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
