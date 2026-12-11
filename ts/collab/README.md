<div align="center">

# `@ice-lab/collab`

[![npm version](https://img.shields.io/npm/v/@ice-lab/collab?color=0070f3&label=npm)](https://www.npmjs.com/package/@ice-lab/collab)
[![License: MIT](https://img.shields.io/badge/license-MIT-10b981)](https://github.com/icelab-research/icelab/blob/main/ts/collab/package.json)
[![Zero runtime dependencies](https://img.shields.io/badge/dependencies-0-8b5cf6)](#install--quick-start)

Drop-in multiplayer cursors, live presence, and click-anywhere pinned comments for React applications, backed by Cloudflare Durable Objects.

<p align="center">
  <img src="https://raw.githubusercontent.com/icelab-research/icelab/main/ts/collab/assets/demo.gif" alt="@ice-lab/collab live multiplayer cursors and pinned comment threads" width="100%" />
</p>

</div>

---

## Highlights

- **Zero runtime dependencies** — peer-depends only on `react` and `react-dom` (`>=18.0.0`).
- **Self-contained stylesheet** — import `@ice-lab/collab/styles.css` once; no Tailwind or CSS-in-JS runtime required.
- **Click-anywhere spatial pinning** — anchor comment threads to any heading, paragraph, code block, figure, table, or arbitrary viewport coordinate.
- **Hibernation WebSockets + SQLite Durable Objects** — one `CollabRoom` Durable Object per page path handles live 30 fps cursor streaming, presence avatars, and persistent SQLite comment storage.
- **Zero-backend local & offline mode** — omit `wsUrl` to sync cursors, presence, and comments across browser tabs via `BroadcastChannel` and `localStorage`.

## Visual Overview

<table>
  <thead>
    <tr>
      <th width="50%">Multiplayer Cursors, Presence & Toolbar</th>
      <th width="50%">Comment Composer & Inline Formatting</th>
    </tr>
  </thead>
  <tbody>
    <tr>
      <td>
        <img src="https://raw.githubusercontent.com/icelab-research/icelab/main/ts/collab/assets/multiplayer.png" alt="Live multiplayer cursors, presence avatars, pinned comment badge, and obsidian toolbar" width="100%" />
        <br />
        <sub>Live peer cursors, presence avatars, pinned comment badge, and the floating obsidian toolbar.</sub>
      </td>
      <td>
        <img src="https://raw.githubusercontent.com/icelab-research/icelab/main/ts/collab/assets/composer.png" alt="Obsidian comment composer, teardrop pin, and inline Markdown formatting popover" width="100%" />
        <br />
        <sub>Anchored teardrop pin, obsidian comment composer, and inline Markdown formatting popover (bold, italic, strikethrough, inline code).</sub>
      </td>
    </tr>
  </tbody>
</table>

## Install & Quick Start

```bash
npm install @ice-lab/collab
# or
pnpm add @ice-lab/collab
```

Mount `<CollabToolbar />` once inside your root layout and import `@ice-lab/collab/styles.css`:

```tsx
import { CollabToolbar } from "@ice-lab/collab";
import "@ice-lab/collab/styles.css";

export function RootLayout({
  pathname,
  children,
}: {
  pathname: string;
  children: React.ReactNode;
}) {
  return (
    <>
      {children}
      <CollabToolbar
        room={pathname}
        wsUrl={process.env.NEXT_PUBLIC_COLLAB_WS_URL}
        brandBadge="ICE LAB"
        user={async () => {
          const res = await fetch("/api/me", { credentials: "include" });
          if (!res.ok) return null; // falls back to guest mode
          const data = await res.json();
          return {
            id: data.id,
            name: data.name,
            avatar: data.avatarUrl,
            verified: true,
          };
        }}
      />
    </>
  );
}
```

> **Local / offline mode:** Omit `wsUrl` during local development or static previews to run completely serverless with instant multi-tab `BroadcastChannel` + `localStorage` synchronization.

## Props (`CollabToolbarProps`)

| Prop | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `room` | `string` | `window.location.pathname` | Room or page identifier used to scope cursors, presence, and comments. |
| `wsUrl` | `string` | `undefined` | Cloudflare Durable Object Worker or [self-hosted WebSocket server](#self-hosted-websocket-server) base URL (e.g. `wss://collab.example.com`). Connects to `${wsUrl}/ws?path=${encodeURIComponent(room)}`. Falls back to multi-tab `BroadcastChannel` + `localStorage` when omitted. |
| `user` | `CollabUser \| (() => Promise<CollabUser \| null>)` | `undefined` | Signed-in user identity (`{ id?, name, avatar?, verified? }`) or async resolver. Guests can always comment when omitted or `null`. |
| `brandBadge` | `string` | `"ICE LAB"` | Short badge rendered next to verified signed-in authors (`is_verified: true`). |
| `highlightSelector` | `string` | `'figure, pre, [role="tabpanel"], [role="tablist"], table, blockquote, h1, h2, h3, p, li, .not-prose > div, nav a'` | CSS selector for block elements softly highlighted on hover in Comment mode. Clicking outside matched elements still pins at the exact cursor coordinate. |
| `colors` | `string[]` | `["#0070f3", "#e11d48", "#8b5cf6", "#10b981", "#f59e0b", "#06b6d4", "#ec4899", "#6366f1"]` | Hex color palette deterministically assigned to multiplayer cursors, avatar rings, and pins. |
| `storagePrefix` | `string` | `"icelab-collab"` | Key prefix for `localStorage` comment cache, visibility preferences, and `BroadcastChannel` room names. |

### Exported TypeScript Types

```ts
import type {
  CollabToolbarProps,
  CollabUser,
  CollabComment,
  CollabPeer,
} from "@ice-lab/collab";
```

## Keyboard Shortcuts

Single-key shortcuts (`V`, `C`, `H`) are automatically ignored while typing inside `<input>`, `<textarea>`, or `contentEditable` elements.

| Shortcut | Action |
| :--- | :--- |
| `V` | Switch to **Select** mode |
| `C` | Toggle **Comment** mode |
| `H` | Toggle visibility of all pinned comments and live cursors |
| `Enter` | Post comment or reply |
| `Shift + Enter` | Insert newline in comment composer |
| `Esc` | Close active thread, drawer, or popover and return to **Select** mode |
| `⌘/Ctrl + B` | Wrap selection in `**bold**` |
| `⌘/Ctrl + I` | Wrap selection in `*italic*` |
| `⌘/Ctrl + E` | Wrap selection in `` `inline code` `` |

## Cloudflare Durable Object Worker

`@ice-lab/collab` ships with a ready-to-deploy Cloudflare Worker using SQLite-backed Durable Objects and the WebSocket Hibernation API in `worker/`.

### Option A: Deploy the bundled Worker directly

```bash
cd node_modules/@ice-lab/collab/worker
npx wrangler deploy
```

Then pass the deployed Worker URL (`wss://<worker-name>.<subdomain>.workers.dev`) to `<CollabToolbar wsUrl="..." />`.

### Option B: Copy into your own Cloudflare Worker project

1. Copy the bundled Worker source from `@ice-lab/collab`:

```bash
mkdir -p src
cp node_modules/@ice-lab/collab/worker/src/index.ts src/index.ts
```

2. Create `wrangler.jsonc` with the `COLLAB_ROOM` SQLite Durable Object binding, migration, and optional comma-separated `ALLOWED_ORIGINS`:

```jsonc
{
  "name": "icelab-collab",
  "main": "src/index.ts",
  "compatibility_date": "2026-12-03",
  "durable_objects": {
    "bindings": [
      {
        "name": "COLLAB_ROOM",
        "class_name": "CollabRoom"
      }
    ]
  },
  "migrations": [
    {
      "tag": "v1",
      "new_sqlite_classes": ["CollabRoom"]
    }
  ],
  "vars": {
    "ALLOWED_ORIGINS": "https://docs.example.com,https://app.example.com,http://localhost:3000"
  }
}
```

3. The Worker entry point (`src/index.ts`) routes each normalized page path (`?path=/...`) to a dedicated SQLite-backed `CollabRoom` Durable Object:

```ts
// src/index.ts (entry point excerpt from worker/src/index.ts)
import { DurableObject } from "cloudflare:workers";

export interface Env {
  COLLAB_ROOM: DurableObjectNamespace<CollabRoom>;
  /** Comma-separated allowed origins (e.g. "https://docs.icelab.sh,https://icelab.sh"). */
  ALLOWED_ORIGINS?: string;
}

function validPath(raw: string | null): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  if (!trimmed.startsWith("/") || trimmed.length > 200 || /[\s<>"]/.test(trimmed)) {
    return null;
  }
  return trimmed.replace(/\/+$/, "") || "/";
}

export class CollabRoom extends DurableObject<Env> {
  // Initializes the `collab_comments` SQLite table in constructor, then handles:
  // - GET     /ws?path=<room>       (Upgrade: websocket — Hibernation WebSocket for live cursors, presence & comments)
  // - GET     /comments?path=<room> (Returns `{ comments }` snapshot from SQLite)
  // - OPTIONS *                     (204 CORS preflight checked against `ALLOWED_ORIGINS`)
  //
  // WebSocket JSON message types handled in `webSocketMessage`:
  // - `join`            -> attaches peer metadata & broadcasts `{ type: "peers", peers }`
  // - `cursor`          -> broadcasts `{ type: "cursor", ... }` to other peers in the room
  // - `comment:created` -> inserts into SQLite `collab_comments` & broadcasts `{ type: "comment:created", comment }`
  // - `comment:resolve` -> updates `resolved` in SQLite & broadcasts `{ type: "comment:resolved", anchorId, resolved }`
}

export default {
  async fetch(request: Request, env: Env): Promise<Response> {
    const url = new URL(request.url);
    const pagePath = validPath(url.searchParams.get("path"));
    if (!pagePath) {
      return new Response(JSON.stringify({ error: "invalid_path" }), {
        status: 400,
        headers: { "Content-Type": "application/json" },
      });
    }
    const stub = env.COLLAB_ROOM.get(env.COLLAB_ROOM.idFromName(pagePath));
    return stub.fetch(request);
  },
};
```

## Self-hosted WebSocket server

Not on Cloudflare? `wsUrl` accepts any WebSocket server that speaks the same small JSON protocol as `worker/`. The client opens `${wsUrl}/ws?path=<room>` and expects:

| Direction | Message |
| :--- | :--- |
| server → client (on connect) | `{ type: "init", comments, peers }` |
| client → server | `{ type: "join", peer }` → server broadcasts `{ type: "peers", peers }` to the room |
| client → server | `{ type: "cursor", x, y, mode, hoveredAnchor }` → server sends `{ type: "cursor", peerId, name, avatar, color, isVerified, x, y, mode, hoveredAnchor }` to everyone else |
| client → server | `{ type: "comment:created", comment }` → server stores it and broadcasts `{ type: "comment:created", comment }` |
| client → server | `{ type: "comment:updated", id, body }` → server updates SQLite and broadcasts `{ type: "comment:updated", id, body }` |
| client → server | `{ type: "comment:resolve", anchorId, resolved }` → server broadcasts `{ type: "comment:resolved", anchorId, resolved }` |
| client → server | `{ type: "typing", anchorId, typing }` → server broadcasts `{ type: "typing", peerId, name, color, anchorId, typing }` to everyone else |

On disconnect, broadcast `{ type: "peers", peers }` again. A complete single-file server for [Bun](https://bun.sh) with SQLite persistence and no dependencies:

```ts
// server.ts — self-hosted collab server (Bun + SQLite), same protocol as worker/
import { Database } from "bun:sqlite";
import type { ServerWebSocket } from "bun";

type Peer = { id: string; name: string; avatar: string | null; color: string; isVerified: boolean };
type Socket = ServerWebSocket<{ room: string; peer?: Peer }>;

const db = new Database(process.env.COLLAB_DB ?? "collab.sqlite");
db.run(`CREATE TABLE IF NOT EXISTS collab_comments (
  id TEXT PRIMARY KEY, page_path TEXT NOT NULL, anchor_id TEXT NOT NULL,
  excerpt TEXT NOT NULL DEFAULT '', author_name TEXT NOT NULL, author_avatar TEXT,
  author_color TEXT NOT NULL, is_verified INTEGER NOT NULL DEFAULT 0,
  resolved INTEGER NOT NULL DEFAULT 0, body TEXT NOT NULL, created_at TEXT NOT NULL)`);

const rooms = new Map<string, Set<Socket>>();
const str = (v: unknown, max: number) => (typeof v === "string" ? v.trim().slice(0, max) : "");
const color = (v: unknown) => (typeof v === "string" && /^#[0-9a-f]{6}$/i.test(v) ? v : "#0070f3");

function comments(room: string) {
  return db
    .query("SELECT * FROM collab_comments WHERE page_path = ? ORDER BY created_at LIMIT 250")
    .all(room)
    .map((row: any) => ({ ...row, is_verified: !!row.is_verified, resolved: !!row.resolved }));
}

function peers(room: string) {
  return [...(rooms.get(room) ?? [])].flatMap((ws) => (ws.data.peer ? [ws.data.peer] : []));
}

function broadcast(room: string, payload: unknown, except?: Socket) {
  const frame = JSON.stringify(payload);
  for (const ws of rooms.get(room) ?? []) if (ws !== except) ws.send(frame);
}

Bun.serve<{ room: string; peer?: Peer }, never>({
  port: Number(process.env.PORT ?? 8787),
  fetch(req, server) {
    const url = new URL(req.url);
    const room = url.searchParams.get("path")?.replace(/\/+$/, "") || "/";
    if (!room.startsWith("/") || room.length > 200) return new Response("invalid_path", { status: 400 });
    // add an Origin check / auth here before upgrading
    if (url.pathname === "/ws" && server.upgrade(req, { data: { room } })) return;
    return new Response("Not found", { status: 404 });
  },
  websocket: {
    open(ws) {
      if (!rooms.has(ws.data.room)) rooms.set(ws.data.room, new Set());
      rooms.get(ws.data.room)!.add(ws);
      ws.send(JSON.stringify({ type: "init", comments: comments(ws.data.room), peers: peers(ws.data.room) }));
    },
    message(ws, raw) {
      if (typeof raw !== "string" || raw.length > 8192) return;
      let msg: any;
      try { msg = JSON.parse(raw); } catch { return; }
      const { room } = ws.data;

      if (msg.type === "join" && msg.peer) {
        ws.data.peer = {
          id: str(msg.peer.id, 32) || crypto.randomUUID().slice(0, 8),
          name: str(msg.peer.name, 80) || "Visitor",
          avatar: str(msg.peer.avatar, 512).startsWith("https://") ? str(msg.peer.avatar, 512) : null,
          color: color(msg.peer.color),
          isVerified: false, // only trust this after checking your own session
        };
        broadcast(room, { type: "peers", peers: peers(room) });
      } else if (msg.type === "cursor" && ws.data.peer && Number.isFinite(msg.x) && Number.isFinite(msg.y)) {
        const { id, ...peer } = ws.data.peer;
        broadcast(room, {
          type: "cursor", peerId: id, ...peer,
          x: Math.min(1, Math.max(0, msg.x)), y: Math.min(100000, Math.max(0, msg.y)),
          mode: msg.mode === "comment" ? "comment" : "select",
          hoveredAnchor: str(msg.hoveredAnchor, 120) || null,
        }, ws);
      } else if (msg.type === "comment:created" && msg.comment) {
        const body = str(msg.comment.body, 2001);
        const anchor = str(msg.comment.anchor_id, 120);
        if (!body || body.length > 2000 || !anchor) return;
        const peer = ws.data.peer;
        const comment = {
          id: crypto.randomUUID(), page_path: room, anchor_id: anchor,
          excerpt: str(msg.comment.excerpt, 140), author_name: peer?.name ?? "Visitor",
          author_avatar: peer?.avatar ?? null, author_color: peer?.color ?? "#0070f3",
          is_verified: peer?.isVerified ?? false, resolved: false, body,
          created_at: new Date().toISOString(),
        };
        db.query(`INSERT INTO collab_comments VALUES (?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`).run(
          comment.id, room, anchor, comment.excerpt, comment.author_name, comment.author_avatar,
          comment.author_color, comment.is_verified ? 1 : 0, body, comment.created_at,
        );
        broadcast(room, { type: "comment:created", comment });
      } else if (msg.type === "comment:resolve" && str(msg.anchorId, 120)) {
        const anchorId = str(msg.anchorId, 120);
        db.query("UPDATE collab_comments SET resolved = ? WHERE page_path = ? AND anchor_id = ?")
          .run(msg.resolved ? 1 : 0, room, anchorId);
        broadcast(room, { type: "comment:resolved", anchorId, resolved: !!msg.resolved });
      }
    },
    close(ws) {
      rooms.get(ws.data.room)?.delete(ws);
      broadcast(ws.data.room, { type: "peers", peers: peers(ws.data.room) });
    },
  },
});
```

```bash
bun server.ts # listens on ws://localhost:8787 and writes collab.sqlite
```

```tsx
<CollabToolbar room={pathname} wsUrl="ws://localhost:8787" />
```

Rooms live in one process's memory, so run a single instance (or fan out through Redis pub/sub if you need more). In production put it behind TLS (`wss://`), check the `Origin` header and your own session before `server.upgrade`, and only set `isVerified: true` for users your session has verified.

## Coding-agent review workflow

Turn pinned browser comments into a zero-ping review loop with Claude Code, Codex, Cursor, Gemini CLI, or T3 Code: you drop pins anywhere on your local dev site, your agent wakes up automatically, fixes them, and resolves each pin live in your open browser tab.

Full agent instructions ship inside the package at **[`AGENTS.md`](./AGENTS.md)** (`node_modules/@ice-lab/collab/AGENTS.md`).

### Hand setup to your coding agent

Paste this prompt into your coding agent after installing `@ice-lab/collab`:

> Read `node_modules/@ice-lab/collab/AGENTS.md`. Wire the local collab Worker into our dev script (`127.0.0.1:8788`, `--persist-to .wrangler/state`, `NEXT_PUBLIC_COLLAB_WS_URL=ws://127.0.0.1:8788`, optional `COMMENT_WEBHOOK_URL` passthrough), ignore `.wrangler`, and add a reference to `node_modules/@ice-lab/collab/AGENTS.md` in our `AGENTS.md` / `CLAUDE.md` so you automatically watch, fix, and live-resolve pinned comments after UI/docs edits.

### CLI commands (`npx icelab-collab`)

`@ice-lab/collab` ships a zero-dependency `icelab-collab` CLI (`bin/cli.mjs`) with four commands:

| Command | Purpose |
| :--- | :--- |
| `npx icelab-collab watch [--state .wrangler/state] [--debounce-ms 4000]` | Watches local Durable Object SQLite state for any unresolved comment across all pages, debounces 4 s for multi-pin batches, prints JSON, and exits to wake an agent. |
| `npx icelab-collab listen [--port 8789] [--debounce-ms 4000] [--on-comment "<cmd>"]` | Receives `POST` webhooks from `COMMENT_WEBHOOK_URL=http://127.0.0.1:8789` (instant push, zero polling). Without `--on-comment`, prints batched JSON and exits; with `--on-comment "<cmd>"`, stays running and pipes each batch JSON to stdin (e.g. a local T3 Code thread bridge). |
| `npx icelab-collab list [--state .wrangler/state]` | Prints all unresolved comments across every page immediately as JSON. |
| `npx icelab-collab resolve <page_path> <anchor_id> [--ws ws://127.0.0.1:8788]` | Sends `comment:resolve` over WebSocket so SQLite updates and the pin resolves live in the browser. |

See [`AGENTS.md`](./AGENTS.md) for the complete local dev, webhook (`COMMENT_WEBHOOK_URL`), and auto-watch rules.

## License

MIT © Ice Lab
