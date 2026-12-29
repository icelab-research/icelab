// joins a room over WebSocket and BroadcastChannel, and keeps its comments, peers, and typing state.
import { useCallback, useEffect, useRef, useState } from "react";
import type { RefObject } from "react";
import { LIST_LIMIT } from "./protocol";
import {
  editComment,
  loadComments,
  moveThread,
  persistComments,
  receiveComment,
  setThreadResolved,
} from "./commentsState";
import {
  cursorDue,
  filterTyping,
  moveCursor,
  peersFromList,
  prunePeers,
  pruneTyping,
  removePeer,
  selfProfile,
  startTyping,
  typingDue,
  upsertPeer,
} from "./presence";
import type { Packet, PeerMap, TypingByAnchor } from "./presence";
import type { CollabComment, CollabPeer, CollabUser } from "./types";

type WsStatus = "connecting" | "connected" | "disconnected";
type CommentMutation = Record<string, unknown>;
/** A comment write kept until the server echoes it back. */
interface PendingMutation {
  packet: CommentMutation;
  sent: boolean;
  timeouts: number;
}

const RECONNECT_BASE_MS = 1_000;
const RECONNECT_MAX_MS = 30_000;
/** How long the server may take to send `init` or echo a write before we reconnect. */
const SERVER_TIMEOUT_MS = 15_000;
const MAX_WRITE_TIMEOUTS = 2;

function applyMutation(comments: CollabComment[], packet: CommentMutation): CollabComment[] {
  if (packet.type === "comment:created") {
    const comment = packet.comment as CollabComment;
    return comments.some((c) => c.id === comment.id) ? comments : [...comments, comment];
  }
  let changed = false;
  const next = comments.map((c) => {
    let patch: Partial<CollabComment> | null = null;
    if (packet.type === "comment:updated") {
      if (c.id === packet.id && c.body !== packet.body) patch = { body: packet.body as string };
    } else if (c.anchor_id === packet.anchorId) {
      if (packet.type === "comment:moved") {
        patch = {
          anchor_id: packet.nextAnchorId as string,
          ...(typeof packet.excerpt === "string" ? { excerpt: packet.excerpt } : {}),
        };
      } else if (packet.type === "comment:resolve" && Boolean(c.resolved) !== packet.resolved) {
        patch = { resolved: packet.resolved as boolean };
      }
    }
    if (!patch) return c;
    changed = true;
    return { ...c, ...patch };
  });
  return changed ? next : comments;
}

/** Whether a snapshot holds the comments a write changes. */
function hasTarget(comments: CollabComment[], packet: CommentMutation): boolean {
  if (packet.type === "comment:created") return true;
  if (packet.type === "comment:updated") return comments.some((c) => c.id === packet.id);
  return comments.some((c) => c.anchor_id === packet.anchorId);
}

/** Removes the write a server frame confirms, and keeps earlier unconfirmed ones safe to retry. */
function acknowledge(pending: PendingMutation[], msg: Record<string, unknown>): boolean {
  const index = pending.findIndex((m) => m.sent && isEchoOf(m.packet, msg));
  if (index === -1) return false;
  const { packet } = pending[index]!;
  const earlier = pending.slice(0, index);
  // servers may confirm a resolve before the thread exists or finishes moving, so wait for earlier create/move.
  if (
    packet.type === "comment:resolve" &&
    earlier.some(
      (m) =>
        (m.packet.type === "comment:moved" && m.packet.nextAnchorId === packet.anchorId) ||
        (m.packet.type === "comment:created" &&
          (m.packet.comment as CollabComment | undefined)?.anchor_id === packet.anchorId),
    )
  ) {
    return false;
  }
  const kept = earlier.filter((m) => {
    // retrying an older edit or resolve of the same target would undo the one just saved.
    if (m.packet.type !== packet.type) return true;
    if (packet.type === "comment:updated") return m.packet.id !== packet.id;
    return packet.type !== "comment:resolve" || m.packet.anchorId !== packet.anchorId;
  });
  if (packet.type === "comment:moved") {
    // the thread now lives at its new anchor, so earlier writes to it must follow.
    for (const m of kept) {
      const comment = m.packet.comment as CollabComment | undefined;
      if (m.packet.type === "comment:resolve" && m.packet.anchorId === packet.anchorId) {
        m.packet = { ...m.packet, anchorId: packet.nextAnchorId };
      } else if (comment?.anchor_id === packet.anchorId) {
        m.packet = { ...m.packet, comment: { ...comment, anchor_id: packet.nextAnchorId } };
      }
    }
  }
  pending.splice(0, index + 1, ...kept);
  return true;
}

/** Whether a server frame confirms that this write was saved. */
function isEchoOf(packet: CommentMutation, msg: Record<string, unknown>): boolean {
  switch (packet.type) {
    case "comment:created":
      return (
        msg.type === "comment:created" &&
        (msg.comment as CollabComment | undefined)?.id === (packet.comment as CollabComment).id
      );
    case "comment:updated":
      return msg.type === "comment:updated" && msg.id === packet.id && msg.body === packet.body;
    case "comment:moved":
      return (
        msg.type === "comment:moved" &&
        msg.anchorId === packet.anchorId &&
        msg.nextAnchorId === packet.nextAnchorId
      );
    default:
      return (
        msg.type === "comment:resolved" &&
        msg.anchorId === packet.anchorId &&
        msg.resolved === packet.resolved
      );
  }
}

interface CollabRoomOptions {
  pagePath: string;
  storageKey: string;
  storagePrefix: string;
  wsUrl: string;
  /** Empty until the browser has loaded our peer id. The room connects once it is set. */
  selfId: string;
  selfColor: string;
  displayName: string;
  identity: CollabUser | null;
  colors: string[];
  mode: "select" | "comment";
  /** The thread open in the composer, which our typing signal belongs to. */
  activeAnchorId: string | undefined;
  /** The element highlighted in comment mode, sent with our cursor. */
  hoveredRef: RefObject<HTMLElement | null>;
  /** Called each time the room (re)connects, before its state loads. */
  onConnect: () => void;
  /** Called when someone else moves a thread's pin. */
  onThreadMoved: (anchorId: string, nextAnchorId: string, excerpt: string | null) => void;
}

export function useCollabRoom(options: CollabRoomOptions) {
  const {
    pagePath,
    storageKey,
    storagePrefix,
    wsUrl,
    selfId,
    selfColor,
    identity,
    colors,
    activeAnchorId,
    hoveredRef,
  } = options;

  const [wsStatus, setWsStatus] = useState<WsStatus>("connecting");
  const [pendingCount, setPendingCount] = useState(0);
  const [comments, setComments] = useState<CollabComment[]>([]);
  const [peers, setPeers] = useState<PeerMap>({});
  const [typingByAnchor, setTypingByAnchor] = useState<TypingByAnchor>({});

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  // unconfirmed writes per server and room, so they survive reconnects and page changes.
  const pendingRef = useRef(new Map<string, PendingMutation[]>());
  const enqueueRef = useRef<((packet: CommentMutation) => void) | null>(null);
  const lastCursorSentRef = useRef(0);
  const lastTypingSentRef = useRef<{ anchorId: string; at: number } | null>(null);
  const typingIdleTimerRef = useRef<number | null>(null);
  // read at send time, so a new name, mode, or callback doesn't reconnect the room.
  const latestRef = useRef(options);
  latestRef.current = options;

  const updateComments = useCallback(
    (update: (prev: CollabComment[]) => CollabComment[]) => {
      setComments((prev) => {
        const next = update(prev);
        persistComments(storageKey, next);
        return next;
      });
    },
    [storageKey],
  );

  const broadcastPacket = useCallback((packet: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (typeof packet.type === "string" && packet.type.startsWith("comment:")) {
      enqueueRef.current?.(packet);
    } else if (ws && ws.readyState === WebSocket.OPEN) {
      ws.send(JSON.stringify(packet));
    }
    if (bcRef.current) {
      try {
        bcRef.current.postMessage(packet);
      } catch {
        // ignore closed channel
      }
    }
  }, []);

  useEffect(() => {
    if (!selfId) return;
    let closed = false;
    latestRef.current.onConnect();
    setPeers({});
    setTypingByAnchor({});
    setComments(loadComments(storageKey, Boolean(wsUrl)));

    const pendingKey = `${wsUrl}|${storageKey}`;
    const pending = pendingRef.current.get(pendingKey) ?? [];
    pendingRef.current.set(pendingKey, pending);
    setPendingCount(pending.length);
    setWsStatus("connecting");

    const profile = () => ({
      id: selfId,
      ...selfProfile(latestRef.current.displayName, selfColor, identity),
    });
    const selfPeer = (): CollabPeer => ({
      ...profile(),
      x: null,
      y: null,
      mode: latestRef.current.mode,
      hoveredAnchor: null,
      lastSeen: Date.now(),
    });

    const handlePacket = (msg: Packet) => {
      if (closed) return;
      if (msg.type === "init" || msg.type === "peers") {
        if (msg.type === "init" && Array.isArray(msg.comments)) {
          // the server's list wins, with our unconfirmed writes on top. a write that changes
          // nothing was already saved, unless its target is missing: the list only holds the
          // newest comments, so the server may still have it.
          let next = msg.comments as CollabComment[];
          // A full snapshot may omit older replies with a different resolved state.
          const capped = next.length >= LIST_LIMIT;
          const movedInto = new Set<string>();
          const kept = pending.filter((m) => {
            const before = next;
            next = applyMutation(before, m.packet);
            const keep =
              next !== before ||
              !hasTarget(before, m.packet) ||
              (m.packet.type === "comment:resolve" && (capped || movedInto.has(m.packet.anchorId as string)));
            if (keep && m.packet.type === "comment:moved" && typeof m.packet.nextAnchorId === "string") {
              movedInto.add(m.packet.nextAnchorId);
            }
            return keep;
          });
          pending.splice(0, pending.length, ...kept);
          setComments(next);
          persistComments(storageKey, next);
        }
        if (!Array.isArray(msg.peers)) return;
        const next = peersFromList(msg.peers as CollabPeer[], selfId);
        setPeers(next);
        if (msg.type === "peers") {
          const activeIds = new Set<string>();
          for (const p of msg.peers as CollabPeer[]) {
            if (p?.id && p.id !== selfId) activeIds.add(p.id);
          }
          setTypingByAnchor((prev) => filterTyping(prev, (peerId) => activeIds.has(peerId)));
        }
      } else if (msg.type === "join" || msg.type === "hello") {
        const peer = msg.peer as CollabPeer | undefined;
        if (!peer || !peer.id || peer.id === selfId) return;
        setPeers((prev) => upsertPeer(prev, peer));
        if (msg.type === "join") bcRef.current?.postMessage({ type: "hello", peer: selfPeer() });
      } else if (msg.type === "leave" && typeof msg.peerId === "string") {
        const goneId = msg.peerId;
        setPeers((prev) => removePeer(prev, goneId));
        setTypingByAnchor((prev) => filterTyping(prev, (peerId) => peerId !== goneId));
      } else if (
        msg.type === "typing" &&
        typeof msg.anchorId === "string" &&
        typeof msg.peerId === "string" &&
        msg.peerId !== selfId
      ) {
        const { anchorId, peerId } = msg as { anchorId: string; peerId: string };
        setTypingByAnchor((prev) =>
          msg.typing
            ? startTyping(prev, anchorId, peerId, msg, colors)
            : filterTyping(prev, (pid, anchor) => pid !== peerId || anchor !== anchorId),
        );
      } else if (msg.type === "cursor" && typeof msg.peerId === "string" && msg.peerId !== selfId) {
        const peerId = msg.peerId;
        setPeers((prev) => moveCursor(prev, peerId, msg, colors));
      } else if (msg.type === "comment:created" && msg.comment) {
        const incoming = msg.comment as CollabComment;
        setTypingByAnchor((prev) =>
          filterTyping(prev, (_peerId, anchor) => anchor !== incoming.anchor_id),
        );
        updateComments((prev) => receiveComment(prev, incoming));
      } else if (
        msg.type === "comment:updated" &&
        typeof msg.id === "string" &&
        typeof msg.body === "string"
      ) {
        const { id, body } = msg as { id: string; body: string };
        updateComments((prev) => editComment(prev, id, body));
      } else if (
        msg.type === "comment:moved" &&
        typeof msg.anchorId === "string" &&
        typeof msg.nextAnchorId === "string"
      ) {
        const { anchorId, nextAnchorId } = msg as { anchorId: string; nextAnchorId: string };
        const excerpt = typeof msg.excerpt === "string" ? msg.excerpt : null;
        updateComments((prev) => moveThread(prev, anchorId, nextAnchorId, excerpt));
        latestRef.current.onThreadMoved(anchorId, nextAnchorId, excerpt);
      } else if (
        (msg.type === "comment:resolved" || msg.type === "comment:resolve") &&
        typeof msg.anchorId === "string"
      ) {
        const anchorId = msg.anchorId;
        const resolved = Boolean(msg.resolved);
        updateComments((prev) => setThreadResolved(prev, anchorId, resolved));
      }
    };

    if (!wsUrl && typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel(`${storagePrefix}:room:${pagePath}`);
      bcRef.current = bc;
      bc.onmessage = (event) => {
        if (event.data && typeof event.data === "object") {
          handlePacket(event.data as Packet);
        }
      };
      bc.postMessage({ type: "join", peer: selfPeer() });
    }

    let ready = false; // true once `init` arrived; an earlier write would be wiped by it.
    let attempts = 0;
    let retryTimer: number | undefined;
    let watchdog: number | undefined;

    const stopWatchdog = () => {
      window.clearTimeout(watchdog);
      watchdog = undefined;
    };

    const startWatchdog = () => {
      watchdog ??= window.setTimeout(() => {
        // the socket is dead or the server refused the write: reconnect for a fresh snapshot.
        const kept = pending.filter((m) => !m.sent || ++m.timeouts < MAX_WRITE_TIMEOUTS);
        if (kept.length < pending.length) {
          console.warn(`[icelab-collab] the server did not save ${pending.length - kept.length} comment change(s)`);
        }
        pending.splice(0, pending.length, ...kept);
        dropSocket();
      }, SERVER_TIMEOUT_MS);
    };

    const flush = () => {
      const ws = wsRef.current;
      if (ready && ws) {
        for (const m of pending) {
          if (m.sent) continue;
          ws.send(JSON.stringify(m.packet));
          m.sent = true;
        }
        if (pending.length > 0) startWatchdog();
        else stopWatchdog();
      }
      setPendingCount(pending.length);
    };

    const dropSocket = () => {
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
      ready = false;
      stopWatchdog();
      for (const m of pending) m.sent = false;
      setPendingCount(pending.length);
      setWsStatus("disconnected"); // until a retry succeeds
      window.clearTimeout(retryTimer);
      if (!navigator.onLine) return; // `online` reconnects
      const delay = Math.min(RECONNECT_MAX_MS, RECONNECT_BASE_MS * 2 ** attempts);
      attempts += 1;
      retryTimer = window.setTimeout(connect, delay * (0.5 + Math.random() / 2));
    };

    const connect = () => {
      window.clearTimeout(retryTimer);
      let ws: WebSocket;
      try {
        const base = wsUrl.replace(/\/+$/, "");
        ws = new WebSocket(`${base}/ws?path=${encodeURIComponent(pagePath)}`);
      } catch {
        // the URL itself is unusable, so retrying can't help.
        setWsStatus("disconnected");
        return;
      }
      wsRef.current = ws;
      startWatchdog();
      ws.onopen = () => {
        if (wsRef.current !== ws) return;
        ws.send(JSON.stringify({ type: "join", peer: profile() }));
      };
      ws.onmessage = (event) => {
        if (wsRef.current !== ws) return;
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data)) as Record<string, unknown>;
          handlePacket(msg);
        } catch {
          return; // ignore malformed frame
        }
        if (msg.type === "init") {
          ready = true;
          attempts = 0;
          setWsStatus("connected");
          stopWatchdog();
          flush();
          return;
        }
        const oldest = pending[0];
        if (!acknowledge(pending, msg)) return;
        // later saves must not postpone the retry of an earlier one that failed.
        if (pending[0] !== oldest) stopWatchdog();
        flush();
      };
      ws.onclose = () => {
        if (wsRef.current === ws) dropSocket();
      };
    };

    // a socket can look open long after the network is gone, so follow the browser's signal.
    const onOffline = () => {
      if (wsRef.current) dropSocket();
      else window.clearTimeout(retryTimer);
    };
    const onOnline = () => {
      attempts = 0;
      if (!wsRef.current) connect();
    };
    if (wsUrl) {
      enqueueRef.current = (packet) => {
        pending.push({ packet, sent: false, timeouts: 0 });
        flush();
      };
      window.addEventListener("offline", onOffline);
      window.addEventListener("online", onOnline);
      connect();
    }

    const pruneTimer = window.setInterval(() => {
      setPeers((prev) => prunePeers(prev, Date.now()));
    }, 10_000);

    const sendLeave = () => {
      bcRef.current?.postMessage({ type: "leave", peerId: selfId });
    };
    window.addEventListener("beforeunload", sendLeave);

    return () => {
      closed = true;
      window.clearInterval(pruneTimer);
      window.removeEventListener("beforeunload", sendLeave);
      sendLeave();
      bcRef.current?.close();
      bcRef.current = null;
      enqueueRef.current = null;
      window.removeEventListener("offline", onOffline);
      window.removeEventListener("online", onOnline);
      window.clearTimeout(retryTimer);
      stopWatchdog();
      for (const m of pending) m.sent = false;
      if (pending.length === 0) pendingRef.current.delete(pendingKey);
      const ws = wsRef.current;
      wsRef.current = null;
      ws?.close();
    };
  }, [pagePath, storageKey, storagePrefix, wsUrl, identity, selfColor, selfId, colors, updateComments]);

  // stream pointer coordinates
  useEffect(() => {
    function onPointerMove(e: PointerEvent) {
      const now = performance.now();
      if (!cursorDue(lastCursorSentRef.current, now)) return;
      lastCursorSentRef.current = now;

      broadcastPacket({
        type: "cursor",
        peerId: selfId,
        ...selfProfile(latestRef.current.displayName, selfColor, identity),
        x: e.clientX / Math.max(1, window.innerWidth),
        y: e.clientY + window.scrollY,
        mode: latestRef.current.mode,
        hoveredAnchor: hoveredRef.current?.dataset.icelabAnchor ?? null,
      });
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [broadcastPacket, hoveredRef, identity, selfColor, selfId]);

  // expire remote typing indicators if a peer stops sending heartbeats
  useEffect(() => {
    if (Object.keys(typingByAnchor).length === 0) return;
    const timer = window.setInterval(() => {
      setTypingByAnchor((prev) => pruneTyping(prev, Date.now()));
    }, 1_000);
    return () => window.clearInterval(timer);
  }, [typingByAnchor]);

  const sendTyping = useCallback(
    (anchorId: string, typing: boolean) => {
      broadcastPacket({
        type: "typing",
        peerId: selfId,
        name: latestRef.current.displayName,
        color: selfColor,
        anchorId,
        typing,
      });
      lastTypingSentRef.current = typing ? { anchorId, at: Date.now() } : null;
    },
    [broadcastPacket, selfColor, selfId],
  );

  const stopTyping = useCallback(
    (anchorId: string) => {
      if (lastTypingSentRef.current?.anchorId === anchorId) sendTyping(anchorId, false);
    },
    [sendTyping],
  );

  const clearIdleTimer = useCallback(() => {
    if (typingIdleTimerRef.current === null) return;
    window.clearTimeout(typingIdleTimerRef.current);
    typingIdleTimerRef.current = null;
  }, []);

  // clear our own typing signal if the user closes or switches threads
  useEffect(() => {
    const prevAnchor = lastTypingSentRef.current?.anchorId;
    if (prevAnchor && prevAnchor !== activeAnchorId) {
      stopTyping(prevAnchor);
      clearIdleTimer();
    }
  }, [activeAnchorId, clearIdleTimer, stopTyping]);

  /** Tells the room we are typing in the open thread, or have stopped. Going idle also stops it. */
  const emitTyping = useCallback(
    (isTyping: boolean) => {
      if (!activeAnchorId || !selfId) return;
      clearIdleTimer();
      if (!isTyping) {
        stopTyping(activeAnchorId);
        return;
      }
      if (typingDue(lastTypingSentRef.current, activeAnchorId, Date.now())) {
        sendTyping(activeAnchorId, true);
      }
      typingIdleTimerRef.current = window.setTimeout(() => {
        typingIdleTimerRef.current = null;
        stopTyping(activeAnchorId);
      }, 2_500);
    },
    [activeAnchorId, clearIdleTimer, selfId, sendTyping, stopTyping],
  );

  return { wsStatus, pendingCount, comments, updateComments, peers, typingByAnchor, broadcastPacket, emitTyping };
}
