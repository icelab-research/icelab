#!/usr/bin/env node
// zero-dependency cli for @ice-lab/collab coding-agent review loops:
//   icelab-collab watch   [--state <dir>] [--debounce-ms 4000]
//   icelab-collab listen  [--port 8789] [--debounce-ms 4000] [--on-comment "<cmd>"]
//   icelab-collab list    [--state <dir>]
//   icelab-collab resolve <page_path> <anchor_id> [--ws ws://127.0.0.1:8788]

import { execFileSync, spawn } from "node:child_process";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import path from "node:path";

const DEFAULT_STATE_DIR = ".wrangler/state";
const DEFAULT_WS_URL = "ws://127.0.0.1:8788";
const DEFAULT_LISTEN_PORT = 8789;
const DEFAULT_DEBOUNCE_MS = 4_000;
const POLL_INTERVAL_MS = 1_000;
const ERROR_REPEAT_MS = 60_000;

function printHelp() {
  console.log(
    "usage:\n" +
      "  icelab-collab watch   [--state .wrangler/state] [--debounce-ms 4000]\n" +
      "  icelab-collab listen  [--port 8789] [--debounce-ms 4000] [--on-comment \"<cmd>\"]\n" +
      "  icelab-collab list    [--state .wrangler/state]\n" +
      "  icelab-collab resolve <page_path> <anchor_id> [--ws ws://127.0.0.1:8788]",
  );
}

function parseArgs(argv) {
  const first = argv[0];
  let mode = "watch";
  let idx = 0;

  if (first && !first.startsWith("-")) {
    mode = first;
    idx = 1;
  }

  const opts = {
    mode,
    stateDir: DEFAULT_STATE_DIR,
    wsUrl: DEFAULT_WS_URL,
    port: DEFAULT_LISTEN_PORT,
    debounceMs: DEFAULT_DEBOUNCE_MS,
    onCommentCmd: null,
    positional: [],
  };

  for (let i = idx; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--state") {
      opts.stateDir = argv[++i] ?? opts.stateDir;
    } else if (arg === "--ws") {
      opts.wsUrl = argv[++i] ?? opts.wsUrl;
    } else if (arg === "--port") {
      const p = Number(argv[++i]);
      if (Number.isInteger(p) && p > 0 && p <= 65535) opts.port = p;
    } else if (arg === "--debounce-ms") {
      const ms = Number(argv[++i]);
      if (Number.isFinite(ms) && ms >= 0) opts.debounceMs = ms;
    } else if (arg === "--on-comment") {
      opts.onCommentCmd = argv[++i] ?? null;
    } else if (arg === "--help" || arg === "-h") {
      printHelp();
      process.exit(0);
    } else if (!arg.startsWith("-")) {
      opts.positional.push(arg);
    }
  }
  return opts;
}

// errors that retrying cannot fix: no runnable sqlite3, or a --state that is not a directory.
class FatalError extends Error {}

function checkStateDir(stateDir) {
  try {
    if (fs.statSync(stateDir).isDirectory()) return true;
  } catch (err) {
    // wrangler has not created its state yet
    if (err.code === "ENOENT") return false;
    if (err.code === "ENOTDIR") throw new FatalError(`--state is not a directory: ${stateDir}`);
    throw new Error(`cannot read --state ${stateDir}: ${err.message}`);
  }
  throw new FatalError(`--state is not a directory: ${stateDir}`);
}

function findSqliteFiles(dir, errors, out = []) {
  let entries;
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch (err) {
    if (err.code !== "ENOENT") errors.push(`cannot read ${dir}: ${err.message}`);
    return out;
  }
  for (const entry of entries) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      findSqliteFiles(full, errors, out);
    } else if (entry.isFile() && entry.name.endsWith(".sqlite")) {
      out.push(full);
    }
  }
  return out;
}

function isGone(file) {
  try {
    fs.statSync(file);
    return false;
  } catch (err) {
    return err.code === "ENOENT";
  }
}

// pick fields by name so edit_token is never printed.
function toComment(row) {
  return {
    id: row.id,
    page_path: row.page_path,
    page_url: row.page_url ?? "",
    anchor_id: row.anchor_id,
    excerpt: row.excerpt,
    author_id: row.author_id ?? "",
    author_name: row.author_name,
    author_avatar: row.author_avatar,
    author_color: row.author_color,
    is_verified: Boolean(Number(row.is_verified)),
    resolved: Boolean(Number(row.resolved)),
    body: row.body,
    created_at: row.created_at,
  };
}

function readComments(dbFile) {
  const raw = execFileSync(
    "sqlite3",
    [
      "-readonly",
      "-cmd",
      ".timeout 2000",
      "-json",
      dbFile,
      // older rooms lack page_url and author_id. toComment selects only public fields.
      "SELECT * FROM collab_comments WHERE resolved = 0 ORDER BY created_at ASC;",
    ],
    { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] },
  ).trim();
  const rows = raw ? JSON.parse(raw) : [];
  if (!Array.isArray(rows)) throw new Error("sqlite3 did not return a JSON array");
  return rows.map(toComment);
}

function queryDb(dbFile) {
  try {
    return readComments(dbFile);
  } catch (err) {
    // a string code means sqlite3 never ran; a numeric status means it ran and failed.
    if (err.code === "ENOENT") throw new FatalError("sqlite3 not found on PATH; install it and retry");
    if (err.code === "EACCES") throw new FatalError(`cannot run sqlite3: ${err.message}`);
    const stderr = String(err.stderr ?? "");
    // miniflare keeps its own metadata databases next to the rooms
    if (stderr.includes("no such table: collab_comments")) return [];
    if (isGone(dbFile)) return [];
    throw new Error(stderr.trim().split("\n")[0] || err.message);
  }
}

// one unreadable database is reported in `errors` without hiding comments from the others.
function queryUnresolved(stateDir) {
  const comments = [];
  const errors = [];
  if (checkStateDir(stateDir)) {
    for (const dbFile of findSqliteFiles(path.resolve(stateDir), errors)) {
      try {
        comments.push(...queryDb(dbFile));
      } catch (err) {
        if (err instanceof FatalError) throw err;
        errors.push(`cannot read ${dbFile}: ${err.message}`);
      }
    }
  }
  comments.sort((a, b) => String(a.created_at).localeCompare(String(b.created_at)));
  return { comments, errors };
}

function printError(message) {
  console.error(`icelab-collab: ${message}`);
}

function listUnresolved(stateDir) {
  try {
    const { comments, errors } = queryUnresolved(stateDir);
    if (errors.length === 0) {
      console.log(JSON.stringify({ comments }, null, 2));
      return;
    }
    errors.forEach(printError);
  } catch (err) {
    printError(err.message);
  }
  process.exitCode = 1;
}

async function resolveThread(wsUrl, pagePath, anchorId) {
  const normalizedAnchorId = typeof anchorId === "string" ? anchorId.trim() : "";
  if (!pagePath || !normalizedAnchorId) {
    console.error("usage: icelab-collab resolve <page_path> <anchor_id> [--ws ws://127.0.0.1:8788]");
    process.exit(1);
  }
  if (normalizedAnchorId.length > 120) {
    console.error("anchor_id must be at most 120 characters");
    process.exit(1);
  }
  const base = wsUrl.replace(/\/+$/, "");
  const url = `${base}/ws?path=${encodeURIComponent(pagePath)}`;
  const requestId = crypto.randomUUID();
  await new Promise((resolve, reject) => {
    let settled = false;
    const ws = new WebSocket(url);
    const finish = (err) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      try {
        ws.close();
      } catch {
        // already closed
      }
      if (err) reject(err);
      else resolve();
    };
    const timeout = setTimeout(() => {
      finish(new Error(`timed out waiting for resolve confirmation for "${normalizedAnchorId}" on "${pagePath}" (${url})`));
    }, 5_000);

    ws.addEventListener("open", () => {
      ws.send(JSON.stringify({ type: "comment:resolve", anchorId: normalizedAnchorId, resolved: true, requestId }));
    });
    ws.addEventListener("message", (event) => {
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (
        msg?.type === "comment:resolve:ok" &&
        msg.requestId === requestId &&
        msg.anchorId === normalizedAnchorId &&
        msg.resolved === true
      ) {
        finish(null);
      } else if (
        msg?.type === "comment:resolve:error" &&
        msg.requestId === requestId &&
        msg.anchorId === normalizedAnchorId
      ) {
        const reason = typeof msg.reason === "string" && msg.reason ? msg.reason : "unknown";
        finish(new Error(`failed to resolve "${normalizedAnchorId}" on "${pagePath}": ${reason}`));
      }
    });
    ws.addEventListener("close", (event) => {
      finish(
        new Error(
          `connection closed before resolve confirmation (code ${event.code}${event.reason ? `: ${event.reason}` : ""})`,
        ),
      );
    });
    ws.addEventListener("error", () => {
      finish(new Error(`websocket error connecting to ${url}`));
    });
  });
  console.log(JSON.stringify({ resolved: true, page_path: pagePath, anchor_id: normalizedAnchorId }));
  process.exit(0);
}

function watchSqlite(stateDir, debounceMs) {
  let lastFingerprint = "";
  let settleTimer = null;
  const reportedAt = new Map();

  // polling every second would otherwise repeat the same error forever
  const report = (message) => {
    const now = Date.now();
    if (now - (reportedAt.get(message) ?? -Infinity) < ERROR_REPEAT_MS) return;
    reportedAt.set(message, now);
    printError(`${message} (retrying)`);
  };

  const poll = () => {
    try {
      const result = queryUnresolved(stateDir);
      result.errors.forEach(report);
      return result;
    } catch (err) {
      if (err instanceof FatalError) {
        printError(err.message);
        process.exit(1);
      }
      report(err.message);
      return { comments: [], errors: [err.message] };
    }
  };

  const check = () => {
    const { comments, errors } = poll();
    if (comments.length === 0) {
      // a failed read says nothing about whether the pending comments are gone
      if (errors.length > 0) return;
      if (settleTimer) {
        clearTimeout(settleTimer);
        settleTimer = null;
      }
      lastFingerprint = "";
      return;
    }

    const fingerprint = comments.map((c) => c.id).join(",");
    if (fingerprint !== lastFingerprint) {
      lastFingerprint = fingerprint;
      if (settleTimer) clearTimeout(settleTimer);
      settleTimer = setTimeout(() => {
        const final = poll().comments;
        if (final.length > 0) {
          console.log(JSON.stringify({ comments: final }, null, 2));
          process.exit(0);
        }
        // let the next poll re-arm if this read came back empty
        lastFingerprint = "";
      }, debounceMs);
    }
  };

  check();
  setInterval(check, POLL_INTERVAL_MS);
}

// receives POST { event: "comment:created", comment } from COMMENT_WEBHOOK_URL.
// without --on-comment, debounces a batch, prints JSON and exits to wake an agent.
// with --on-comment "<cmd>", stays running and pipes each batch JSON to stdin.
function listenWebhook(port, debounceMs, onCommentCmd) {
  const pending = [];
  let settleTimer = null;

  const flush = (server) => {
    settleTimer = null;
    if (pending.length === 0) return;
    const batch = pending.splice(0, pending.length);
    const payload = JSON.stringify({ comments: batch }, null, 2);

    if (onCommentCmd) {
      const child = spawn(onCommentCmd, { shell: true, stdio: ["pipe", "inherit", "inherit"] });
      child.stdin.end(payload);
      return;
    }

    console.log(payload);
    server.close(() => process.exit(0));
  };

  const server = http.createServer((req, res) => {
    if (req.method !== "POST") {
      res.writeHead(405).end();
      return;
    }
    const chunks = [];
    let size = 0;
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size <= 64 * 1024) chunks.push(chunk);
    });
    req.on("end", () => {
      res.writeHead(200, { "Content-Type": "application/json" }).end('{"ok":true}');
      try {
        const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
        if (body?.event === "comment:created" && body.comment) {
          pending.push(body.comment);
          if (settleTimer) clearTimeout(settleTimer);
          settleTimer = setTimeout(() => flush(server), debounceMs);
        }
      } catch {
        // ignore malformed webhook payloads
      }
    });
  });

  server.listen(port, "127.0.0.1");
}

const opts = parseArgs(process.argv.slice(2));
if (opts.mode === "list") {
  listUnresolved(opts.stateDir);
} else if (opts.mode === "resolve") {
  try {
    await resolveThread(opts.wsUrl, opts.positional[0], opts.positional[1]);
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
} else if (opts.mode === "listen") {
  listenWebhook(opts.port, opts.debounceMs, opts.onCommentCmd);
} else if (opts.mode === "watch") {
  watchSqlite(opts.stateDir, opts.debounceMs);
} else {
  console.error(`unknown command: ${opts.mode}`);
  printHelp();
  process.exit(1);
}
