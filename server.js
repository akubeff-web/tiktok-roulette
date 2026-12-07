'use strict';
const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const PUBLIC = path.join(__dirname, 'public');
const SPIN_MS = 7000;
const MAX_ENTRIES = 1000;
const MAX_NAME = 40;

const users = new Map();     // login -> user
const byToken = new Map();   // admin token -> user
const byWidget = new Map();  // widget key -> user

const rid = (n = 16) => crypto.randomBytes(n).toString('hex');
const clean = (s, n = MAX_NAME) => String(s ?? '').replace(/[\u0000-\u001f<>]/g, '').trim().slice(0, n);

function hash(pw, salt) {
  return crypto.scryptSync(pw, salt, 32).toString('hex');
}

function parseEntries(list) {
  const seen = new Set();
  const out = [];
  for (const raw of Array.isArray(list) ? list : []) {
    const n = clean(raw);
    if (n && !seen.has(n.toLowerCase())) { seen.add(n.toLowerCase()); out.push(n); }
    if (out.length >= MAX_ENTRIES) break;
  }
  return out;
}

function publicWheel(w) {
  if (!w) return null;
  return {
    id: w.id, name: w.name, mode: w.mode,
    entries: w.alive, total: w.entries.length,
    winner: w.winner || null, out: w.out,
  };
}

function snapshot(u) {
  return {
    participants: u.participants,
    wheels: u.wheels.map(publicWheel),
    activeId: u.activeId,
    spinning: u.spinning,
  };
}

function broadcast(u, event) {
  const data = `data: ${JSON.stringify(event)}\n\n`;
  for (const res of u.clients) res.write(data);
}

function pushState(u) {
  const w = u.wheels.find(x => x.id === u.activeId);
  broadcast(u, { type: 'state', wheel: publicWheel(w), spinning: u.spinning });
}

function send(res, code, body, headers = {}) {
  const isStr = typeof body === 'string' || Buffer.isBuffer(body);
  res.writeHead(code, {
    'Content-Type': isStr ? 'text/plain; charset=utf-8' : 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    ...headers,
  });
  res.end(isStr ? body : JSON.stringify(body));
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let size = 0; const chunks = [];
    req.on('data', c => {
      size += c.length;
      if (size > 256 * 1024) { reject(new Error('too big')); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(chunks.length ? JSON.parse(Buffer.concat(chunks).toString()) : {}); }
      catch { reject(new Error('bad json')); }
    });
    req.on('error', reject);
  });
}

// crude per-IP limiter for register/login
const hits = new Map();
function limited(ip) {
  const now = Date.now();
  const arr = (hits.get(ip) || []).filter(t => now - t < 60_000);
  arr.push(now); hits.set(ip, arr);
  return arr.length > 20;
}

function auth(req) {
  const h = req.headers.authorization || '';
  return byToken.get(h.replace(/^Bearer /, ''));
}

function spin(u) {
  const w = u.wheels.find(x => x.id === u.activeId);
  if (!w) return { error: 'Нет активной рулетки' };
  if (u.spinning) return { error: 'Рулетка уже крутится' };
  if (w.alive.length < 2) return { error: 'Нужно минимум 2 участника' };
  if (w.winner) return { error: 'Уже есть победитель — сбрось рулетку' };

  const index = crypto.randomInt(w.alive.length);
  const jitter = (crypto.randomInt(0, 1000) / 1000 - 0.5) * 0.7;
  const name = w.alive[index];
  u.spinning = true;
  broadcast(u, { type: 'spin', wheel: publicWheel(w), index, jitter, ms: SPIN_MS });

  setTimeout(() => {
    u.spinning = false;
    if (w.mode === 'pick') {
      w.winner = null; w.last = name;
    } else {
      w.alive.splice(index, 1);
      w.out.push(name);
      w.last = name;
      if (w.mode === 'knockout' && w.alive.length === 1) w.winner = w.alive[0];
    }
    broadcast(u, { type: 'result', name, mode: w.mode, final: !!w.winner, winner: w.winner });
    pushState(u);
  }, SPIN_MS + 600);
  return { ok: true };
}

async function api(req, res, url) {
  const p = url.pathname;
  const ip = req.socket.remoteAddress;

  if (req.method === 'GET' && p.startsWith('/api/stream/')) {
    const u = byWidget.get(p.slice('/api/stream/'.length));
    if (!u) return send(res, 404, { error: 'not found' });
    res.writeHead(200, {
      'Content-Type': 'text/event-stream', 'Cache-Control': 'no-cache',
      Connection: 'keep-alive', 'X-Accel-Buffering': 'no',
    });
    res.write('retry: 2000\n\n');
    u.clients.add(res);
    const w = u.wheels.find(x => x.id === u.activeId);
    res.write(`data: ${JSON.stringify({ type: 'state', wheel: publicWheel(w), spinning: u.spinning })}\n\n`);
    const ping = setInterval(() => res.write(': ping\n\n'), 20000);
    req.on('close', () => { clearInterval(ping); u.clients.delete(res); });
    return;
  }

  if (req.method === 'POST' && (p === '/api/register' || p === '/api/login')) {
    if (limited(ip)) return send(res, 429, { error: 'Слишком много попыток' });
    const b = await readJson(req);
    const login = clean(b.login, 24).toLowerCase();
    const pw = String(b.password || '');
    if (!/^[a-z0-9_.-]{3,24}$/.test(login)) return send(res, 400, { error: 'Логин: 3–24 символа, латиница/цифры' });
    if (pw.length < 4 || pw.length > 100) return send(res, 400, { error: 'Пароль минимум 4 символа' });
    let u = users.get(login);
    if (p === '/api/register') {
      if (u) return send(res, 409, { error: 'Логин занят' });
      const salt = rid(8);
      u = { login, salt, pw: hash(pw, salt), token: null, widgetKey: rid(12),
            participants: [], wheels: [], activeId: null, spinning: false, clients: new Set() };
      users.set(login, u); byWidget.set(u.widgetKey, u);
    } else {
      if (!u || !crypto.timingSafeEqual(Buffer.from(u.pw), Buffer.from(hash(pw, u.salt)))) {
        return send(res, 401, { error: 'Неверный логин или пароль' });
      }
    }
    if (u.token) byToken.delete(u.token);
    u.token = rid(24); byToken.set(u.token, u);
    return send(res, 200, { token: u.token, login: u.login, widgetKey: u.widgetKey });
  }

  const u = auth(req);
  if (!u) return send(res, 401, { error: 'Нужен вход' });

  if (req.method === 'GET' && p === '/api/me') {
    return send(res, 200, { login: u.login, widgetKey: u.widgetKey, ...snapshot(u) });
  }
  if (req.method === 'POST' && p === '/api/participants') {
    const b = await readJson(req);
    u.participants = parseEntries(b.list);
    return send(res, 200, snapshot(u));
  }
  if (req.method === 'POST' && p === '/api/wheels') {
    const b = await readJson(req);
    const entries = parseEntries(b.entries);
    if (entries.length < 2) return send(res, 400, { error: 'Нужно минимум 2 участника' });
    if (u.wheels.length >= 30) return send(res, 400, { error: 'Максимум 30 рулеток' });
    const mode = ['pick', 'drop', 'knockout'].includes(b.mode) ? b.mode : 'pick';
    const w = { id: rid(4), name: clean(b.name, 30) || 'Рулетка', mode, entries, alive: [...entries], out: [], winner: null, last: null };
    u.wheels.push(w);
    if (!u.activeId) u.activeId = w.id;
    pushState(u);
    return send(res, 200, snapshot(u));
  }
  const m = p.match(/^\/api\/wheels\/([a-f0-9]+)\/(activate|reset|delete)$/);
  if (req.method === 'POST' && m) {
    const w = u.wheels.find(x => x.id === m[1]);
    if (!w) return send(res, 404, { error: 'not found' });
    if (u.spinning) return send(res, 409, { error: 'Дождись конца вращения' });
    if (m[2] === 'activate') u.activeId = w.id;
    if (m[2] === 'reset') { w.alive = [...w.entries]; w.out = []; w.winner = null; w.last = null; }
    if (m[2] === 'delete') {
      u.wheels = u.wheels.filter(x => x !== w);
      if (u.activeId === w.id) u.activeId = u.wheels[0]?.id || null;
    }
    pushState(u);
    return send(res, 200, snapshot(u));
  }
  if (req.method === 'POST' && p === '/api/spin') {
    const r = spin(u);
    if (r.error) return send(res, 409, r);
    return send(res, 200, snapshot(u));
  }
  send(res, 404, { error: 'not found' });
}

const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8' };

function serveStatic(req, res, url) {
  let file = url.pathname;
  if (file === '/') file = '/index.html';
  else if (file.startsWith('/w/')) file = '/widget.html';
  const full = path.join(PUBLIC, path.normalize(file));
  if (!full.startsWith(PUBLIC + path.sep) || !fs.existsSync(full) || !fs.statSync(full).isFile()) {
    return send(res, 404, 'Not found');
  }
  res.writeHead(200, { 'Content-Type': TYPES[path.extname(full)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
  fs.createReadStream(full).pipe(res);
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) await api(req, res, url);
    else serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) send(res, 400, { error: e.message });
  }
});

if (require.main === module) {
  server.listen(PORT, () => console.log(`roulette on :${PORT}`));
}
module.exports = server;
