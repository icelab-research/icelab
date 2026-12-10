import { Fragment, useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  IconBold,
  IconCheck,
  IconCheckCircle,
  IconCode,
  IconCommentPlus,
  IconEye,
  IconEyeOff,
  IconItalic,
  IconMessages,
  IconPlus,
  IconPointer,
  IconRotateCcw,
  IconSend,
  IconStrike,
  IconX,
} from "./icons";
import type { CollabComment, CollabPeer, CollabToolbarProps, CollabUser } from "./types";

interface ActiveTarget {
  anchorId: string;
  excerpt: string;
  pinLeft: number;
  pinTop: number;
  cardLeft: number;
  cardTop: number;
}

const DEFAULT_HIGHLIGHT_SELECTOR =
  'figure, pre, [role="tabpanel"], [role="tablist"], table, blockquote, h1, h2, h3, p, li, .not-prose > div, nav a';

const DEFAULT_COLORS = [
  "#0070f3",
  "#e11d48",
  "#8b5cf6",
  "#10b981",
  "#f59e0b",
  "#06b6d4",
  "#ec4899",
  "#6366f1",
];

function normalizePath(pathname: string) {
  return pathname.replace(/\/+$/, "") || "/";
}

function hashColor(seed: string, palette: string[]) {
  let h = 0;
  for (let i = 0; i < seed.length; i += 1) {
    h = (h * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return palette[h % palette.length] ?? "#0070f3";
}

function getInitials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return "V";
  const first = parts[0] ?? "V";
  if (parts.length === 1) return first.slice(0, 2).toUpperCase();
  const last = parts[parts.length - 1] ?? first;
  return `${first[0] ?? ""}${last[0] ?? ""}`.toUpperCase();
}

function formatTime(iso: string) {
  try {
    const diffMs = Date.now() - new Date(iso).getTime();
    const mins = Math.max(0, Math.floor(diffMs / 60000));
    if (mins < 1) return "just now";
    if (mins < 60) return `${mins}m ago`;
    const hrs = Math.floor(mins / 60);
    if (hrs < 24) return `${hrs}h ago`;
    return new Date(iso).toLocaleDateString(undefined, { month: "short", day: "numeric" });
  } catch {
    return "";
  }
}

function renderFormattedBody(text: string) {
  const tokens = text.split(/(\*\*[^*]+\*\*|\*[^*]+\*|~~[^~]+~~|`[^`]+`)/g);
  return tokens.map((tok, i) => {
    if (tok.startsWith("**") && tok.endsWith("**") && tok.length > 4) {
      return (
        <strong key={i} style={{ fontWeight: 600, color: "#ffffff" }}>
          {tok.slice(2, -2)}
        </strong>
      );
    }
    if (tok.startsWith("*") && tok.endsWith("*") && tok.length > 2) {
      return (
        <em key={i} style={{ fontStyle: "italic", color: "#e4e4e7" }}>
          {tok.slice(1, -1)}
        </em>
      );
    }
    if (tok.startsWith("~~") && tok.endsWith("~~") && tok.length > 4) {
      return (
        <del key={i} style={{ textDecoration: "line-through", opacity: 0.75 }}>
          {tok.slice(2, -2)}
        </del>
      );
    }
    if (tok.startsWith("`") && tok.endsWith("`") && tok.length > 2) {
      return (
        <code key={i} className="ilc-inline-code">
          {tok.slice(1, -1)}
        </code>
      );
    }
    return <Fragment key={i}>{tok}</Fragment>;
  });
}

function parseXyAnchor(anchorId: string): { xRatio: number; docY: number } | null {
  if (!anchorId.startsWith("xy:")) return null;
  const parts = anchorId.split(":");
  if (parts.length !== 3) return null;
  const xRatio = Number(parts[1]);
  const docY = Number(parts[2]);
  if (!Number.isFinite(xRatio) || !Number.isFinite(docY)) return null;
  return { xRatio, docY };
}

function indexLegacyBlocks(): Map<string, HTMLElement> {
  const map = new Map<string, HTMLElement>();
  const root = document.querySelector("#nd-page .prose, main, article") ?? document.body;
  if (!root) return map;

  let currentHeading = "top";
  let idx = 0;
  const nodes = root.querySelectorAll<HTMLElement>("h2, h3, p, pre, table, blockquote, figure");
  nodes.forEach((el) => {
    if (el.closest("[data-icelab-collab]")) return;
    if (el.tagName === "P" && el.closest("blockquote, table, figure")) return;
    if (el.tagName === "PRE" && el.closest("figure")) return;
    if ((el.tagName === "H2" || el.tagName === "H3") && el.id) {
      currentHeading = el.id;
      idx = 0;
    }
    const anchorId = `${currentHeading}:${el.tagName.toLowerCase()}:${idx}`;
    idx += 1;
    el.dataset.icelabAnchor = anchorId;
    map.set(anchorId, el);
  });
  return map;
}

function resolvePinDocPoint(
  anchorId: string,
  blocks: Map<string, HTMLElement>,
): { docX: number; docY: number } | null {
  const xy = parseXyAnchor(anchorId);
  if (xy) {
    return {
      docX: Math.max(16, Math.min(xy.xRatio * window.innerWidth, window.innerWidth - 28)),
      docY: Math.max(16, xy.docY),
    };
  }
  const el = blocks.get(anchorId);
  if (!el) return null;
  const rect = el.getBoundingClientRect();
  return {
    docX: Math.min(rect.right + window.scrollX + 10, window.innerWidth - 28),
    docY: rect.top + window.scrollY + 12,
  };
}

function computeAnchoredLayout(pinClientX: number, pinClientY: number) {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  const cardW = Math.min(360, vw - 32);
  const pinLeft = Math.max(12, Math.min(pinClientX - 12, vw - 40));
  const pinTop = Math.max(64, Math.min(pinClientY - 12, vh - 96));

  if (vw < 640) {
    return {
      pinLeft,
      pinTop,
      cardLeft: 16,
      cardTop: Math.max(72, Math.min(pinTop + 36, vh - 260)),
    };
  }

  const spaceRight = vw - (pinLeft + 44);
  const flipLeft = spaceRight < cardW + 16 && pinLeft > cardW + 24;
  const cardLeft = flipLeft
    ? Math.max(16, pinLeft - cardW - 14)
    : Math.min(pinLeft + 44, vw - cardW - 16);
  const cardTop = Math.max(68, Math.min(pinTop - 4, vh - 280));
  return { pinLeft, pinTop, cardLeft, cardTop };
}

export function CollabToolbar({
  room,
  wsUrl = "",
  user,
  brandBadge = "ICE LAB",
  highlightSelector = DEFAULT_HIGHLIGHT_SELECTOR,
  colors = DEFAULT_COLORS,
  storagePrefix = "icelab-collab",
}: CollabToolbarProps) {
  const [mounted, setMounted] = useState(false);
  const [fallbackPath, setFallbackPath] = useState("/");
  const pagePath = useMemo(
    () => normalizePath(room ?? fallbackPath),
    [room, fallbackPath],
  );
  const storageKey = `${storagePrefix}:comments:${pagePath}`;
  const prefsKey = `${storagePrefix}:prefs`;

  const [selfId, setSelfId] = useState("");
  const selfIdRef = useRef("");
  const [selfColor, setSelfColor] = useState(colors[0] ?? "#0070f3");
  const [identity, setIdentity] = useState<CollabUser | null>(
    user && typeof user !== "function" ? user : null,
  );

  const [mode, setMode] = useState<"select" | "comment">("select");
  const [comments, setComments] = useState<CollabComment[]>([]);
  const [peers, setPeers] = useState<Record<string, CollabPeer>>({});

  const [showComments, setShowComments] = useState(true);
  const [showLiveCursors, setShowLiveCursors] = useState(true);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);

  const [activeTarget, setActiveTarget] = useState<ActiveTarget | null>(null);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [drawerTab, setDrawerTab] = useState<"open" | "resolved">("open");
  const [fmtOpen, setFmtOpen] = useState(false);
  const [draft, setDraft] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [pinPositions, setPinPositions] = useState<
    Array<{ anchorId: string; count: number; color: string; top: number; left: number }>
  >([]);

  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const hoveredRef = useRef<HTMLElement | null>(null);
  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const lastCursorSentRef = useRef(0);
  const modeRef = useRef(mode);
  modeRef.current = mode;

  const displayName = identity?.name || (selfId ? `Visitor ${selfId.slice(0, 3)}` : "Visitor");
  const displayNameRef = useRef(displayName);
  displayNameRef.current = displayName;

  // client-only bootstrap (zero SSR hydration mismatch)
  useEffect(() => {
    setFallbackPath(window.location.pathname || "/");
    const id = crypto.randomUUID().slice(0, 8);
    selfIdRef.current = id;
    setSelfId(id);
    const color = hashColor(id, colors);
    setSelfColor(color);
    document.documentElement.style.setProperty("--ilc-accent", color);

    try {
      const rawPrefs = window.localStorage.getItem(prefsKey);
      if (rawPrefs) {
        const parsed = JSON.parse(rawPrefs) as {
          showComments?: boolean;
          showLiveCursors?: boolean;
        };
        if (typeof parsed.showComments === "boolean") setShowComments(parsed.showComments);
        if (typeof parsed.showLiveCursors === "boolean") setShowLiveCursors(parsed.showLiveCursors);
      }
    } catch {
      // ignore storage errors
    }

    setMounted(true);
  }, [colors, prefsKey]);

  useEffect(() => {
    if (!mounted) return;
    try {
      window.localStorage.setItem(prefsKey, JSON.stringify({ showComments, showLiveCursors }));
    } catch {
      // ignore
    }
  }, [mounted, prefsKey, showComments, showLiveCursors]);

  // resolve signed-in user identity (static object or async resolver)
  useEffect(() => {
    if (!user) {
      setIdentity(null);
      return;
    }
    if (typeof user !== "function") {
      setIdentity(user);
      const color = hashColor(user.id || user.name, colors);
      setSelfColor(color);
      document.documentElement.style.setProperty("--ilc-accent", color);
      return;
    }
    let cancelled = false;
    user()
      .then((resolved) => {
        if (cancelled || !resolved) return;
        setIdentity(resolved);
        const color = hashColor(resolved.id || resolved.name, colors);
        setSelfColor(color);
        document.documentElement.style.setProperty("--ilc-accent", color);
      })
      .catch(() => {
        // guest visitor fallback
      });
    return () => {
      cancelled = true;
    };
  }, [user, colors]);

  const broadcastPacket = useCallback((packet: Record<string, unknown>) => {
    const ws = wsRef.current;
    if (ws && ws.readyState === WebSocket.OPEN) {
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

  // connect multiplayer room (Cloudflare DO WebSocket + multi-tab BroadcastChannel)
  useEffect(() => {
    if (!selfId) return;
    let closed = false;
    setActiveTarget(null);
    setDrawerOpen(false);
    setViewMenuOpen(false);
    setPeers({});

    try {
      const saved = window.localStorage.getItem(storageKey);
      if (saved) setComments(JSON.parse(saved) as CollabComment[]);
      else setComments([]);
    } catch {
      setComments([]);
    }

    const myId = selfId;

    const handlePacket = (msg: Record<string, unknown>) => {
      if (closed) return;
      if (msg.type === "init") {
        if (Array.isArray(msg.comments)) {
          setComments(msg.comments as CollabComment[]);
        }
        if (Array.isArray(msg.peers)) {
          const next: Record<string, CollabPeer> = {};
          for (const p of msg.peers as CollabPeer[]) {
            if (p.id && p.id !== myId) next[p.id] = { ...p, lastSeen: Date.now() };
          }
          setPeers(next);
        }
      } else if (msg.type === "peers" && Array.isArray(msg.peers)) {
        const next: Record<string, CollabPeer> = {};
        for (const p of msg.peers as CollabPeer[]) {
          if (p.id && p.id !== myId) next[p.id] = { ...p, lastSeen: Date.now() };
        }
        setPeers(next);
      } else if (msg.type === "join" || msg.type === "hello") {
        const peer = msg.peer as CollabPeer | undefined;
        if (!peer || !peer.id || peer.id === myId) return;
        setPeers((prev) => ({
          ...prev,
          [peer.id]: { ...prev[peer.id], ...peer, lastSeen: Date.now() },
        }));
        if (msg.type === "join" && bcRef.current) {
          bcRef.current.postMessage({
            type: "hello",
            peer: {
              id: myId,
              name: displayNameRef.current,
              avatar: identity?.avatar ?? null,
              color: selfColor,
              isVerified: Boolean(identity?.verified ?? identity),
              x: null,
              y: null,
              mode: modeRef.current,
              hoveredAnchor: null,
              lastSeen: Date.now(),
            },
          });
        }
      } else if (msg.type === "leave" && typeof msg.peerId === "string") {
        const goneId = msg.peerId;
        setPeers((prev) => {
          if (!prev[goneId]) return prev;
          const copy = { ...prev };
          delete copy[goneId];
          return copy;
        });
      } else if (msg.type === "cursor" && typeof msg.peerId === "string" && msg.peerId !== myId) {
        const peerId = msg.peerId;
        setPeers((prev) => ({
          ...prev,
          [peerId]: {
            id: peerId,
            name: (typeof msg.name === "string" && msg.name) || prev[peerId]?.name || "Visitor",
            avatar: (msg.avatar as string | null | undefined) ?? prev[peerId]?.avatar ?? null,
            color:
              (typeof msg.color === "string" && msg.color) ||
              prev[peerId]?.color ||
              hashColor(peerId, colors),
            isVerified: Boolean(msg.isVerified ?? prev[peerId]?.isVerified),
            x: typeof msg.x === "number" ? msg.x : null,
            y: typeof msg.y === "number" ? msg.y : null,
            mode: msg.mode === "comment" ? "comment" : "select",
            hoveredAnchor: typeof msg.hoveredAnchor === "string" ? msg.hoveredAnchor : null,
            lastSeen: Date.now(),
          },
        }));
      } else if (msg.type === "comment:created" && msg.comment) {
        const incoming = msg.comment as CollabComment;
        setComments((prev) => {
          if (prev.some((c) => c.id === incoming.id)) return prev;
          const next = [...prev, incoming];
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      } else if (
        (msg.type === "comment:resolved" || msg.type === "comment:resolve") &&
        typeof msg.anchorId === "string"
      ) {
        const targetAnchor = msg.anchorId;
        const nextResolved = Boolean(msg.resolved);
        setComments((prev) => {
          const next = prev.map((c) =>
            c.anchor_id === targetAnchor ? { ...c, resolved: nextResolved } : c,
          );
          try {
            window.localStorage.setItem(storageKey, JSON.stringify(next));
          } catch {
            // ignore
          }
          return next;
        });
      }
    };

    if (typeof BroadcastChannel !== "undefined") {
      const bc = new BroadcastChannel(`${storagePrefix}:room:${pagePath}`);
      bcRef.current = bc;
      bc.onmessage = (event) => {
        if (event.data && typeof event.data === "object") {
          handlePacket(event.data as Record<string, unknown>);
        }
      };
      bc.postMessage({
        type: "join",
        peer: {
          id: myId,
          name: displayNameRef.current,
          avatar: identity?.avatar ?? null,
          color: selfColor,
          isVerified: Boolean(identity?.verified ?? identity),
          x: null,
          y: null,
          mode: modeRef.current,
          hoveredAnchor: null,
          lastSeen: Date.now(),
        },
      });
    }

    if (wsUrl) {
      try {
        const base = wsUrl.replace(/\/+$/, "");
        const ws = new WebSocket(`${base}/ws?path=${encodeURIComponent(pagePath)}`);
        wsRef.current = ws;
        ws.onopen = () => {
          if (closed) return;
          ws.send(
            JSON.stringify({
              type: "join",
              peer: {
                id: myId,
                name: displayNameRef.current,
                avatar: identity?.avatar ?? null,
                color: selfColor,
                isVerified: Boolean(identity?.verified ?? identity),
              },
            }),
          );
        };
        ws.onmessage = (event) => {
          try {
            handlePacket(JSON.parse(String(event.data)) as Record<string, unknown>);
          } catch {
            // ignore malformed frame
          }
        };
      } catch {
        // BroadcastChannel remains active
      }
    }

    const pruneTimer = window.setInterval(() => {
      const cutoff = Date.now() - 20000;
      setPeers((prev) => {
        let changed = false;
        const next: Record<string, CollabPeer> = {};
        for (const [k, v] of Object.entries(prev)) {
          if (v.lastSeen >= cutoff) next[k] = v;
          else changed = true;
        }
        return changed ? next : prev;
      });
    }, 10000);

    const onUnload = () => {
      bcRef.current?.postMessage({ type: "leave", peerId: myId });
    };
    window.addEventListener("beforeunload", onUnload);

    return () => {
      closed = true;
      window.clearInterval(pruneTimer);
      window.removeEventListener("beforeunload", onUnload);
      bcRef.current?.postMessage({ type: "leave", peerId: myId });
      bcRef.current?.close();
      bcRef.current = null;
      wsRef.current?.close();
      wsRef.current = null;
    };
  }, [pagePath, storageKey, storagePrefix, wsUrl, identity, selfColor, selfId, colors]);

  // stream pointer coordinates (~30fps)
  useEffect(() => {
    function onPointerMove(e: PointerEvent) {
      const now = performance.now();
      if (now - lastCursorSentRef.current < 33) return;
      lastCursorSentRef.current = now;

      broadcastPacket({
        type: "cursor",
        peerId: selfIdRef.current,
        name: displayNameRef.current,
        avatar: identity?.avatar ?? null,
        color: selfColor,
        isVerified: Boolean(identity?.verified ?? identity),
        x: e.clientX / Math.max(1, window.innerWidth),
        y: e.clientY + window.scrollY,
        mode: modeRef.current,
        hoveredAnchor: hoveredRef.current?.dataset.icelabAnchor ?? null,
      });
    }
    window.addEventListener("pointermove", onPointerMove, { passive: true });
    return () => window.removeEventListener("pointermove", onPointerMove);
  }, [broadcastPacket, identity, selfColor]);

  const openComments = useMemo(() => comments.filter((c) => !c.resolved), [comments]);
  const resolvedComments = useMemo(() => comments.filter((c) => Boolean(c.resolved)), [comments]);

  const recomputePins = useCallback(() => {
    const blocks = indexLegacyBlocks();
    const grouped = new Map<string, CollabComment[]>();
    for (const c of openComments) {
      const list = grouped.get(c.anchor_id) ?? [];
      list.push(c);
      grouped.set(c.anchor_id, list);
    }
    const next: Array<{ anchorId: string; count: number; color: string; top: number; left: number }> =
      [];
    grouped.forEach((list, anchorId) => {
      const pt = resolvePinDocPoint(anchorId, blocks);
      if (!pt) return;
      const first = list[0];
      if (!first) return;
      next.push({
        anchorId,
        count: list.length,
        color: first.author_color || hashColor(first.author_name, colors),
        top: Math.max(8, pt.docY - 12),
        left: Math.max(8, pt.docX - 12),
      });
    });
    setPinPositions(next);
  }, [openComments, colors]);

  useEffect(() => {
    recomputePins();
    const onResize = () => {
      recomputePins();
      setActiveTarget((prev) => {
        if (!prev) return null;
        const blocks = indexLegacyBlocks();
        const pt = resolvePinDocPoint(prev.anchorId, blocks);
        const clientX = pt ? pt.docX - window.scrollX : prev.pinLeft + 12;
        const clientY = pt ? pt.docY - window.scrollY : prev.pinTop + 12;
        return { ...prev, ...computeAnchoredLayout(clientX, clientY) };
      });
    };
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, [recomputePins, pagePath]);

  useEffect(() => {
    document.documentElement.dataset.icelabCommentMode = mode === "comment" ? "true" : "false";
    if (mode !== "comment" && hoveredRef.current) {
      delete hoveredRef.current.dataset.icelabCommentHover;
      hoveredRef.current = null;
    }
    return () => {
      document.documentElement.dataset.icelabCommentMode = "false";
      if (hoveredRef.current) {
        delete hoveredRef.current.dataset.icelabCommentHover;
        hoveredRef.current = null;
      }
    };
  }, [mode]);

  // keyboard shortcuts: V = Select, C = Comment, H = toggle visibility, Escape = close & Select
  useEffect(() => {
    function onKeyDown(e: KeyboardEvent) {
      const target = e.target as HTMLElement | null;
      const tag = target?.tagName;
      const editable = tag === "INPUT" || tag === "TEXTAREA" || Boolean(target?.isContentEditable);
      if (e.key === "Escape") {
        setMode("select");
        setActiveTarget(null);
        setDrawerOpen(false);
        setViewMenuOpen(false);
        setFmtOpen(false);
        return;
      }
      if (editable || e.metaKey || e.ctrlKey || e.altKey) return;
      const k = e.key.toLowerCase();
      if (k === "v") {
        e.preventDefault();
        setMode("select");
      } else if (k === "c") {
        e.preventDefault();
        setMode((prev) => (prev === "comment" ? "select" : "comment"));
      } else if (k === "h") {
        e.preventDefault();
        setShowComments((prev) => {
          const next = !prev;
          setShowLiveCursors(next);
          if (!next) setActiveTarget(null);
          return next;
        });
      }
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  // hover + click ANYWHERE on the page in comment mode
  useEffect(() => {
    if (mode !== "comment") return;

    function findHighlightTarget(target: EventTarget | null): HTMLElement | null {
      if (!(target instanceof Element)) return null;
      if (target.closest("[data-icelab-collab]")) return null;
      return target.closest<HTMLElement>(highlightSelector);
    }

    function onMouseMove(e: MouseEvent) {
      const el = findHighlightTarget(e.target);
      if (hoveredRef.current && hoveredRef.current !== el) {
        delete hoveredRef.current.dataset.icelabCommentHover;
      }
      if (el) {
        el.dataset.icelabCommentHover = "true";
        hoveredRef.current = el;
      } else {
        hoveredRef.current = null;
      }
    }

    function onClick(e: MouseEvent) {
      if (e.target instanceof Element && e.target.closest("[data-icelab-collab]")) return;
      e.preventDefault();
      e.stopPropagation();

      const xRatio = Math.max(0, Math.min(1, e.clientX / Math.max(1, window.innerWidth)));
      const docY = Math.max(0, Math.round(e.clientY + window.scrollY));
      const anchorId = `xy:${xRatio.toFixed(4)}:${docY}`;

      const el = findHighlightTarget(e.target);
      const rawText = el ? (el.innerText || "").replace(/\s+/g, " ").trim() : "";
      const excerpt = rawText ? rawText.slice(0, 110) : "Page note";
      const layout = computeAnchoredLayout(e.clientX, e.clientY);

      setShowComments(true);
      setActiveTarget({ anchorId, excerpt, ...layout });
      setDrawerOpen(false);
      setViewMenuOpen(false);
      setFmtOpen(false);
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    }

    document.addEventListener("mousemove", onMouseMove);
    document.addEventListener("click", onClick, true);
    return () => {
      document.removeEventListener("mousemove", onMouseMove);
      document.removeEventListener("click", onClick, true);
    };
  }, [mode, highlightSelector]);

  const activeThread = useMemo(
    () => (activeTarget ? comments.filter((c) => c.anchor_id === activeTarget.anchorId) : []),
    [activeTarget, comments],
  );
  const activeThreadResolved = activeThread.length > 0 && activeThread.every((c) => c.resolved);

  const peerList = useMemo(() => Object.values(peers), [peers]);
  const activeCount = peerList.length + 1;

  function applyFormat(wrapper: string) {
    const el = textareaRef.current;
    if (!el) return;
    const start = el.selectionStart ?? draft.length;
    const end = el.selectionEnd ?? draft.length;
    const selected = draft.slice(start, end) || "text";
    const next = `${draft.slice(0, start)}${wrapper}${selected}${wrapper}${draft.slice(end)}`;
    setDraft(next);
    window.requestAnimationFrame(() => {
      el.focus();
      el.setSelectionRange(start + wrapper.length, start + wrapper.length + selected.length);
    });
  }

  async function handleSubmit() {
    if (!activeTarget || !draft.trim() || submitting) return;
    setSubmitting(true);

    const newComment: CollabComment = {
      id: crypto.randomUUID(),
      page_path: pagePath,
      anchor_id: activeTarget.anchorId,
      excerpt: activeTarget.excerpt,
      author_name: identity?.name || "Visitor",
      author_avatar: identity?.avatar ?? null,
      author_color: selfColor,
      is_verified: Boolean(identity?.verified ?? identity),
      resolved: false,
      body: draft.trim(),
      created_at: new Date().toISOString(),
    };

    setComments((prev) => {
      const reopened = prev.map((c) =>
        c.anchor_id === activeTarget.anchorId && c.resolved ? { ...c, resolved: false } : c,
      );
      const next = [...reopened, newComment];
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    broadcastPacket({ type: "comment:created", comment: newComment });
    if (activeThreadResolved) {
      broadcastPacket({ type: "comment:resolve", anchorId: activeTarget.anchorId, resolved: false });
    }

    setDraft("");
    setFmtOpen(false);
    setSubmitting(false);
  }

  function handleResolveToggle(anchorId: string, nextResolved: boolean) {
    setComments((prev) => {
      const next = prev.map((c) =>
        c.anchor_id === anchorId ? { ...c, resolved: nextResolved } : c,
      );
      try {
        window.localStorage.setItem(storageKey, JSON.stringify(next));
      } catch {
        // ignore
      }
      return next;
    });
    broadcastPacket({ type: "comment:resolve", anchorId, resolved: nextResolved });
    if (nextResolved && activeTarget?.anchorId === anchorId) {
      setActiveTarget(null);
      setFmtOpen(false);
    }
  }

  function openPin(anchorId: string) {
    const blocks = indexLegacyBlocks();
    const pt = resolvePinDocPoint(anchorId, blocks);
    if (!pt) return;

    const targetScroll = Math.max(0, pt.docY - window.innerHeight * 0.35);
    const needsScroll = Math.abs(window.scrollY - targetScroll) > 120;
    if (needsScroll) {
      window.scrollTo({ top: targetScroll, behavior: "smooth" });
    }

    const place = () => {
      const refreshedBlocks = indexLegacyBlocks();
      const freshPt = resolvePinDocPoint(anchorId, refreshedBlocks) ?? pt;
      const clientX = freshPt.docX - window.scrollX;
      const clientY = freshPt.docY - window.scrollY;
      const first = comments.find((c) => c.anchor_id === anchorId);
      const layout = computeAnchoredLayout(clientX, clientY);
      setActiveTarget({
        anchorId,
        excerpt: first?.excerpt || "Page note",
        ...layout,
      });
      setDrawerOpen(false);
      setViewMenuOpen(false);
      window.setTimeout(() => textareaRef.current?.focus(), 40);
    };

    if (needsScroll) window.setTimeout(place, 240);
    else place();
  }

  if (!mounted) return null;

  const firstActive = activeThread[0];
  const activePinColor = firstActive?.author_color || selfColor;
  const activePinAvatar = firstActive?.author_avatar ?? identity?.avatar ?? null;
  const activePinName = firstActive?.author_name || displayName;
  const hiddenAnything = !showComments || !showLiveCursors;
  const drawerList = drawerTab === "open" ? openComments : resolvedComments;

  return (
    <>
      {showLiveCursors
        ? peerList.map((peer) => {
            if (peer.x === null || peer.y === null) return null;
            const px = Math.round(peer.x * window.innerWidth);
            const py = Math.round(peer.y);
            return (
              <div
                key={peer.id}
                data-icelab-collab="true"
                aria-hidden="true"
                className="ilc-cursor"
                style={{ transform: `translate3d(${px}px, ${py}px, 0)` }}
              >
                <svg width="18" height="18" viewBox="0 0 18 18" fill="none" className="ilc-cursor-arrow">
                  <path
                    d="M2 2L15 7.5L9.2 9.4L7.2 15.2L2 2Z"
                    fill={peer.color}
                    stroke="#ffffff"
                    strokeWidth="1.4"
                    strokeLinejoin="round"
                  />
                </svg>
                <div className="ilc-cursor-tag" style={{ backgroundColor: peer.color }}>
                  <span>{peer.name}</span>
                  {peer.mode === "comment" ? <span style={{ opacity: 0.8 }}>· commenting</span> : null}
                </div>
              </div>
            );
          })
        : null}

      {showComments
        ? pinPositions
            .filter((pin) => pin.anchorId !== activeTarget?.anchorId)
            .map((pin) => (
              <button
                key={pin.anchorId}
                type="button"
                data-icelab-collab="true"
                onClick={() => openPin(pin.anchorId)}
                style={{ top: pin.top, left: pin.left, backgroundColor: pin.color }}
                aria-label={`View ${pin.count} comment${pin.count === 1 ? "" : "s"} on this section`}
                className="ilc-pin"
              >
                {pin.count}
              </button>
            ))
        : null}

      {activeTarget ? (
        <div
          data-icelab-collab="true"
          className="ilc-active-pin"
          style={{ top: activeTarget.pinTop, left: activeTarget.pinLeft }}
        >
          <span className="ilc-active-pin-badge" style={{ backgroundColor: activePinColor }}>
            {activeThread.length > 0 ? activeThread.length : <IconPlus size={14} />}
          </span>
          <span className="ilc-active-pin-avatar" style={{ borderColor: activePinColor }}>
            {activePinAvatar ? (
              <img src={activePinAvatar} alt="" className="ilc-avatar-img" />
            ) : (
              getInitials(activePinName)
            )}
          </span>
        </div>
      ) : null}

      {activeTarget ? (
        <div
          data-icelab-collab="true"
          role="dialog"
          aria-label="Section comments"
          className="ilc-composer-wrap"
          style={{ top: activeTarget.cardTop, left: activeTarget.cardLeft }}
        >
          <div className="ilc-card">
            {activeThread.length > 0 ? (
              <div className="ilc-card-header">
                <span className="ilc-excerpt">{activeTarget.excerpt || "Page note"}</span>
                <div className="ilc-header-actions">
                  <button
                    type="button"
                    className="ilc-resolve-btn"
                    onClick={() =>
                      handleResolveToggle(activeTarget.anchorId, !activeThreadResolved)
                    }
                    title={activeThreadResolved ? "Reopen thread" : "Mark as resolved"}
                  >
                    {activeThreadResolved ? (
                      <>
                        <IconRotateCcw size={12} />
                        <span>Reopen</span>
                      </>
                    ) : (
                      <>
                        <IconCheckCircle size={14} color="#10b981" />
                        <span>Resolve</span>
                      </>
                    )}
                  </button>
                  <button
                    type="button"
                    className="ilc-icon-btn"
                    onClick={() => {
                      setActiveTarget(null);
                      setFmtOpen(false);
                    }}
                    aria-label="Close comments"
                  >
                    <IconX size={14} />
                  </button>
                </div>
              </div>
            ) : null}

            {activeThread.length > 0 ? (
              <div className="ilc-thread-list">
                {activeThread.map((item) => (
                  <div key={item.id} className="ilc-thread-item">
                    <div className="ilc-author-row">
                      <span
                        className="ilc-mini-avatar"
                        style={{ borderColor: item.author_color || "#0070f3" }}
                      >
                        {item.author_avatar ? (
                          <img src={item.author_avatar} alt="" className="ilc-avatar-img" />
                        ) : (
                          getInitials(item.author_name)
                        )}
                      </span>
                      <span className="ilc-author-name">{item.author_name}</span>
                      {item.is_verified && brandBadge ? (
                        <span className="ilc-brand-pill">{brandBadge}</span>
                      ) : null}
                      <span className="ilc-time">{formatTime(item.created_at)}</span>
                    </div>
                    <p className="ilc-comment-body">{renderFormattedBody(item.body)}</p>
                  </div>
                ))}
              </div>
            ) : null}

            <div className="ilc-composer-body">
              {activeThread.length === 0 ? (
                <button
                  type="button"
                  className="ilc-icon-btn ilc-close-corner"
                  onClick={() => {
                    setActiveTarget(null);
                    setFmtOpen(false);
                  }}
                  aria-label="Close comments"
                >
                  <IconX size={14} />
                </button>
              ) : null}

              <textarea
                ref={textareaRef}
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                    e.preventDefault();
                    void handleSubmit();
                    return;
                  }
                  if (e.metaKey || e.ctrlKey) {
                    const k = e.key.toLowerCase();
                    if (k === "b") {
                      e.preventDefault();
                      applyFormat("**");
                    } else if (k === "i") {
                      e.preventDefault();
                      applyFormat("*");
                    } else if (k === "e") {
                      e.preventDefault();
                      applyFormat("`");
                    }
                  }
                }}
                rows={2}
                maxLength={2000}
                placeholder={activeThread.length > 0 ? "Reply to thread…" : "Start a new thread…"}
                className="ilc-textarea"
              />

              <div className="ilc-composer-footer">
                <button
                  type="button"
                  className="ilc-aa-btn"
                  data-active={fmtOpen ? "true" : "false"}
                  onClick={() => setFmtOpen((o) => !o)}
                  aria-expanded={fmtOpen}
                  aria-label="Toggle text formatting"
                >
                  Aa
                </button>
                <button
                  type="button"
                  className="ilc-send-btn"
                  disabled={!draft.trim() || submitting}
                  onClick={() => void handleSubmit()}
                  aria-label="Post comment"
                  title="Send (Enter)"
                >
                  <IconSend size={14} />
                </button>
              </div>
            </div>
          </div>

          {fmtOpen ? (
            <div className="ilc-fmt-bar">
              <button
                type="button"
                className="ilc-fmt-btn"
                onClick={() => applyFormat("**")}
                aria-label="Bold"
                title="Bold (⌘B)"
              >
                <IconBold size={14} />
              </button>
              <button
                type="button"
                className="ilc-fmt-btn"
                onClick={() => applyFormat("*")}
                aria-label="Italic"
                title="Italic (⌘I)"
              >
                <IconItalic size={14} />
              </button>
              <button
                type="button"
                className="ilc-fmt-btn"
                onClick={() => applyFormat("~~")}
                aria-label="Strikethrough"
                title="Strikethrough"
              >
                <IconStrike size={14} />
              </button>
              <span className="ilc-fmt-sep" aria-hidden="true" />
              <button
                type="button"
                className="ilc-fmt-btn"
                onClick={() => applyFormat("`")}
                aria-label="Inline code"
                title="Inline code (⌘E)"
              >
                <IconCode size={14} />
              </button>
            </div>
          ) : null}
        </div>
      ) : null}

      {viewMenuOpen ? (
        <div
          data-icelab-collab="true"
          role="dialog"
          aria-label="View options"
          className="ilc-popover-bottom ilc-view-menu"
        >
          <button
            type="button"
            className="ilc-view-row"
            onClick={() => {
              setShowComments((v) => {
                if (v) setActiveTarget(null);
                return !v;
              });
            }}
          >
            <span>Show comments</span>
            <span className="ilc-checkbox" data-checked={showComments ? "true" : "false"}>
              <IconCheck size={12} />
            </span>
          </button>
          <button
            type="button"
            className="ilc-view-row"
            onClick={() => setShowLiveCursors((v) => !v)}
          >
            <span>Show live cursors</span>
            <span className="ilc-checkbox" data-checked={showLiveCursors ? "true" : "false"}>
              <IconCheck size={12} />
            </span>
          </button>
          <div className="ilc-shortcuts-hint">
            Shortcuts: <kbd className="ilc-kbd">V</kbd> select · <kbd className="ilc-kbd">C</kbd>{" "}
            comment · <kbd className="ilc-kbd">H</kbd> hide all
          </div>
        </div>
      ) : null}

      {drawerOpen ? (
        <div
          data-icelab-collab="true"
          role="dialog"
          aria-label="All comments on this page"
          className="ilc-popover-bottom ilc-drawer"
        >
          <div className="ilc-card-header">
            <div className="ilc-drawer-tabs">
              <button
                type="button"
                className="ilc-drawer-tab"
                data-active={drawerTab === "open" ? "true" : "false"}
                onClick={() => setDrawerTab("open")}
              >
                Open ({openComments.length})
              </button>
              <button
                type="button"
                className="ilc-drawer-tab"
                data-active={drawerTab === "resolved" ? "true" : "false"}
                onClick={() => setDrawerTab("resolved")}
              >
                Resolved ({resolvedComments.length})
              </button>
            </div>
            <button
              type="button"
              className="ilc-icon-btn"
              onClick={() => setDrawerOpen(false)}
              aria-label="Close comment list"
            >
              <IconX size={14} />
            </button>
          </div>

          {drawerList.length === 0 ? (
            <p className="ilc-drawer-empty">
              {drawerTab === "open" ? (
                <>
                  No open comments. Press <kbd className="ilc-kbd">C</kbd> and click anywhere on the
                  page to start a thread.
                </>
              ) : (
                "No resolved comments yet."
              )}
            </p>
          ) : (
            <div className="ilc-drawer-list">
              {drawerList.map((c) => (
                <div key={c.id} className="ilc-drawer-row">
                  <button
                    type="button"
                    className="ilc-drawer-open-btn"
                    onClick={() => {
                      setShowComments(true);
                      openPin(c.anchor_id);
                    }}
                  >
                    <div className="ilc-author-row">
                      <span
                        className="ilc-dot"
                        style={{ backgroundColor: c.author_color || "#0070f3" }}
                      />
                      <span className="ilc-author-name">{c.author_name}</span>
                      {c.is_verified && brandBadge ? (
                        <span className="ilc-brand-pill">{brandBadge}</span>
                      ) : null}
                      <span className="ilc-time">{formatTime(c.created_at)}</span>
                    </div>
                    <p className="ilc-drawer-body">{c.body}</p>
                    {c.excerpt ? <p className="ilc-drawer-excerpt">“{c.excerpt}”</p> : null}
                  </button>
                  <button
                    type="button"
                    className="ilc-icon-btn"
                    onClick={() => handleResolveToggle(c.anchor_id, !c.resolved)}
                    title={c.resolved ? "Reopen thread" : "Resolve thread"}
                    aria-label={c.resolved ? "Reopen thread" : "Resolve thread"}
                  >
                    {c.resolved ? (
                      <IconRotateCcw size={13} />
                    ) : (
                      <IconCheckCircle size={14} color="#10b981" />
                    )}
                  </button>
                </div>
              ))}
            </div>
          )}
        </div>
      ) : null}

      <div
        data-icelab-collab="true"
        role="toolbar"
        aria-label="Multiplayer docs toolbar"
        className="ilc-toolbar"
      >
        <div
          title={`${activeCount} active reader${activeCount === 1 ? "" : "s"} on this page`}
          className="ilc-presence"
        >
          <span className="ilc-pulse-wrap">
            {showLiveCursors ? <span className="ilc-pulse-ring" /> : null}
            <span className="ilc-pulse-dot" data-muted={showLiveCursors ? "false" : "true"} />
          </span>
          <div className="ilc-avatar-stack">
            <span className="ilc-stack-item" style={{ borderColor: selfColor }}>
              {identity?.avatar ? (
                <img src={identity.avatar} alt="" className="ilc-avatar-img" />
              ) : (
                getInitials(displayName)
              )}
            </span>
            {showLiveCursors
              ? peerList.slice(0, 3).map((peer) => (
                  <span
                    key={peer.id}
                    className="ilc-stack-item"
                    style={{ borderColor: peer.color }}
                  >
                    {peer.avatar ? (
                      <img src={peer.avatar} alt="" className="ilc-avatar-img" />
                    ) : (
                      getInitials(peer.name)
                    )}
                  </span>
                ))
              : null}
          </div>
          <span className="ilc-count ilc-hide-sm">{activeCount}</span>
        </div>

        <button
          type="button"
          className="ilc-tool-btn"
          data-active={mode === "select" ? "true" : "false"}
          aria-pressed={mode === "select"}
          onClick={() => setMode("select")}
          title="Select mode (V)"
        >
          <IconPointer size={14} />
          <span>Select</span>
          <kbd className="ilc-kbd ilc-hide-sm">V</kbd>
        </button>

        <button
          type="button"
          className="ilc-tool-btn"
          data-active={mode === "comment" ? "true" : "false"}
          aria-pressed={mode === "comment"}
          onClick={() => setMode((m) => (m === "comment" ? "select" : "comment"))}
          title="Comment mode (C)"
        >
          <IconCommentPlus size={14} color={mode === "comment" ? selfColor : undefined} />
          <span>Comment</span>
          <kbd className="ilc-kbd ilc-hide-sm">C</kbd>
        </button>

        <button
          type="button"
          className="ilc-tool-btn"
          data-subtle-active={viewMenuOpen || hiddenAnything ? "true" : "false"}
          aria-expanded={viewMenuOpen}
          aria-label="Show or hide comments and live cursors"
          title="Show/hide comments & live cursors (H)"
          onClick={() => {
            setViewMenuOpen((o) => !o);
            setDrawerOpen(false);
            setActiveTarget(null);
          }}
        >
          {hiddenAnything ? <IconEyeOff size={14} /> : <IconEye size={14} />}
        </button>

        <button
          type="button"
          className="ilc-tool-btn"
          aria-expanded={drawerOpen}
          title="View open & resolved comments"
          onClick={() => {
            setDrawerOpen((o) => !o);
            setViewMenuOpen(false);
            setActiveTarget(null);
          }}
        >
          <IconMessages size={14} />
          <span className="ilc-count">{openComments.length}</span>
        </button>
      </div>
    </>
  );
}
