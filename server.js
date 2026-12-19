// Kotha — voice-only random stranger chat.
// No dependencies: just run `node server.js`.
// Voice clips are relayed in memory and never written to disk.

const http = require("http");
const fs = require("fs");
const path = require("path");
const crypto = require("crypto");

// ---------- Settings (change these freely) ----------
const PORT = process.env.PORT || 3000;
const TRUST_PROXY = process.env.TRUST_PROXY === "1"; // set to 1 on Render/Railway/behind Nginx
const MAX_CLIP_BYTES = 1_200_000;  // ~1.2 MB per voice clip
const MAX_CLIP_SECONDS = 60;       // longest voice clip allowed
const MIN_GAP_MS = 1500;           // min time between two clips from one person
const MAX_CLIPS_PER_MIN = 15;
const MAX_CONN_PER_IP = 40;        // connections per IP (kept high: mobile users in BD share IPs)
const REPORTS_TO_BAN = 3;          // reports from different people...
const BAN_MINUTES = 60;            // ...bans that browser for this long
const ALLOWED_TYPES = ["audio/webm", "audio/ogg", "audio/mp4", "audio/mpeg", "audio/aac"];

// ---------- State (all in memory) ----------
const clients = new Map();   // id -> client
let queue = [];              // ids waiting for a partner
const connPerIp = new Map(); // ip -> open connections
const reports = new Map();   // device -> Set of reporter devices
const bans = new Map();      // device -> ban expiry timestamp

const PUBLIC = path.join(__dirname, "public");

function getIp(req) {
  if (TRUST_PROXY && req.headers["x-forwarded-for"]) {
    return req.headers["x-forwarded-for"].split(",")[0].trim();
  }
  return req.socket.remoteAddress || "unknown";
}

function isBanned(device) {
  const until = bans.get(device);
  if (!until) return false;
  if (Date.now() > until) { bans.delete(device); reports.delete(device); return false; }
  return true;
}

function send(client, event, data) {
  if (!client || client.closed) return;
  client.res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
}

function json(res, status, obj) {
  res.writeHead(status, { "Content-Type": "application/json", "Cache-Control": "no-store" });
  res.end(JSON.stringify(obj));
}

function removeFromQueue(id) {
  queue = queue.filter((q) => q !== id);
}

// End the current chat (if any). The partner is told why.
function endChat(client, reason) {
  const partner = client.partner && clients.get(client.partner);
  if (partner) {
    partner.partner = null;
    partner.lastPartner = client.id;
    send(partner, "partner_left", { reason });
  }
  if (client.partner) client.lastPartner = client.partner;
  client.partner = null;
}

function canPair(a, b) {
  if (a.id === b.id || a.device === b.device) return false; // not with yourself (other tab)
  if (a.blocked.has(b.device) || b.blocked.has(a.device)) return false;
  return true;
}

function findPartner(client) {
  removeFromQueue(client.id);
  if (isBanned(client.device)) { send(client, "banned", { minutes: BAN_MINUTES }); return; }

  // Prefer someone new; fall back to the last partner only if nobody else is waiting.
  let pick = null, fallback = null;
  for (const id of queue) {
    const other = clients.get(id);
    if (!other || other.closed || other.partner) continue;
    if (!canPair(client, other)) continue;
    if (other.id === client.lastPartner || other.lastPartner === client.id) { fallback = fallback || other; continue; }
    pick = other; break;
  }
  pick = pick || fallback;

  if (pick) {
    removeFromQueue(pick.id);
    client.partner = pick.id;
    pick.partner = client.id;
    send(client, "matched", {});
    send(pick, "matched", {});
  } else {
    queue.push(client.id);
    send(client, "waiting", {});
  }
}

function readBody(req, limit) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on("data", (c) => {
      size += c.length;
      if (size > limit) { req.removeAllListeners("data"); req.resume(); reject(new Error("too_big")); return; }
      chunks.push(c);
    });
    req.on("end", () => resolve(Buffer.concat(chunks)));
    req.on("error", reject);
  });
}

function auth(req) {
  const c = clients.get(req.headers["x-id"]);
  if (!c || c.closed) return null;
  const a = Buffer.from(String(req.headers["x-token"] || ""));
  const b = Buffer.from(c.token);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;
  return c;
}

// ---------- Event stream (Server-Sent Events) ----------
function openStream(req, res, url) {
  const ip = getIp(req);
  // A random id the browser keeps in localStorage, used for blocks and bans.
  const d = url.searchParams.get("d") || "";
  const device = /^[a-z0-9-]{16,64}$/i.test(d) ? d : crypto.randomUUID();
  const open = connPerIp.get(ip) || 0;
  if (open >= MAX_CONN_PER_IP) { json(res, 429, { error: "too_many_tabs" }); return; }
  connPerIp.set(ip, open + 1);

  res.writeHead(200, {
    "Content-Type": "text/event-stream",
    "Cache-Control": "no-store",
    "Connection": "keep-alive",
    "X-Accel-Buffering": "no", // stops Nginx from buffering events
  });

  const client = {
    id: crypto.randomUUID(),
    token: crypto.randomBytes(16).toString("hex"),
    ip, device, res, partner: null, lastPartner: null, closed: false,
    blocked: new Set(), clipTimes: [],
  };
  clients.set(client.id, client);
  onlineChanged();
  send(client, "hello", { id: client.id, token: client.token, maxSeconds: MAX_CLIP_SECONDS, online: clients.size });

  const ping = setInterval(() => res.write(": ping\n\n"), 20000);
  req.on("close", () => {
    clearInterval(ping);
    client.closed = true;
    endChat(client, "left");
    removeFromQueue(client.id);
    clients.delete(client.id);
    connPerIp.set(ip, Math.max(0, (connPerIp.get(ip) || 1) - 1));
    onlineChanged();
  });
}

// ---------- API ----------
async function handleApi(req, res, route) {
  const client = auth(req);
  if (!client) return json(res, 401, { error: "not_connected" });

  if (route === "find") { endChat(client, "next"); findPartner(client); return json(res, 200, { ok: true }); }

  if (route === "leave") { endChat(client, "left"); removeFromQueue(client.id); return json(res, 200, { ok: true }); }

  if (route === "recording") {
    const partner = client.partner && clients.get(client.partner);
    if (partner) send(partner, "recording", { on: req.headers["x-on"] === "1" });
    return json(res, 200, { ok: true });
  }

  if (route === "report") {
    const partner = client.partner && clients.get(client.partner);
    if (!partner) return json(res, 400, { error: "no_partner" });
    client.blocked.add(partner.device);
    partner.blocked.add(client.device);
    const set = reports.get(partner.device) || new Set();
    set.add(client.device);
    reports.set(partner.device, set);
    console.log(`[report] ${partner.device.slice(0, 8)} reported (${set.size}/${REPORTS_TO_BAN})`);
    if (set.size >= REPORTS_TO_BAN) bans.set(partner.device, Date.now() + BAN_MINUTES * 60000);
    endChat(client, "next");
    findPartner(client);
    return json(res, 200, { ok: true });
  }

  if (route === "voice") {
    const partner = client.partner && clients.get(client.partner);
    if (!partner) return json(res, 400, { error: "no_partner" });

    const type = String(req.headers["content-type"] || "").split(";")[0].trim().toLowerCase();
    if (!ALLOWED_TYPES.includes(type)) return json(res, 415, { error: "bad_type" });

    const now = Date.now();
    client.clipTimes = client.clipTimes.filter((t) => now - t < 60000);
    const last = client.clipTimes[client.clipTimes.length - 1] || 0;
    if (now - last < MIN_GAP_MS || client.clipTimes.length >= MAX_CLIPS_PER_MIN) {
      return json(res, 429, { error: "slow_down" });
    }

    const tooBig = () => { res.setHeader("Connection", "close"); json(res, 413, { error: "too_big" }); };
    if (Number(req.headers["content-length"]) > MAX_CLIP_BYTES) return tooBig();
    let body;
    try { body = await readBody(req, MAX_CLIP_BYTES); }
    catch { return tooBig(); }
    if (body.length < 200) return json(res, 400, { error: "too_short" });

    const seconds = Math.min(MAX_CLIP_SECONDS, Math.max(0, Number(req.headers["x-duration"]) || 0));
    client.clipTimes.push(now);

    // Partner may have left while we were reading the upload.
    if (client.partner !== partner.id || partner.closed) return json(res, 400, { error: "no_partner" });
    send(partner, "voice", { type: req.headers["content-type"], seconds, data: body.toString("base64") });
    return json(res, 200, { ok: true });
  }

  json(res, 404, { error: "unknown" });
}

// ---------- Static files ----------
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript", ".css": "text/css", ".svg": "image/svg+xml", ".png": "image/png", ".ico": "image/x-icon" };

function serveStatic(req, res, urlPath) {
  const file = path.normalize(path.join(PUBLIC, urlPath === "/" ? "index.html" : urlPath));
  if (!file.startsWith(PUBLIC)) { res.writeHead(403); return res.end(); }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); return res.end("Not found"); }
    res.writeHead(200, {
      "Content-Type": TYPES[path.extname(file)] || "application/octet-stream",
      "Permissions-Policy": "microphone=(self)",
      "X-Content-Type-Options": "nosniff",
    });
    res.end(data);
  });
}

// ---------- Server ----------
const server = http.createServer((req, res) => {
  const url = new URL(req.url, "http://x");
  if (req.method === "GET" && url.pathname === "/events") return openStream(req, res, url);
  if (req.method === "GET" && url.pathname === "/health") return json(res, 200, { ok: true, online: clients.size });
  if (req.method === "POST" && url.pathname.startsWith("/api/")) {
    return handleApi(req, res, url.pathname.slice(5)).catch((e) => { console.error(e); json(res, 500, { error: "server" }); });
  }
  if (req.method === "GET") return serveStatic(req, res, url.pathname);
  res.writeHead(405); res.end();
});

// Tell everyone how many people are online: soon after someone joins/leaves, and every 10 s.
let onlineTimer = null;
function broadcastOnline() {
  onlineTimer = null;
  const online = clients.size;
  for (const c of clients.values()) send(c, "online", { online });
}
function onlineChanged() { if (!onlineTimer) onlineTimer = setTimeout(broadcastOnline, 1000); }
setInterval(broadcastOnline, 10000);

server.listen(PORT, () => console.log(`Kotha running on http://localhost:${PORT}`));
