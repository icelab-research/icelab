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
| `wsUrl` | `string` | `undefined` | Cloudflare Durable Object Worker base URL (e.g. `wss://collab.example.com`). Connects to `${wsUrl}/ws?path=${encodeURIComponent(room)}`. Falls back to multi-tab `BroadcastChannel` + `localStorage` when omitted. |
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

## License

MIT © Ice Lab
