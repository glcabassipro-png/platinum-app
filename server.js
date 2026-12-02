// Platinum Kosher — servidor de la app de gestión y del sitio público.
// Sin dependencias: Node 22 (http + node:sqlite + crypto).
'use strict';
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');

const PORT = +process.env.PORT || 3000;
const DATA_DIR = process.env.DATA_DIR || path.join(__dirname, 'data');
const PUBLIC = path.join(__dirname, 'public');
const TZ = process.env.TZ_RESTAURANT || 'America/Cancun';
const SITE_HOSTS = (process.env.SITE_HOSTS || '').split(',').map(s => s.trim().toLowerCase()).filter(Boolean);
const SECURE_COOKIE = process.env.INSECURE_COOKIE ? '' : '; Secure';

fs.mkdirSync(DATA_DIR, { recursive: true });
const db = new DatabaseSync(path.join(DATA_DIR, 'platinum.db'));
// Secrets: from env, or generated once and kept in the data volume (shown in the container logs).
function secret(name) {
  if (process.env[name]) return process.env[name];
  const f = path.join(DATA_DIR, name.toLowerCase() + '.txt');
  try { return fs.readFileSync(f, 'utf8').trim(); } catch { const v = require('crypto').randomBytes(24).toString('base64url'); fs.writeFileSync(f, v, { mode: 0o600 }); return v; }
}
const SETUP_TOKEN = secret('SETUP_TOKEN');
const IMPORT_TOKEN = secret('IMPORT_TOKEN');
db.exec(`
PRAGMA journal_mode=WAL;
CREATE TABLE IF NOT EXISTS docs(col TEXT NOT NULL, id TEXT NOT NULL, data TEXT, updated INTEGER NOT NULL, deleted INTEGER NOT NULL DEFAULT 0, PRIMARY KEY(col,id));
CREATE INDEX IF NOT EXISTS docs_updated ON docs(updated);
CREATE TABLE IF NOT EXISTS accounts(id TEXT PRIMARY KEY, email TEXT UNIQUE NOT NULL, name TEXT NOT NULL, role TEXT NOT NULL, pass TEXT, invite TEXT, invite_exp INTEGER, created INTEGER NOT NULL, last INTEGER);
CREATE TABLE IF NOT EXISTS sessions(token TEXT PRIMARY KEY, account TEXT NOT NULL, exp INTEGER NOT NULL);
`);

const COLS = new Set(['contacts', 'tables', 'reservations', 'automations', 'log', 'callQueue', 'meta']);
const ROLES = ['Propietario', 'Gerente', 'Recepción', 'Mesero'];
const ADMIN = new Set(['Propietario', 'Gerente']);

/* ---------- helpers ---------- */
let clock = 0;
const tick = () => { const n = Date.now(); clock = n > clock ? n : clock + 1; return clock; };
const uid = () => crypto.randomBytes(9).toString('base64url');
const token = () => crypto.randomBytes(32).toString('base64url');
function hashPass(p) { const salt = crypto.randomBytes(16); const h = crypto.scryptSync(p, salt, 64); return salt.toString('hex') + ':' + h.toString('hex'); }
function checkPass(p, stored) {
  if (!stored) return false; const [s, h] = stored.split(':');
  const got = crypto.scryptSync(p, Buffer.from(s, 'hex'), 64);
  return crypto.timingSafeEqual(got, Buffer.from(h, 'hex'));
}
function todayISO(offsetDays = 0) {
  const d = new Date(Date.now() + offsetDays * 864e5);
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}
function nowMinutes() {
  const p = new Intl.DateTimeFormat('en-GB', { timeZone: TZ, hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(new Date());
  const [h, m] = p.split(':').map(Number); return h * 60 + m;
}
const toMin = t => { const [a, b] = String(t).split(':').map(Number); return a * 60 + b; };
const digits = s => String(s || '').replace(/\D/g, '');

function send(res, code, body, headers = {}) {
  const isObj = typeof body === 'object' && !Buffer.isBuffer(body);
  const data = isObj ? JSON.stringify(body) : body;
  res.writeHead(code, { 'content-type': isObj ? 'application/json; charset=utf-8' : 'text/plain; charset=utf-8', 'cache-control': 'no-store', ...headers });
  res.end(data);
}
function readBody(req, limit = 20e6) {
  return new Promise((ok, ko) => {
    let n = 0; const chunks = [];
    req.on('data', c => { n += c.length; if (n > limit) { ko(Object.assign(new Error('too large'), { code: 413 })); req.destroy(); } else chunks.push(c); });
    req.on('end', () => { try { ok(chunks.length ? JSON.parse(Buffer.concat(chunks).toString('utf8')) : {}); } catch (e) { ko(Object.assign(new Error('bad json'), { code: 400 })); } });
    req.on('error', ko);
  });
}
function cookies(req) { const o = {}; (req.headers.cookie || '').split(';').forEach(p => { const i = p.indexOf('='); if (i > 0) o[p.slice(0, i).trim()] = decodeURIComponent(p.slice(i + 1).trim()); }); return o; }
function sessionAccount(req) {
  const t = cookies(req).sid; if (!t) return null;
  const s = db.prepare('SELECT account, exp FROM sessions WHERE token=?').get(t);
  if (!s || s.exp < Date.now()) return null;
  return db.prepare('SELECT id,email,name,role FROM accounts WHERE id=?').get(s.account) || null;
}
function startSession(res, accountId) {
  const t = token(); const exp = Date.now() + 30 * 864e5;
  db.prepare('INSERT INTO sessions(token,account,exp) VALUES(?,?,?)').run(t, accountId, exp);
  db.prepare('UPDATE accounts SET last=? WHERE id=?').run(Date.now(), accountId);
  return `sid=${t}; Path=/; HttpOnly; SameSite=Lax; Max-Age=${30 * 86400}${SECURE_COOKIE}`;
}

/* ---------- docs ---------- */
function getDoc(col, id) { const r = db.prepare('SELECT data FROM docs WHERE col=? AND id=? AND deleted=0').get(col, id); return r ? JSON.parse(r.data) : null; }
function putDoc(col, id, data) {
  const u = tick();
  if (data === null) db.prepare('INSERT INTO docs(col,id,data,updated,deleted) VALUES(?,?,NULL,?,1) ON CONFLICT(col,id) DO UPDATE SET data=NULL,updated=excluded.updated,deleted=1').run(col, id, u);
  else db.prepare('INSERT INTO docs(col,id,data,updated,deleted) VALUES(?,?,?,?,0) ON CONFLICT(col,id) DO UPDATE SET data=excluded.data,updated=excluded.updated,deleted=0').run(col, id, JSON.stringify(data), u);
  return u;
}
function applyOps(ops) {
  db.exec('BEGIN');
  try {
    for (const op of ops) {
      if (!op || !COLS.has(op.col) || typeof op.id !== 'string' || !op.id || op.id.length > 120) continue;
      putDoc(op.col, op.id, op.data === null ? null : op.data);
    }
    db.exec('COMMIT');
  } catch (e) { db.exec('ROLLBACK'); throw e; }
}
function all(col) { return db.prepare('SELECT data FROM docs WHERE col=? AND deleted=0').all(col).map(r => JSON.parse(r.data)); }

/* ---------- public booking ---------- */
function activeTables() { return all('tables').filter(t => t.active).map(t => ({ id: t.id, label: t.label, zone: t.zone, min: t.min, seats: t.seats, slots: t.slots || [] })); }
const TURN = () => ((getDoc('meta', 'settings') || {}).v || {}).turn || 75;
function busy(tableId, date, time, ignore) {
  const a = toMin(time), d = TURN();
  return all('reservations').some(r => r.id !== ignore && r.tableId === tableId && r.date === date && !['cancelada', 'no-show', 'terminada'].includes(r.status) && Math.abs(toMin(r.time) - a) < d);
}
function takenMap(days = 21) {
  const out = {}; const start = todayISO(0), end = todayISO(days);
  for (const r of all('reservations')) {
    if (!r.tableId || r.date < start || r.date > end || ['cancelada', 'no-show'].includes(r.status)) continue;
    ((out[r.date] = out[r.date] || {})[r.time] = out[r.date][r.time] || []).push(r.tableId);
  }
  return out;
}
const rl = new Map();
function rateOk(ip) {
  const now = Date.now(); const a = (rl.get(ip) || []).filter(t => now - t < 3600e3);
  if (a.length >= 8) return false; a.push(now); rl.set(ip, a); return true;
}

/* ---------- static ---------- */
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };
function serveFile(res, rel) {
  const p = path.normalize(path.join(PUBLIC, rel));
  if (!p.startsWith(PUBLIC)) return send(res, 403, 'forbidden');
  fs.stat(p, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    const ext = path.extname(p).toLowerCase();
    res.writeHead(200, { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=604800', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin' });
    fs.createReadStream(p).pipe(res);
  });
}

/* ---------- router ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'); const p = url.pathname; const m = req.method;
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (p === '/healthz') return send(res, 200, 'ok');

  /* public API */
  if (p === '/api/public/site' && m === 'GET') {
    return send(res, 200, { siteOv: (getDoc('meta', 'siteOv') || {}).v || null, menu: (getDoc('meta', 'menu') || {}).v || null, tables: activeTables(), taken: takenMap(), today: todayISO(0), now: nowMinutes() });
  }
  if (p === '/api/public/booking' && m === 'POST') {
    if (!rateOk(ip)) return send(res, 429, { error: 'rate' });
    const b = await readBody(req, 20e3);
    const name = String(b.name || '').trim().slice(0, 80), phone = String(b.phone || '').trim().slice(0, 30);
    const email = String(b.email || '').trim().slice(0, 120), notes = String(b.notes || '').trim().slice(0, 400);
    const covers = Math.max(1, Math.min(20, parseInt(b.covers, 10) || 2)); const date = String(b.date || ''), time = String(b.time || '');
    const zone = b.zone === 'in' ? 'Interior' : b.zone === 'out' ? 'Terraza' : null;
    if (!name || digits(phone).length < 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return send(res, 400, { error: 'invalid' });
    if (date < todayISO(0) || date > todayISO(60) || (date === todayISO(0) && toMin(time) < nowMinutes())) return send(res, 400, { error: 'past' });
    const table = activeTables().filter(t => t.seats >= covers && t.min <= covers && (!zone || t.zone === zone) && t.slots.includes(time) && !busy(t.id, date, time))
      .sort((a, c) => a.seats - c.seats)[0];
    if (!table) return send(res, 409, { error: 'full' });
    const contacts = all('contacts'); const ph = digits(phone).slice(-10);
    let c = contacts.find(x => ph && digits(x.phone).slice(-10) === ph);
    if (!c) {
      const [first, ...rest] = name.split(/\s+/);
      c = { id: 'c' + uid(), first, last: rest.join(' '), phone, email, tags: [], visits: 0, spent: 0, lv: 0, notes: '', source: 'Sitio web' };
      putDoc('contacts', c.id, c);
    } else if (email && !c.email) { c.email = email; putDoc('contacts', c.id, c); }
    const r = { id: uid(), contactId: c.id, date, time, covers, tableId: table.id, status: 'confirmada', source: 'Sitio web', note: notes, wa: '—', lang: ['es', 'en', 'he'].includes(b.lang) ? b.lang : 'es', created: Date.now() };
    putDoc('reservations', r.id, r);
    return send(res, 200, { ok: true, table: table.label });
  }

  /* auth */
  if (p === '/api/login' && m === 'POST') {
    if (!rateOk('login:' + ip)) return send(res, 429, { error: 'rate' });
    const b = await readBody(req, 5e3);
    const a = db.prepare('SELECT * FROM accounts WHERE email=?').get(String(b.email || '').trim().toLowerCase());
    if (!a || !checkPass(String(b.password || ''), a.pass)) return send(res, 401, { error: 'login' });
    return send(res, 200, { ok: true }, { 'set-cookie': startSession(res, a.id) });
  }
  if (p === '/api/logout' && m === 'POST') {
    const t = cookies(req).sid; if (t) db.prepare('DELETE FROM sessions WHERE token=?').run(t);
    return send(res, 200, { ok: true }, { 'set-cookie': `sid=; Path=/; Max-Age=0${SECURE_COOKIE}` });
  }
  if (p === '/api/invite' && m === 'GET') {
    const t = url.searchParams.get('token') || '';
    const noAccounts = !db.prepare('SELECT 1 FROM accounts LIMIT 1').get();
    if (SETUP_TOKEN && noAccounts && t === SETUP_TOKEN) return send(res, 200, { setup: true });
    const a = db.prepare('SELECT name,email,invite_exp FROM accounts WHERE invite=?').get(t);
    if (!a || a.invite_exp < Date.now()) return send(res, 404, { error: 'invite' });
    return send(res, 200, { name: a.name, email: a.email });
  }
  if (p === '/api/invite' && m === 'POST') {
    const b = await readBody(req, 5e3); const pw = String(b.password || '');
    if (pw.length < 8) return send(res, 400, { error: 'short' });
    const noAccounts = !db.prepare('SELECT 1 FROM accounts LIMIT 1').get();
    if (SETUP_TOKEN && noAccounts && b.token === SETUP_TOKEN) {
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim();
      if (!/^[^@\s]+@[^@\s]+$/.test(email) || !name) return send(res, 400, { error: 'invalid' });
      const id = uid(); db.prepare('INSERT INTO accounts(id,email,name,role,pass,created) VALUES(?,?,?,?,?,?)').run(id, email, name, 'Propietario', hashPass(pw), Date.now());
      return send(res, 200, { ok: true }, { 'set-cookie': startSession(res, id) });
    }
    const a = db.prepare('SELECT id,invite_exp FROM accounts WHERE invite=?').get(String(b.token || ''));
    if (!a || a.invite_exp < Date.now()) return send(res, 404, { error: 'invite' });
    db.prepare('UPDATE accounts SET pass=?, invite=NULL, invite_exp=NULL WHERE id=?').run(hashPass(pw), a.id);
    db.prepare('DELETE FROM sessions WHERE account=?').run(a.id);
    return send(res, 200, { ok: true }, { 'set-cookie': startSession(res, a.id) });
  }

  /* data import (one-off, token protected) */
  if (p === '/api/import' && m === 'POST') {
    const auth = String(req.headers.authorization || '');
    if (!IMPORT_TOKEN || auth !== 'Bearer ' + IMPORT_TOKEN) return send(res, 401, { error: 'auth' });
    const b = await readBody(req, 50e6); const ops = Array.isArray(b.ops) ? b.ops : [];
    applyOps(ops); return send(res, 200, { ok: true, count: ops.length });
  }

  /* private API */
  if (p.startsWith('/api/')) {
    const me = sessionAccount(req);
    if (!me) return send(res, 401, { error: 'auth' });
    if (p === '/api/me') return send(res, 200, { me, today: todayISO(0), now: nowMinutes() });
    if (p === '/api/state' && m === 'GET') {
      const cols = {}; for (const c of COLS) cols[c] = [];
      let max = 0;
      for (const r of db.prepare('SELECT col,id,data,updated FROM docs WHERE deleted=0').all()) { cols[r.col].push(JSON.parse(r.data)); if (r.updated > max) max = r.updated; }
      const mx = db.prepare('SELECT MAX(updated) AS u FROM docs').get().u || 0;
      const meta = {}; for (const d of cols.meta) meta[d.id] = d.v; delete cols.meta;
      return send(res, 200, { since: mx, cols, meta, today: todayISO(0), now: nowMinutes() });
    }
    if (p === '/api/changes' && m === 'GET') {
      const since = +url.searchParams.get('since') || 0;
      const rows = db.prepare('SELECT col,id,data,updated,deleted FROM docs WHERE updated>? ORDER BY updated LIMIT 5000').all(since);
      const last = rows.length ? rows[rows.length - 1].updated : since;
      return send(res, 200, { since: last, changes: rows.map(r => ({ col: r.col, id: r.id, data: r.deleted ? null : JSON.parse(r.data) })), today: todayISO(0), now: nowMinutes() });
    }
    if (p === '/api/sync' && m === 'POST') {
      const b = await readBody(req); const ops = Array.isArray(b.ops) ? b.ops : [];
      applyOps(ops);
      return send(res, 200, { ok: true, at: clock });
    }
    if (p === '/api/accounts' && m === 'GET') {
      return send(res, 200, db.prepare('SELECT id,email,name,role,last,invite IS NOT NULL AS pending FROM accounts ORDER BY created').all());
    }
    if (p === '/api/accounts' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3);
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim(), role = ROLES.includes(b.role) ? b.role : 'Recepción';
      if (!/^[^@\s]+@[^@\s]+$/.test(email) || !name) return send(res, 400, { error: 'invalid' });
      if (role === 'Propietario' && me.role !== 'Propietario') return send(res, 403, { error: 'role' });
      if (db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email)) return send(res, 409, { error: 'exists' });
      const id = uid(), inv = token();
      db.prepare('INSERT INTO accounts(id,email,name,role,invite,invite_exp,created) VALUES(?,?,?,?,?,?,?)').run(id, email, name, role, inv, Date.now() + 14 * 864e5, Date.now());
      return send(res, 200, { id, invite: inv });
    }
    const am = p.match(/^\/api\/accounts\/([\w-]+)(\/reset)?$/);
    if (am) {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const a = db.prepare('SELECT id,role FROM accounts WHERE id=?').get(am[1]); if (!a) return send(res, 404, { error: 'nf' });
      if (a.role === 'Propietario' && me.role !== 'Propietario') return send(res, 403, { error: 'role' });
      if (am[2] && m === 'POST') { const inv = token(); db.prepare('UPDATE accounts SET invite=?, invite_exp=? WHERE id=?').run(inv, Date.now() + 14 * 864e5, a.id); return send(res, 200, { invite: inv }); }
      if (m === 'DELETE') {
        if (a.id === me.id) return send(res, 400, { error: 'self' });
        db.prepare('DELETE FROM sessions WHERE account=?').run(a.id); db.prepare('DELETE FROM accounts WHERE id=?').run(a.id); return send(res, 200, { ok: true });
      }
      if (m === 'PATCH') {
        const b = await readBody(req, 5e3); if (!ROLES.includes(b.role)) return send(res, 400, { error: 'invalid' });
        if (b.role === 'Propietario' && me.role !== 'Propietario') return send(res, 403, { error: 'role' });
        db.prepare('UPDATE accounts SET role=? WHERE id=?').run(b.role, a.id); return send(res, 200, { ok: true });
      }
    }
    return send(res, 404, { error: 'nf' });
  }

  /* pages */
  if (m !== 'GET' && m !== 'HEAD') return send(res, 405, 'method');
  if (p === '/' || p === '/index.html') return serveFile(res, SITE_HOSTS.includes(host) ? 'sitio.html' : 'app.html');
  if (p === '/app' || p === '/app/') return serveFile(res, 'app.html');
  if (p === '/sitio' || p === '/reservar' || p === '/menu') return serveFile(res, 'sitio.html');
  if (p === '/invitacion') return serveFile(res, 'invite.html');
  return serveFile(res, decodeURIComponent(p).replace(/^\/+/, ''));
}

http.createServer((req, res) => {
  handle(req, res).catch(e => { if (!res.headersSent) send(res, e.code && e.code < 600 ? e.code : 500, { error: e.code ? e.message : 'server' }); if (!e.code) console.error(e); });
}).listen(PORT, () => {
  console.log('Platinum listening on', PORT);
  if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) console.log('Primera cuenta: /invitacion?token=' + SETUP_TOKEN);
  console.log('Import token: ' + IMPORT_TOKEN);
});

// limpieza de sesiones vencidas
setInterval(() => db.prepare('DELETE FROM sessions WHERE exp<?').run(Date.now()), 6 * 3600e3).unref();
