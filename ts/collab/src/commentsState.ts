// comment list updates, selectors, and the localStorage cache. every update returns a new list.
import type { CollabComment } from "./types";

export function loadComments(storageKey: string, serverBacked: boolean): CollabComment[] {
  try {
    const saved = window.localStorage.getItem(storageKey);
    const cached = saved ? (JSON.parse(saved) as CollabComment[]) : [];
    // Only a fresh server snapshot can confirm cached badges.
    return serverBacked ? cached.map((comment) => ({ ...comment, is_verified: false })) : cached;
  } catch {
    return [];
  }
}

export function persistComments(storageKey: string, comments: CollabComment[]) {
  try {
    window.localStorage.setItem(storageKey, JSON.stringify(comments));
  } catch {
    // keep in-memory updates working when browser storage is unavailable
  }
}

/** Adds a comment from the room, or takes the server's author fields when it echoes one we already have. */
export function receiveComment(comments: CollabComment[], incoming: CollabComment): CollabComment[] {
  if (!comments.some((c) => c.id === incoming.id)) return [...comments, incoming];
  // our own comment echoed back: the server decides who wrote it and whether they're verified.
  return comments.map((c) =>
    c.id === incoming.id
      ? {
          ...c,
          author_id: incoming.author_id,
          author_name: incoming.author_name,
          author_avatar: incoming.author_avatar,
          author_color: incoming.author_color,
          is_verified: Boolean(incoming.is_verified),
          page_url: incoming.page_url ?? c.page_url,
          created_at: incoming.created_at,
        }
      : c,
  );
}

/** Adds our own new comment, reopening its thread if it was resolved. */
export function postComment(comments: CollabComment[], comment: CollabComment): CollabComment[] {
  const reopened = comments.map((c) =>
    c.anchor_id === comment.anchor_id && c.resolved ? { ...c, resolved: false } : c,
  );
  return [...reopened, comment];
}

export function editComment(comments: CollabComment[], id: string, body: string): CollabComment[] {
  return comments.map((c) => (c.id === id ? { ...c, body } : c));
}

/** Re-pins a thread. A null excerpt keeps the current one. */
export function moveThread(
  comments: CollabComment[],
  anchorId: string,
  nextAnchorId: string,
  excerpt: string | null,
): CollabComment[] {
  return comments.map((c) =>
    c.anchor_id === anchorId
      ? { ...c, anchor_id: nextAnchorId, ...(excerpt !== null ? { excerpt } : {}) }
      : c,
  );
}

export function setThreadResolved(
  comments: CollabComment[],
  anchorId: string,
  resolved: boolean,
): CollabComment[] {
  return comments.map((c) => (c.anchor_id === anchorId ? { ...c, resolved } : c));
}

export function selectOpen(comments: CollabComment[]): CollabComment[] {
  return comments.filter((c) => !c.resolved);
}

export function selectResolved(comments: CollabComment[]): CollabComment[] {
  return comments.filter((c) => Boolean(c.resolved));
}

export function selectThread(comments: CollabComment[], anchorId: string): CollabComment[] {
  return comments.filter((c) => c.anchor_id === anchorId);
}

export function isThreadResolved(thread: CollabComment[]): boolean {
  return thread.length > 0 && thread.every((c) => c.resolved);
}

export function groupByAnchor(comments: CollabComment[]): Map<string, CollabComment[]> {
  const grouped = new Map<string, CollabComment[]>();
  for (const c of comments) {
    const list = grouped.get(c.anchor_id) ?? [];
    list.push(c);
    grouped.set(c.anchor_id, list);
  }
  return grouped;
}
