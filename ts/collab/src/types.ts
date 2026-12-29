export interface CollabUser {
  id?: string;
  name: string;
  avatar?: string | null;
  verified?: boolean;
}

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

export interface CollabPeer {
  id: string;
  name: string;
  avatar: string | null;
  color: string;
  isVerified: boolean;
  x: number | null;
  y: number | null;
  mode: "select" | "comment";
  hoveredAnchor: string | null;
  lastSeen: number;
}

export interface CollabToolbarProps {
  /** Room/page identifier (e.g. current pathname). Defaults to `window.location.pathname`. */
  room?: string;
  /** Link saved with each new comment as `page_url`, so agents can tell apps apart and open the page. Defaults to `location.origin + location.pathname`; pass your own to keep a query or hash route. */
  pageUrl?: string;
  /** Collab server WebSocket base URL: the bundled Cloudflare Worker or a self-hosted `@ice-lab/collab/server` (e.g. `wss://collab.icelab.sh`). Comments are saved there. Falls back to multi-tab BroadcastChannel + localStorage when omitted. */
  wsUrl?: string;
  /** Signed-in user identity or async resolver. Guests can always comment when omitted or null. */
  user?: CollabUser | (() => Promise<CollabUser | null>);
  /** Short badge displayed next to verified signed-in authors (default `"ICE LAB"`). */
  brandBadge?: string;
  /** CSS selector for elements highlighted softly on hover in Comment mode. Clicking anywhere still works. */
  highlightSelector?: string;
  /** Custom hex palette for multiplayer cursors, avatar rings, and pins. */
  colors?: string[];
  /** Storage key prefix for local cache & prefs (default `"icelab-collab"`). */
  storagePrefix?: string;
}
