// who else is on the page: peers, their cursors, and who is typing in which thread.
// updates return the previous object when nothing changed, so react can skip the render.
import type { CollabPeer, CollabUser } from "./types";

export type PeerMap = Record<string, CollabPeer>;
export type TypingPeers = Record<string, { id: string; name: string; color: string; updatedAt: number }>;
export type TypingByAnchor = Record<string, TypingPeers>;
export type Packet = Record<string, unknown>;

const CURSOR_INTERVAL_MS = 33;
const PEER_TIMEOUT_MS = 20_000;
const TYPING_TIMEOUT_MS = 3_500;
const TYPING_HEARTBEAT_MS = 1_500;

export function hashColor(seed: string, palette: string[]) {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return palette[h % palette.length] ?? "#0070f3";
}

export function isVerifiedUser(identity: CollabUser | null): boolean {
  return identity?.verified === true;
}

/** The author fields sent with our own join, hello, and cursor packets. */
export function selfProfile(name: string, color: string, identity: CollabUser | null) {
  return {
    name,
    avatar: identity?.avatar ?? null,
    color,
    isVerified: isVerifiedUser(identity),
  };
}

/** Whether enough time has passed to send another cursor packet (~30fps). */
export function cursorDue(lastSentAt: number, now: number): boolean {
  return now - lastSentAt >= CURSOR_INTERVAL_MS;
}

/** Whether to announce typing: on a new thread, or when the last heartbeat is getting old. */
export function typingDue(
  last: { anchorId: string; at: number } | null,
  anchorId: string,
  now: number,
): boolean {
  return !last || last.anchorId !== anchorId || now - last.at >= TYPING_HEARTBEAT_MS;
}

export function peersFromList(list: CollabPeer[], selfId: string): PeerMap {
  const next: PeerMap = {};
  for (const p of list) {
    if (p?.id && p.id !== selfId) next[p.id] = { ...p, lastSeen: Date.now() };
  }
  return next;
}

export function upsertPeer(peers: PeerMap, peer: CollabPeer): PeerMap {
  return { ...peers, [peer.id]: { ...peers[peer.id], ...peer, lastSeen: Date.now() } };
}

export function removePeer(peers: PeerMap, peerId: string): PeerMap {
  if (!peers[peerId]) return peers;
  const next = { ...peers };
  delete next[peerId];
  return next;
}

export function moveCursor(peers: PeerMap, peerId: string, msg: Packet, palette: string[]): PeerMap {
  const known = peers[peerId];
  return {
    ...peers,
    [peerId]: {
      id: peerId,
      name: (typeof msg.name === "string" && msg.name) || known?.name || "Visitor",
      avatar: (msg.avatar as string | null | undefined) ?? known?.avatar ?? null,
      color:
        (typeof msg.color === "string" && msg.color) || known?.color || hashColor(peerId, palette),
      isVerified: Boolean(msg.isVerified ?? known?.isVerified),
      x: typeof msg.x === "number" ? msg.x : null,
      y: typeof msg.y === "number" ? msg.y : null,
      mode: msg.mode === "comment" ? "comment" : "select",
      hoveredAnchor: typeof msg.hoveredAnchor === "string" ? msg.hoveredAnchor : null,
      lastSeen: Date.now(),
    },
  };
}

/** Drops peers that have gone quiet. */
export function prunePeers(peers: PeerMap, now: number): PeerMap {
  const entries = Object.entries(peers);
  const kept = entries.filter(([, peer]) => peer.lastSeen >= now - PEER_TIMEOUT_MS);
  return kept.length === entries.length ? peers : Object.fromEntries(kept);
}

export function startTyping(
  typing: TypingByAnchor,
  anchorId: string,
  peerId: string,
  msg: Packet,
  palette: string[],
): TypingByAnchor {
  return {
    ...typing,
    [anchorId]: {
      ...typing[anchorId],
      [peerId]: {
        id: peerId,
        name: (typeof msg.name === "string" && msg.name) || "Visitor",
        color: (typeof msg.color === "string" && msg.color) || hashColor(peerId, palette),
        updatedAt: Date.now(),
      },
    },
  };
}

/** Keeps the typing entries that pass `keep`, and drops threads left with none. */
export function filterTyping(
  typing: TypingByAnchor,
  keep: (peerId: string, anchorId: string, updatedAt: number) => boolean,
): TypingByAnchor {
  let changed = false;
  const next: TypingByAnchor = {};
  for (const [anchorId, byPeer] of Object.entries(typing)) {
    const kept: TypingPeers = {};
    for (const [peerId, info] of Object.entries(byPeer)) {
      if (keep(peerId, anchorId, info.updatedAt)) kept[peerId] = info;
      else changed = true;
    }
    if (Object.keys(kept).length > 0) next[anchorId] = kept;
  }
  return changed ? next : typing;
}

/** Drops typing entries whose peer stopped sending heartbeats. */
export function pruneTyping(typing: TypingByAnchor, now: number): TypingByAnchor {
  return filterTyping(typing, (_peerId, _anchorId, updatedAt) => updatedAt >= now - TYPING_TIMEOUT_MS);
}
