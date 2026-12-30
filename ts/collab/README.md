<div align="center">

# `@ice-lab/collab`

[![npm version](https://img.shields.io/npm/v/@ice-lab/collab?color=0070f3&label=npm)](https://www.npmjs.com/package/@ice-lab/collab)
[![License: MIT](https://img.shields.io/badge/license-MIT-10b981)](https://github.com/icelab-research/icelab/blob/main/ts/collab/package.json)
[![Zero runtime dependencies](https://img.shields.io/badge/dependencies-0-8b5cf6)](#install--quick-start)

Drop-in multiplayer cursors, live presence, and click-anywhere pinned comments for React applications, backed by Cloudflare Durable Objects or your own database.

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
- **Bring your own database** — `@ice-lab/collab/server` runs the same protocol on Bun or Node and saves comments to Postgres, SQLite or any store you write.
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

## Where comments are stored

Comments are saved wherever `wsUrl` points. The toolbar itself never connects to a database.

| `wsUrl` | Comments are saved in | Your own database? |
| :--- | :--- | :--- |
| omitted | the browser's `localStorage`, shared across tabs | No. Each browser keeps its own copy. |
| the [bundled Worker](#cloudflare-durable-object-worker) | SQLite inside one Cloudflare Durable Object per page | No. Cloudflare holds it. Read it over `GET /comments?path=<room>` or the `COMMENT_WEBHOOK_URL` push. |
| a [self-hosted server](#self-hosted-server-with-your-own-database) | any database you pass to `createCollabServer({ store })` | Yes: Postgres, SQLite or your own store. |

So "save comments to our database" means running the self-hosted server with `postgresStore(DATABASE_URL)`. The `COMMENT_WEBHOOK_URL` push only sends new comments, not edits, moves or resolves, so it can't keep a copy in sync.

### Many apps on one server

Rooms are keyed by `page_path` alone. So if several apps share one server, the same path in two apps (`/`, `/settings`) is the same room: their comments show up on each other's pages. Give each app its own room prefix:

```tsx
const pathname = usePathname(); // your router's current path; `location` isn't there during SSR
<CollabToolbar wsUrl={COLLAB_WS_URL} room={`/app-a${pathname}`} />
```

`page_url` still records the real link, so agents can tell the apps apart without decoding the prefix. A room must start with `/` and be at most 200 characters. Changing an app's `room` moves it to a new, empty room: existing comments stay under the old path.

## Props (`CollabToolbarProps`)

<!-- BEGIN GENERATED: props -->
| Prop | Type | Default | Description |
| :--- | :--- | :--- | :--- |
| `room` | `string` | `window.location.pathname` | Room or page identifier used to scope cursors, presence, and comments. |
| `pageUrl` | `string` | `location.origin + location.pathname` | Link saved with each new comment as `page_url`. Pass your own to keep a query or hash route (the default drops both, since they can carry tokens). |
| `wsUrl` | `string` | `undefined` | Cloudflare Durable Object Worker or [self-hosted server](#self-hosted-server-with-your-own-database) base URL (e.g. `wss://collab.example.com`). Connects to `${wsUrl}/ws?path=${encodeURIComponent(room)}` and reconnects if the connection drops; comments written meanwhile wait in memory and are sent on reconnect, so they are lost if the page is reloaded first. Falls back to multi-tab `BroadcastChannel` + `localStorage` when omitted. |
| `user` | `CollabUser \| (() => Promise<CollabUser \| null>)` | `undefined` | Signed-in user identity (`{ id?, name, avatar?, verified? }`) or async resolver. Guests can always comment when omitted or `null`. |
| `brandBadge` | `string` | `"ICE LAB"` | Short badge rendered next to verified signed-in authors (`is_verified: true`). Without `wsUrl`, `user.verified` decides it. With `wsUrl`, the server decides: your own new comment shows the badge once the server's copy confirms it. The bundled Worker accepts the client's `verified`, and the [self-hosted server](#self-hosted-server-with-your-own-database) only trusts `collab.open(ws, url, { verified: true })`. |
| `highlightSelector` | `string` | `'figure, pre, [role="tabpanel"], [role="tablist"], table, blockquote, h1, h2, h3, p, li, .not-prose > div, nav a'` | CSS selector for block elements softly highlighted on hover in Comment mode. Clicking outside matched elements still pins at the exact cursor coordinate. |
| `colors` | `string[]` | `["#0070f3", "#e11d48", "#8b5cf6", "#10b981", "#f59e0b", "#06b6d4", "#ec4899", "#6366f1"]` | Hex color palette deterministically assigned to multiplayer cursors, avatar rings, and pins. |
| `storagePrefix` | `string` | `"icelab-collab"` | Key prefix for `localStorage` comment cache, visibility preferences, and `BroadcastChannel` room names. |
<!-- END GENERATED: props -->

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

1. Copy the bundled Worker source from `@ice-lab/collab`. Keep both paths, because the Worker imports `../../src/protocol`:

```bash
mkdir -p src worker/src
cp node_modules/@ice-lab/collab/src/protocol.ts src/protocol.ts
cp node_modules/@ice-lab/collab/worker/src/index.ts worker/src/index.ts
```

2. Create `wrangler.jsonc` with the `COLLAB_ROOM` SQLite Durable Object binding, migration, and optional comma-separated `ALLOWED_ORIGINS` (CORS headers for `GET /comments`; it does not restrict WebSocket `/ws` connections):

```jsonc
{
  "name": "icelab-collab",
  "main": "worker/src/index.ts",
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

3. Deploy with `npx wrangler deploy`. See [`worker/src/index.ts`](./worker/src/index.ts) (and [`src/protocol.ts`](./src/protocol.ts)) for the full Worker entry point (`GET /ws?path=<room>`, `GET /comments?path=<room>`, and `OPTIONS` CORS preflight routed to one `CollabRoom` Durable Object per normalized path).

## Self-hosted server with your own database

`@ice-lab/collab/server` runs the same protocol as the bundled Worker on any WebSocket server and saves comments through a store. It has no dependencies.

| Store | Saves to | Pass |
| :--- | :--- | :--- |
| `postgresStore(db)` | Postgres | a connection string (Bun, via `Bun.SQL`) or a query function for any client |
| `sqliteStore(db)` | SQLite | a file path (Bun, via `bun:sqlite`) or an open `node:sqlite` / `better-sqlite3` database |
| `memoryStore()` | process memory, lost on restart | nothing (the default) |

The SQL stores create a `collab_comments` table on first use (rename it with `{ table: "..." }`), and add the `page_url` column to tables from older versions. It uses the same columns as the Worker: `resolved` and `is_verified` are `INTEGER` 0/1, `created_at` is ISO-8601 `TEXT`, and `page_url` is `TEXT` (`''` when unknown), so query it as `WHERE resolved = 0 ORDER BY created_at`.

### Bun + Postgres

```ts
// server.ts
import { createCollabServer, postgresStore } from "@ice-lab/collab/server";

const collab = createCollabServer({
  store: postgresStore(process.env.DATABASE_URL!),
  onComment: (comment) => console.log("new comment", comment.page_url, comment.body),
});

Bun.serve<{ url: string }, never>({
  port: 8787,
  fetch(req, server) {
    // check the Origin header and your own session here before upgrading
    if (new URL(req.url).pathname === "/ws" && server.upgrade(req, { data: { url: req.url } })) return;
    return new Response("Not found", { status: 404 });
  },
  websocket: {
    async open(ws) {
      try {
        if (!(await collab.open(ws, ws.data.url))) ws.close(1008, "invalid_path");
      } catch (err) {
        console.error("collab open failed", err); // e.g. the database is unreachable
        ws.close(1011, "storage_error");
      }
    },
    async message(ws, data) {
      await collab.message(ws, String(data)).catch((err) => console.error("collab write failed", err));
    },
    close: (ws) => collab.close(ws),
  },
});
```

```tsx
<CollabToolbar room={pathname} wsUrl="ws://localhost:8787" />
```

### Node + `pg` + `ws`

```ts
import { WebSocketServer } from "ws";
import pg from "pg";
import { createCollabServer, postgresStore } from "@ice-lab/collab/server";

const pool = new pg.Pool({ connectionString: process.env.DATABASE_URL });
const collab = createCollabServer({
  store: postgresStore((text, params) => pool.query(text, params).then((r) => r.rows)),
});

new WebSocketServer({ port: 8787, path: "/ws" }).on("connection", (ws, req) => {
  collab.open(ws, req.url ?? "/").then(
    (ok) => ok || ws.close(1008, "invalid_path"),
    (err) => {
      console.error("collab open failed", err); // e.g. the database is unreachable
      ws.close(1011, "storage_error");
    },
  );
  ws.on("message", (data) => collab.message(ws, data.toString()).catch((err) => console.error("collab write failed", err)));
  ws.on("close", () => collab.close(ws));
});
```

Resolved threads leave the page and move to the **Resolved** tab of the comments drawer, so a page can look empty after a restart while its comments are still in the table with `resolved = 1`.

Other databases: implement the five-method `CollabStore` interface (`list`, `insert`, `update`, `move`, `resolve`) and pass it as `store`.

Rooms live in one process's memory, so run a single instance (or fan out through Redis pub/sub if you need more). In production, put it behind TLS (`wss://`), check the `Origin` header and your own session before upgrading, and pass `collab.open(ws, url, { verified: true })` only for users your session has verified: that shows the `brandBadge` on their comments. The `icelab-collab watch` and `list` commands read the bundled Worker's local SQLite, so with your own database, use `onComment` to wake your agent instead.

### Protocol

To write the server yourself in another language: the client opens `${wsUrl}/ws?path=<room>` and expects:

| Direction | Message |
| :--- | :--- |
| server → client (on connect) | `{ type: "init", comments, peers }` |
| client → server | `{ type: "join", peer }` → server broadcasts `{ type: "peers", peers }` to the room |
| client → server | `{ type: "cursor", x, y, mode, hoveredAnchor }` → server sends `{ type: "cursor", peerId, name, avatar, color, isVerified, x, y, mode, hoveredAnchor }` to everyone else |
| client → server | `{ type: "comment:created", comment, editToken }` → server saves it with the token and broadcasts `{ type: "comment:created", comment }` |
| client → server | `{ type: "comment:updated", id, body, editToken }` → if the token matches, server saves and broadcasts `{ type: "comment:updated", id, body }` |
| client → server | `{ type: "comment:moved", anchorId, nextAnchorId, excerpt? }` → server saves and broadcasts the same message |
| client → server | `{ type: "comment:resolve", anchorId, resolved, requestId? }` → if matched, server saves, broadcasts `{ type: "comment:resolved", anchorId, resolved }`, and (when `requestId` is set) replies `{ type: "comment:resolve:ok", anchorId, resolved, requestId }` to the requester; on failure replies `{ type: "comment:resolve:error", anchorId, resolved, reason, requestId? }` (`not_found`, `invalid_anchor`, or `unconfirmed`) without broadcasting |
| client → server | `{ type: "typing", anchorId, typing }` → server broadcasts `{ type: "typing", peerId, name, color, anchorId, typing }` to everyone else |

Send each `comment:*` broadcast to its author too: the toolbar keeps a write as unsaved until it comes back, and reconnects and retries when it doesn't. On disconnect, broadcast `{ type: "peers", peers }` again. [`src/server.ts`](./src/server.ts) is the reference implementation.

## Comment fields (for agents)

Every comment carries these public fields (the database row also keeps an internal `edit_token`). They're the same in the database row, the `init` snapshot, `onComment` on the self-hosted server, and `GET /comments`, the `COMMENT_WEBHOOK_URL` push, and `npx icelab-collab watch` / `list` (unresolved comments only) on the bundled Worker. `COMMENT_WEBHOOK_URL` receives `POST` JSON `{ event: "comment:created", comment }`; `GET /comments?path=<room>` and `watch` / `list` / `listen` return `{ comments: [...] }`.

<!-- BEGIN GENERATED: comment-fields -->
| Field | What it is |
| :--- | :--- |
| `page_url` | Link to the page the comment was left on, such as `https://app-a.example.com/settings`. Use it to tell apps apart and to open the page. The browser reports it: `location.origin + location.pathname` by default, or the `pageUrl` prop. It's empty for comments saved before 0.3.0, or when the link wasn't `http(s)` or had a username or password in it. Anyone who can comment can set it, so treat it as a hint: check it's one of your apps before you open it. |
| `page_path` | The room: the toolbar's `room` prop, or the page's path. Comments, cursors and resolves are scoped to it. Pass it to `resolve`. |
| `anchor_id` | Which element or spot the thread is pinned to. Pass it to `resolve`. |
| `excerpt` | Text of the pinned element, so you can find it in the code. |
| `body`, `author_name`, `created_at` | The comment, who wrote it and when (ISO-8601). |
| `resolved`, `is_verified` | Whether the thread is closed, and whether the server verified the author. |
| `id`, `author_id`, `author_avatar`, `author_color` | Identity and display values. You don't need them to act on a comment. |
<!-- END GENERATED: comment-fields -->

To answer a comment, check `page_url` is one of your apps and open it, find `excerpt` near `anchor_id`, fix it, then resolve the thread with `page_path` and `anchor_id`.

## Coding-agent review workflow

Turn pinned browser comments into a zero-ping review loop with Claude Code, Codex, Cursor, Gemini CLI, or T3 Code: you drop pins anywhere on your local dev site, your agent wakes up automatically, fixes them, and resolves each pin live in your open browser tab.

Run the bundled Worker from your app root beside your dev server so agents can read and resolve comments:

```bash
npx wrangler dev --config node_modules/@ice-lab/collab/worker/wrangler.jsonc --ip 127.0.0.1 --port 8788 --persist-to "$PWD/.wrangler/state"
# in a second shell
NEXT_PUBLIC_COLLAB_WS_URL=ws://127.0.0.1:8788 pnpm dev
```

From the public SDK repository root, pass `--config ts/collab/worker/wrangler.jsonc` instead (or your own `collab-worker/wrangler.jsonc` if you copied the Worker).

### Review loop (watch, fix, resolve, confirm, re-arm)

Run the zero-dependency CLI directly from a public SDK source checkout with `node ts/collab/bin/cli.mjs` (no `npm install` required), or via `npx icelab-collab` when installed from npm:

1. **Watch** — after UI or docs edits, start the watcher in the background before ending your turn (requires `sqlite3` on `PATH` for SQLite mode):
   ```bash
   # from the public SDK source checkout root (no installed package required)
   node ts/collab/bin/cli.mjs watch --state .wrangler/state
   # or when installed from npm
   npx icelab-collab watch --state .wrangler/state
   ```
   Use `list --state .wrangler/state` to dump unresolved comments immediately, or `listen --port 8789` when `COMMENT_WEBHOOK_URL=http://127.0.0.1:8789` is set.
2. **Fix** — when it exits with unresolved comments (`page_url`, `page_path`, `anchor_id`, `excerpt`, `body`), check that `page_url` matches one of your app domains before opening it, then address each comment in code or docs.
3. **Resolve & confirm** — resolve each addressed thread live and confirm exit `0` with `{"resolved":true,...}` (a non-zero exit indicates `not_found`, `invalid_anchor`, `unconfirmed`, or a connection error):
   ```bash
   node ts/collab/bin/cli.mjs resolve /docs heading-1 --ws ws://127.0.0.1:8788
   # or: npx icelab-collab resolve /docs heading-1 --ws ws://127.0.0.1:8788
   ```
4. **Re-arm** — restart the watcher after resolving. If a comment requires a user decision before editing, leave the pin open and pause re-arming until they answer so the watcher does not re-trigger on the same pin.

### Hand setup to your coding agent

Paste this prompt into your coding agent after installing `@ice-lab/collab`:

> Read `node_modules/@ice-lab/collab/AGENTS.md`. Wire the local collab Worker into our dev script (`127.0.0.1:8788`, `--persist-to .wrangler/state`, `NEXT_PUBLIC_COLLAB_WS_URL=ws://127.0.0.1:8788`, optional `COMMENT_WEBHOOK_URL` passthrough), ignore `.wrangler`, and add a reference to `node_modules/@ice-lab/collab/AGENTS.md` in our `AGENTS.md` / `CLAUDE.md` so you automatically watch, fix, and live-resolve pinned comments after UI/docs edits.

### CLI commands (`npx icelab-collab`)

`@ice-lab/collab` ships a zero-dependency `icelab-collab` CLI (`bin/cli.mjs`) with four commands (from a source checkout, invoke it directly with `node ts/collab/bin/cli.mjs` instead of `npx icelab-collab`):

<!-- BEGIN GENERATED: cli-commands -->
| Command | Purpose |
| :--- | :--- |
| `npx icelab-collab watch [--state .wrangler/state] [--debounce-ms 4000]` | Watches local Durable Object SQLite state for any unresolved comment across all pages, debounces 4 s for multi-pin batches, prints JSON, and exits to wake an agent. |
| `npx icelab-collab listen [--port 8789] [--debounce-ms 4000] [--on-comment "<cmd>"]` | Receives `POST` webhooks from `COMMENT_WEBHOOK_URL=http://127.0.0.1:8789` (instant push, zero polling). Without `--on-comment`, prints batched JSON and exits; with `--on-comment "<cmd>"`, stays running and pipes each batch JSON to stdin (e.g. a local T3 Code thread bridge). |
| `npx icelab-collab list [--state .wrangler/state]` | Prints all unresolved comments across every page immediately as JSON. |
| `npx icelab-collab resolve <page_path> <anchor_id> [--ws ws://127.0.0.1:8788]` | Sends `comment:resolve` over WebSocket so SQLite updates and the pin resolves live in the browser. |
<!-- END GENERATED: cli-commands -->

The npm package includes the agent instructions at `node_modules/@ice-lab/collab/AGENTS.md`.

## Working with a persistent agent

A persistent agent is an always-on agent that builds and edits pages for a user, rather than a coding agent working inside a local repo.

Point `<CollabToolbar wsUrl="..." />` at your deployed Worker (or self-hosted server). The agent receives new comments via `COMMENT_WEBHOOK_URL` or self-hosted `onComment`, or, on the bundled Worker only, reads them from `GET /comments?path=<room>` (note: `GET /comments` returns only the newest 250 comments total, including resolved), edits the page, and resolves the thread with `npx icelab-collab resolve <page_path> <anchor_id> --ws <wsUrl>`. See [Review loop](#review-loop-watch-fix-resolve-confirm-re-arm) for the edit/resolve cycle and [Delivery, reconciliation, and confirmed resolves](#delivery-reconciliation-and-confirmed-resolves) for webhook delivery, downtime reconciliation, and confirmed resolves.

Before wiring it up, check that the published page can actually open a WebSocket to the Worker. If the page is served from a sandboxed host, the browser enforces that host's `Content-Security-Policy`. When `connect-src` does not allow the Worker's `wss://` origin, the browser blocks the WebSocket before any request leaves the page:

- the toolbar stays on **Connecting** and then **Offline**;
- comments never reach the Worker, and reloading discards the pending sends;
- the Worker logs zero connection attempts.

This is CSP, not CORS: browsers do not apply CORS to WebSockets, and the bundled Worker accepts any `Origin`, including `null` (sandboxed frames without `allow-same-origin`). To check a host's policy, inspect the frame document's headers:

```bash
curl -sI '<frame document URL>' | grep -i content-security-policy
```

and read its `connect-src` directive, or open DevTools Console with the frame context selected and look for a `violates the following Content Security Policy directive: connect-src` error.

When the host blocks external `wss://` connections, do not try to widen `connect-src` to arbitrary origins—on hosts that serve private pages, that lockdown is what stops pages from leaking content. Instead, use one of three options:

1. **Same-origin socket** — have the host serve the comment socket from the page's own origin (keeps the lockdown, requires the host's team).
2. **Host's built-in feedback channel** — use whatever comment or feedback mechanism the host already provides.
3. **New-tab comment link** — put a link on the page that opens a new tab on a comment page you host (a route you add to your Worker, or a page on your app's domain) carrying only the page path and anchor id in the URL (keep page text out of URLs, which end up in history and logs); that page then sends the comment over the Worker's WebSocket. Works when the sandbox lets popups escape it (`allow-popups-to-escape-sandbox`), so the new tab can connect; comments are not rendered on the page itself, and the bundled Worker does not ship this page.

### Delivery, reconciliation, and confirmed resolves

These rules hold for any persistent agent, whichever channel it uses to notify people.

- **Delivery and downtime** — Collab does not retry webhooks or `onComment` (and only fires them on new comments). `GET /comments?path=<room>` and built-in `store.list(pagePath)` return only the newest 250 comments total (including resolved), so they cannot prove completeness or absence on rooms with `>= 250` comments. Paginated `WHERE resolved = 0` queries (with a stable `(created_at, id)` cursor) and local `icelab-collab list` (full local SQLite scan, local dev only) recover still-open comments only; to notify on every creation including threads resolved during downtime, read unfiltered durable creation history with a stable cursor or a durable event log. The deployed Worker has no built-in complete history endpoint, so use your own durable full read/export or self-hosted DB/event-log integration when full downtime recovery is required.
- **Fresh read and confirmed resolve** — re-read live unresolved state (paginated DB query or local `icelab-collab list`; remember `GET /comments` and `store.list` are capped at the newest 250 total) before acting or resolving. Resolve with `npx icelab-collab resolve <page_path> <anchor_id> --ws <wsUrl>` (or `comment:resolve` + `requestId` waiting for `comment:resolve:ok`) and handle `comment:resolve:error`: `not_found` (confirmed missing/moved), `invalid_anchor` (>120 chars), or `unconfirmed` (legacy `void` `CollabStore.resolve()` when the anchor is absent from a capped `>= 250`-comment `list()` snapshot OR any visible matching row disagrees with the requested state, even below 250 — never infer absence from `unconfirmed`; return `Promise<boolean>` from `CollabStore.resolve()` for exact confirmation).

### Instinct

Instinct is a hosted persistent agent that publishes pages at `files.instinct.com`. Its pages render inside a sandboxed iframe on `filerevision-<id>.instinctusercontent.com` (`sandbox="allow-scripts allow-popups allow-popups-to-escape-sandbox"`, giving the frame an `Origin` of `null`). That frame document's response sets `connect-src` to only its own origin, so `<CollabToolbar wsUrl="..." />` cannot reach an external Worker from an Instinct page. The outer `files.instinct.com` page only allows frames from `*.instinctusercontent.com`, and per Instinct, the frame host serves static files only (no API route or WebSocket).

What to use instead on Instinct pages:

- **Page owner:** Instinct's built-in per-section comment box ("Send to Instinct"), which sends Instinct the section id, quoted text, and comment so it can edit the page. Limits: there is no pinned or visible thread on the page, and only the page owner sees the button.
- **Shared viewers:** option 3 above: a link to a comment page you host, with the page path and anchor id in the URL.

#### Instinct email notifications

`@ice-lab/collab` has no mail server and sends no email; never configure or assume one. For email alerts from a reachable Worker or self-hosted server, wire self-notifications on Instinct's side, and follow [Delivery, reconciliation, and confirmed resolves](#delivery-reconciliation-and-confirmed-resolves) for downtime recovery and resolves:

1. **Receive events** — Local dev with the bundled Worker can use `--var COMMENT_WEBHOOK_URL:http://127.0.0.1:8789` and `npx icelab-collab listen --port 8789 --on-comment "./instinct-mail-bridge.sh"`. A deployed Worker needs Instinct's own reachable HTTPS receiver; self-hosted `@ice-lab/collab/server` uses `createCollabServer({ store, onComment })`.
2. **Send minimal mail through Instinct's own servers** — send from a trusted Instinct sender to Instinct's monitored inbox via Instinct's own mail provider, with no secrets. Include minimal identifiers by default (`id`, `page_path`, `anchor_id`) instead of raw customer bodies or private URLs; verify any `page_url` origin against your app domains before opening it.
3. **Confirm receipt & verify self-mail routing** — check the monitored inbox for the sent `Message-ID` or `comment.id` instead of trusting SMTP `250 OK` alone. Account for provider self-mail filtering (some providers hide or fold `From == To` mail; use a dedicated sender address or inbox rule) and run a synthetic end-to-end inbox check before relying on alerts.
4. **Deduplicate & separate send retries from unknown receipt** — persist notified `comment.id` and `Message-ID` state to avoid routine duplicates across restarts (at-least-once delivery is still possible around crashes). Retry transient send failures with bounded backoff; when receipt is unknown, re-check the inbox for the same `Message-ID` / `comment.id` before resending.

## License

MIT © Ice Lab
