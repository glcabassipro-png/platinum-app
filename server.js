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

for (const col of ['reset TEXT', 'reset_exp INTEGER']) { try { db.exec('ALTER TABLE accounts ADD COLUMN ' + col); } catch (_) {} }
const COLS = new Set(['contacts', 'tables', 'reservations', 'automations', 'log', 'callQueue', 'waitlist', 'meta']);
const ROLES = ['Administrador', 'Equipo'];
db.exec("UPDATE accounts SET role='Administrador' WHERE role IN ('Admin','Propietario','Gerente'); UPDATE accounts SET role='Equipo' WHERE role NOT IN ('Administrador','Equipo');");
const ADMIN = new Set(['Administrador', 'Admin', 'Propietario', 'Gerente']);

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

/* ---------- email (Brevo) ---------- */
db.exec('CREATE TABLE IF NOT EXISTS kv(k TEXT PRIMARY KEY, v TEXT)');
const kvGet = k => { const r = db.prepare('SELECT v FROM kv WHERE k=?').get(k); return r ? JSON.parse(r.v) : null; };
const kvSet = (k, v) => db.prepare('INSERT INTO kv(k,v) VALUES(?,?) ON CONFLICT(k) DO UPDATE SET v=excluded.v').run(k, JSON.stringify(v));
const mailCfg = () => kvGet('mail') || {};
const restaurant = () => {
  const s = ((getDoc('meta', 'settings') || {}).v) || {};
  return { name: s.name || 'Platinum Kosher', address: s.address || 'Playa del Carmen, Q.R.', phone: s.phone || '', wa: '523221241247' };
};
const escH = s => String(s ?? '').replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
function mailHtml(title, bodyHtml, dir = 'ltr') {
  const R = restaurant();
  return `<!doctype html><html dir="${dir}"><body style="margin:0;background:#f3f1ec;font-family:Helvetica,Arial,sans-serif;color:#1b1b1b">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0"><tr><td align="center" style="padding:28px 12px">
<table role="presentation" width="100%" style="max-width:520px;background:#ffffff;border-radius:14px;overflow:hidden">
<tr><td style="background:#111;padding:22px 28px;color:#fff;font-family:Georgia,serif;font-size:26px;letter-spacing:3px">Platinum</td></tr>
<tr><td style="padding:28px;font-size:15px;line-height:1.55"><h1 style="font-family:Georgia,serif;font-weight:normal;font-size:22px;margin:0 0 14px">${title}</h1>${bodyHtml}</td></tr>
<tr><td style="padding:18px 28px;background:#faf8f4;color:#6b6b6b;font-size:12px">${escH(R.name)} · ${escH(R.address)}</td></tr>
</table></td></tr></table></body></html>`;
}
async function sendMail({ to, toName, subject, html, attachments }) {
  const c = mailCfg();
  if (!c.apiKey || !c.from) return { ok: false, error: 'not-configured' };
  try {
    const r = await fetch('https://api.brevo.com/v3/smtp/email', {
      method: 'POST', headers: { 'api-key': c.apiKey, 'content-type': 'application/json', accept: 'application/json' },
      body: JSON.stringify({ sender: { email: c.from, name: c.fromName || restaurant().name }, to: [{ email: to, name: toName || undefined }], subject, htmlContent: html, ...(attachments ? { attachment: attachments } : {}) })
    });
    const txt = await r.text();
    if (!r.ok) { kvSet('mailLastError', { at: Date.now(), status: r.status, msg: txt.slice(0, 300) }); return { ok: false, error: 'brevo', status: r.status, detail: txt.slice(0, 300) }; }
    kvSet('mailLastOk', { at: Date.now() });
    return { ok: true };
  } catch (e) { kvSet('mailLastError', { at: Date.now(), msg: String(e.message || e) }); return { ok: false, error: 'network' }; }
}
const icsDate = (date, time, addMin = 0) => {
  // Cancun is UTC-5 all year
  const [y, mo, d] = date.split('-').map(Number); const [h, mi] = time.split(':').map(Number);
  const t = new Date(Date.UTC(y, mo - 1, d, h + 5, mi + addMin));
  return t.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
};
const icsEsc = s => String(s || '').replace(/([,;\\])/g, '\\$1').replace(/\n/g, '\\n');
function reservationIcs(r, c) {
  const R = restaurant(); const dur = TURN() + 15;
  const lines = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Platinum Kosher//Reservas//ES', 'CALSCALE:GREGORIAN', 'METHOD:PUBLISH', 'BEGIN:VEVENT',
    `UID:${r.id}@platinum-kosher.com`, `DTSTAMP:${new Date().toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '')}`,
    `DTSTART:${icsDate(r.date, r.time)}`, `DTEND:${icsDate(r.date, r.time, dur)}`,
    `SUMMARY:${icsEsc(R.name + ' · ' + r.covers + ' pers.')}`, `LOCATION:${icsEsc(R.address)}`,
    `DESCRIPTION:${icsEsc((c.first || '') + ' · ' + r.covers + ' pers. · WhatsApp +' + R.wa)}`,
    'BEGIN:VALARM', 'TRIGGER:-PT3H', 'ACTION:DISPLAY', `DESCRIPTION:${icsEsc(R.name)}`, 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR'];
  return lines.join('\r\n');
}
const T = {
  es: { subj: 'Tu reservación en Platinum está confirmada', h: 'Reservación confirmada', hi: n => `Hola ${n},`, line: 'Te esperamos:', ppl: 'personas', add: 'Agrega la reservación a tu calendario con el archivo adjunto.', change: 'Para cambiar o cancelar, escríbenos por WhatsApp.', wa: 'Escribir por WhatsApp', loc: 'es-MX' },
  en: { subj: 'Your table at Platinum is confirmed', h: 'Reservation confirmed', hi: n => `Hi ${n},`, line: 'We look forward to seeing you:', ppl: 'guests', add: 'Add it to your calendar with the attached file.', change: 'To change or cancel, message us on WhatsApp.', wa: 'Message us on WhatsApp', loc: 'en-US' },
  he: { subj: 'ההזמנה שלך בפלטינום אושרה', h: 'ההזמנה אושרה', hi: n => `שלום ${n},`, line: 'נשמח לראותך:', ppl: 'סועדים', add: 'אפשר להוסיף את ההזמנה ליומן עם הקובץ המצורף.', change: 'לשינוי או ביטול, כתבו לנו בוואטסאפ.', wa: 'לכתוב בוואטסאפ', loc: 'he-IL' }
};
async function sendReservationMail(r) {
  const c = getDoc('contacts', r.contactId); if (!c || !c.email || !/@/.test(c.email)) return { ok: false, error: 'no-email' };
  const L = T[r.lang] || T.es; const R = restaurant();
  const [y, mo, d] = r.date.split('-').map(Number);
  const when = new Date(Date.UTC(y, mo - 1, d, 12)).toLocaleDateString(L.loc, { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' });
  const body = `<p>${escH(L.hi(c.first || ''))}</p><p>${L.line}</p>
<table role="presentation" style="background:#faf8f4;border-radius:10px;padding:14px 18px;margin:0 0 16px;font-size:16px"><tr><td><b>${escH(when)}</b><br>${escH(r.time)} · ${r.covers} ${L.ppl}<br><span style="color:#6b6b6b;font-size:14px">${escH(R.address)}</span></td></tr></table>
<p>${L.add}<br>${L.change}</p><p><a href="https://wa.me/${R.wa}" style="display:inline-block;background:#1e9e55;color:#fff;text-decoration:none;padding:11px 18px;border-radius:8px;font-weight:bold">${L.wa}</a></p>`;
  const ics = Buffer.from(reservationIcs(r, c)).toString('base64');
  const res = await sendMail({ to: c.email, toName: [c.first, c.last].filter(Boolean).join(' '), subject: L.subj, html: mailHtml(L.h, body, r.lang === 'he' ? 'rtl' : 'ltr'), attachments: [{ name: 'platinum-reservacion.ics', content: ics }] });
  if (res.ok) { const cur = getDoc('reservations', r.id); if (cur) { cur.mailed = Date.now(); putDoc('reservations', r.id, cur); } }
  return res;
}
const btn = (href, label) => `<p style="margin:18px 0"><a href="${href}" style="display:inline-block;background:#94661f;color:#fff;text-decoration:none;padding:13px 22px;border-radius:8px;font-weight:bold;font-size:16px">${label}</a></p>`;
async function sendInviteMail(email, name, inv, origin, opt = {}) {
  const url = `${origin}/invitacion?token=${inv}`; const R = restaurant();
  const rol = opt.role === 'Administrador' ? 'Administrador: acceso completo (plano, reservaciones, contactos, sitio web, equipo y ajustes)' : 'Equipo: plano, reservaciones y contactos';
  const body = `<p>Hola ${escH(name)},</p>
<p>${opt.by ? escH(opt.by) + ' te invitó' : 'Te invitaron'} a la app de gestión de <b>${escH(R.name)}</b>, donde el equipo maneja el plano del restaurante, las reservaciones, la lista de espera y los contactos.</p>
<p style="margin:0 0 4px"><b>Tu acceso</b></p>
<table role="presentation" style="background:#faf8f4;border-radius:10px;padding:12px 16px;margin:0 0 6px;font-size:14px"><tr><td>Correo: <b>${escH(email)}</b><br>Rol: ${escH(rol)}</td></tr></table>
<p style="margin:16px 0 4px"><b>1.</b> Crea tu contraseña (mínimo 8 caracteres):</p>
${btn(url, 'Crear mi contraseña')}
<p style="margin:0 0 4px"><b>2.</b> Después entra cuando quieras en <a href="${origin}" style="color:#94661f;font-weight:bold">${escH(origin.replace(/^https?:\/\//, ''))}</a> con tu correo y tu contraseña.</p>
<p style="margin:12px 0 0;color:#6b6b6b;font-size:13px">Consejo: en el celular, abre la app y elige «Agregar a pantalla de inicio» para tenerla como una aplicación.<br>El enlace para crear la contraseña es válido 14 días y funciona una sola vez. Si caduca, pide uno nuevo a la gerencia.</p>`;
  return sendMail({ to: email, toName: name, subject: `Tu acceso a la app de ${R.name}`, html: mailHtml(`Bienvenido al equipo de ${R.name}`, body) });
}
async function sendResetMail(email, name, tok, origin) {
  const R = restaurant(); const url = `${origin}/invitacion?token=${tok}`;
  const body = `<p>Hola ${escH(name)},</p><p>Recibimos una solicitud para cambiar la contraseña de tu acceso a la app de <b>${escH(R.name)}</b> (${escH(email)}).</p>
${btn(url, 'Elegir una nueva contraseña')}
<p style="color:#6b6b6b;font-size:13px">El enlace es válido 1 hora y funciona una sola vez. Si no pediste este cambio, ignora este correo: tu contraseña actual sigue funcionando.</p>`;
  return sendMail({ to: email, toName: name, subject: `Cambia tu contraseña · ${R.name}`, html: mailHtml('Nueva contraseña', body) });
}
// New reservations created from the app (via sync) get a confirmation email once.
function mailNewReservations(ops) {
  if (!mailCfg().apiKey) return;
  const today = todayISO(0);
  for (const op of ops) {
    if (op.col !== 'reservations' || !op.data || op.data.mailed || op.data.source === 'Go High Level') continue;
    const r = op.data; if (r.date < today || r.status !== 'confirmada') continue;
    if (kvGet('mailed:' + r.id)) continue; kvSet('mailed:' + r.id, 1);
    sendReservationMail(r).catch(() => {});
  }
}

/* ---------- WhatsApp: moteur propio (GOWA, whatsmeow) en el mismo servidor, contenedor «wa», red interna.
   Conectar por QR desde Ajustes, confirmación y recordatorio automáticos, y bandeja de chats en la app. ---------- */
const WA_URL = (process.env.WA_URL || '').replace(/\/+$/, '');
const WA_DEV = process.env.WA_DEVICE || 'platinum';
const waCfg = () => kvGet('wa') || {};
let WA_STATE = { at: 0, ok: false, loggedIn: false, jid: '' };
async function gowa(method, path, body, raw) {
  if (!WA_URL) return { ok: false, error: 'no-engine' };
  try {
    const r = await fetch(WA_URL + path, { method, headers: { 'content-type': 'application/json', 'x-device-id': WA_DEV }, body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000) });
    if (raw) return r.ok ? { ok: true, buf: Buffer.from(await r.arrayBuffer()), type: r.headers.get('content-type') || 'image/png' } : { ok: false, status: r.status };
    const txt = await r.text(); let j = null; try { j = JSON.parse(txt); } catch (e) {}
    return r.ok ? { ok: true, data: j && j.results !== undefined ? j.results : j } : { ok: false, status: r.status, error: (j && (j.message || j.code)) || txt.slice(0, 200) };
  } catch (e) { return { ok: false, error: String(e.message || e) }; }
}
async function waEnsureDevice() {
  const l = await gowa('GET', '/devices'); if (!l.ok) return l;
  const list = Array.isArray(l.data) ? l.data : (l.data && (l.data.devices || l.data.data)) || [];
  if (list.some(d => (d.id || d.device_id) === WA_DEV)) return { ok: true };
  return gowa('POST', '/devices', { device_id: WA_DEV });
}
async function waStatus(force) {
  if (!force && Date.now() - WA_STATE.at < 10000) return WA_STATE;
  if (!WA_URL) return (WA_STATE = { at: Date.now(), ok: false, engine: false, loggedIn: false });
  await waEnsureDevice();
  const s = await gowa('GET', '/app/status'); const d = s.data || {};
  WA_STATE = { at: Date.now(), engine: s.ok || s.status === 400 || s.status === 404, ok: s.ok, connected: !!d.is_connected, loggedIn: !!d.is_logged_in, jid: d.jid || '' };
  return WA_STATE;
}
const waOn = () => !!(WA_URL && WA_STATE.loggedIn);
function waNumber(phone) { const raw = String(phone || '').trim(); let d = raw.replace(/\D/g, ''); if (!d) return ''; if (!raw.startsWith('+') && d.length === 10) d = '52' + d; return d.length >= 11 ? d : ''; }
const jidDigits = j => String(j || '').split('@')[0].split(':')[0];
async function waSend(to, text) { const r = await gowa('POST', '/send/message', { phone: to.includes('@') ? to : to + '@s.whatsapp.net', message: text }); if (!r.ok) WA_STATE.at = 0; return r; }
function waLog(entry) { const l = kvGet('waLog') || []; l.unshift({ at: Date.now(), ...entry }); kvSet('waLog', l.slice(0, 300)); }
function waSentToday() { const d0 = todayISO(0); return (kvGet('waLog') || []).filter(x => x.ok && x.auto && new Intl.DateTimeFormat('en-CA', { timeZone: TZ }).format(new Date(x.at)) >= d0).length; }
// Langue de la date {fecha} = langue du modèle (demande client 08/12 : modèle en anglais → « Saturday, December 5 »).
// a.lang force la langue ; sinon : hébreu si lettres hébraïques, espagnol si mots espagnols courants, anglais par défaut.
function tplLoc(a) {
  const l = a && a.lang; if (l === 'es') return 'es-MX'; if (l === 'he') return 'he-IL'; if (l === 'en') return 'en-US';
  const t = String((a && a.text) || '');
  if (/[\u0590-\u05FF]/.test(t)) return 'he-IL';
  if (/\b(hola|tu|su|mesa|personas|reservad[ao]|reservación|gracias|te esperamos|las|el|para|está|mañana)\b/i.test(t.replace(/\{\w+\}/g, ''))) return 'es-MX';
  return 'en-US';
}
function waText(autoId, r, c) {
  const a = getDoc('automations', autoId); if (!a || a.on === false) return null; const R = restaurant(); const st = (getDoc('meta', 'settings') || {}).v || {};
  const [y, mo, d] = r.date.split('-').map(Number);
  const v = { nombre: c.first && c.first !== 'Sin nombre' ? c.first : '', apellido: c.last || '', fecha: new Date(Date.UTC(y, mo - 1, d, 12)).toLocaleDateString(tplLoc(a), { weekday: 'long', day: 'numeric', month: 'long', timeZone: 'UTC' }), hora: r.time, personas: String(r.covers), restaurante: R.name, link_resena: st.review || '', link_reserva: st.booking || '' };
  return String(a.text || '').replace(/\{(\w+)\}/g, (m, k) => v[k] != null ? v[k] : m).replace(/ ,/g, ',');
}
const WAQ = []; let waBusy = false;
function waQueue(kind, rid) { if (!waOn() || WAQ.some(q => q.rid === rid && q.kind === kind) || kvGet('wa:' + kind + ':' + rid)) return; WAQ.push({ kind, rid }); waPump(); }
async function waPump() {
  if (waBusy) return; waBusy = true;
  try {
    while (WAQ.length) {
      const c = waCfg(); if (!waOn() || waSentToday() >= (c.dailyLimit || 150)) { WAQ.length = 0; break; }
      const { kind, rid } = WAQ.shift(); const r = getDoc('reservations', rid); if (!r) continue;
      const key = 'wa:' + kind + ':' + rid; if (kvGet(key)) continue;
      const ct = getDoc('contacts', r.contactId) || {}; const to = waNumber(ct.phone);
      const text = waText(kind === 'confirm' ? 'a1' : 'a2', r, ct); if (!to || !text) continue;
      kvSet(key, Date.now());
      const out = await waSend(to, text);
      waLog({ ok: out.ok, auto: true, what: kind === 'confirm' ? 'Confirmación' : 'Recordatorio', rid, name: [ct.first, ct.last].filter(Boolean).join(' '), err: out.ok ? undefined : String(out.error || out.status) });
      const cur = getDoc('reservations', rid); if (cur) { cur.wa = out.ok ? 'enviado' : 'error'; putDoc('reservations', rid, cur); }
      await new Promise(res => setTimeout(res, 6000 + Math.random() * 9000)); // pausa entre mensajes automáticos para proteger el número
    }
  } finally { waBusy = false; }
}
function waNewReservations(list) {
  if (!waOn() || waCfg().confirm === false) return; const today = todayISO(0);
  for (const r of list) if (r && r.date >= today && r.source !== 'Go High Level' && ['confirmada', 'pendiente'].includes(r.status)) waQueue('confirm', r.id);
}
async function waTick() {
  if (!WA_URL) return; await waStatus(); const c = waCfg(); if (!waOn() || c.remind === false) return;
  const today = todayISO(0), now = nowMinutes(), before = (c.remindHours || 3) * 60;
  for (const r of all('reservations')) if (r.date === today && ['confirmada', 'pendiente'].includes(r.status) && toMin(r.time) - now <= before && toMin(r.time) - now > 20 && !(Date.now() - (kvGet('wa:confirm:' + r.id) || 0) < 2 * 3600e3)) waQueue('remind', r.id);
}
setInterval(() => waTick().catch(() => {}), 60e3).unref();
// Mensajes entrantes: el moteur los avisa por un puerto interno (no publicado por Caddy).
function waIncoming(ev) {
  if (!ev || ev.event !== 'message' || !ev.payload) return; const p = ev.payload; if (p.is_from_me) return;
  const chat = String(p.chat_id || p.from || ''); if (!chat || /@g\.us$|@broadcast$|@newsletter$/.test(chat)) return;
  const n = kvGet('waNew') || {}; n[chat] = { at: Date.now(), name: p.from_name || p.sender_display_name || '', text: String(p.body || (p.media_type ? '[' + p.media_type + ']' : '')).slice(0, 140) }; kvSet('waNew', n);
  kvSet('waInboxAt', Date.now());
}
if (WA_URL) http.createServer(async (req, res) => {
  if (req.method === 'POST' && req.url.split('?')[0] === '/wa-hook') { try { waIncoming(await readBody(req, 2e6)); } catch (e) {} res.writeHead(200); return res.end('ok'); }
  res.writeHead(404); res.end();
}).listen(+process.env.WA_HOOK_PORT || 3001);
function contactByJid(jid) { const d = jidDigits(jid).slice(-10); if (d.length < 10) return null; return all('contacts').find(c => String(c.phone || '').replace(/\D/g, '').slice(-10) === d) || null; }

/* ---------- public booking ---------- */
function activeTables() { return all('tables').filter(t => t.active && !t.walkin).map(t => ({ id: t.id, label: t.label, zone: t.zone, min: t.min, seats: t.seats, slots: t.slots || [] })); }
const TURN = () => ((getDoc('meta', 'settings') || {}).v || {}).turn || 75;
/* Horario del restaurante: lo edita el equipo en la app (Horarios). Por defecto = horario de Google al 02/12/2026. */
const HOURS0 = { 0: [['14:00', '22:30']], 1: [['14:00', '22:30']], 2: [['14:00', '22:30']], 3: [['14:00', '22:30']], 4: [['14:00', '22:30']], 5: [['10:00', '15:00']], 6: [['20:00', '23:00']] };
function hoursInfo() {
  const s = ((getDoc('meta', 'settings') || {}).v) || {}; const today = todayISO(0);
  return { week: s.hours || HOURS0, special: (s.special || []).filter(x => x && x.date >= today), lastCall: s.lastCall == null ? 30 : +s.lastCall };
}
function openAt(date, time) {
  const h = hoursInfo(); const sp = h.special.find(x => x.date === date);
  const rg = sp ? (sp.closed ? [] : sp.ranges || []) : (h.week[new Date(date + 'T12:00:00Z').getUTCDay()] || []);
  const m = toMin(time); return rg.some(([a, b]) => a && b && m >= toMin(a) && m <= toMin(b) - h.lastCall);
}
function busy(tableId, date, time, ignore) {
  const t = getDoc('tables', tableId) || {}, D = h => (t.durs && +t.durs[h]) || TURN();
  const a = toMin(time), ae = a + D(time);
  return all('reservations').some(r => { if (r.id === ignore || r.tableId !== tableId || r.date !== date || ['cancelada', 'no-show', 'terminada'].includes(r.status)) return false; const b = toMin(r.time); return b < ae && a < b + D(r.time); });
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
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.webp': 'image/webp', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json', '.mp4': 'video/mp4' };
function serveFile(res, rel) {
  const p = path.normalize(path.join(PUBLIC, rel));
  if (!p.startsWith(PUBLIC)) return send(res, 403, 'forbidden');
  fs.stat(p, (err, st) => {
    if (err || !st.isFile()) return send(res, 404, 'not found');
    const ext = path.extname(p).toLowerCase();
    const hd = { 'content-type': MIME[ext] || 'application/octet-stream', 'cache-control': ext === '.html' || ext === '.json' ? 'no-cache' : 'public, max-age=604800', 'x-content-type-options': 'nosniff', 'referrer-policy': 'same-origin', 'accept-ranges': 'bytes' };
    const rm = /^bytes=(\d*)-(\d*)$/.exec(String(res.req && res.req.headers.range || ''));
    if (rm && (rm[1] || rm[2])) {
      let a = rm[1] ? +rm[1] : Math.max(0, st.size - +rm[2]); let b = rm[1] && rm[2] ? Math.min(+rm[2], st.size - 1) : st.size - 1;
      if (a > b || a >= st.size) { res.writeHead(416, { 'content-range': 'bytes */' + st.size }); return res.end(); }
      res.writeHead(206, Object.assign(hd, { 'content-range': `bytes ${a}-${b}/${st.size}`, 'content-length': b - a + 1 }));
      return fs.createReadStream(p, { start: a, end: b }).pipe(res);
    }
    res.writeHead(200, Object.assign(hd, { 'content-length': st.size }));
    fs.createReadStream(p).pipe(res);
  });
}

/* ---------- router ---------- */
async function handle(req, res) {
  const url = new URL(req.url, 'http://x'); const p = url.pathname; const m = req.method;
  const host = String(req.headers.host || '').split(':')[0].toLowerCase();
  const ip = String(req.headers['x-forwarded-for'] || req.socket.remoteAddress || '').split(',')[0].trim();

  if (p === '/healthz') return send(res, 200, 'ok v41');

  /* public API */
  if (p === '/api/public/site' && m === 'GET') {
    return send(res, 200, { siteOv: (getDoc('meta', 'siteOv') || {}).v || null, menu: (getDoc('meta', 'menu') || {}).v || null, tables: activeTables(), hours: hoursInfo(), taken: takenMap(370), today: todayISO(0), now: nowMinutes() });
  }
  if (p === '/api/public/booking' && m === 'POST') {
    if (!rateOk(ip)) return send(res, 429, { error: 'rate' });
    const b = await readBody(req, 20e3);
    const name = String(b.name || '').trim().slice(0, 80), phone = String(b.phone || '').trim().slice(0, 30);
    const email = String(b.email || '').trim().slice(0, 120), notes = String(b.notes || '').trim().slice(0, 400);
    const covers = Math.max(1, Math.min(20, parseInt(b.covers, 10) || 2)); const date = String(b.date || ''), time = String(b.time || '');
    const zone = b.zone === 'in' ? 'Interior' : b.zone === 'out' ? 'Terraza' : null;
    if (!name || digits(phone).length < 10 || !/^\d{4}-\d{2}-\d{2}$/.test(date) || !/^\d{2}:\d{2}$/.test(time)) return send(res, 400, { error: 'invalid' });
    if (date < todayISO(0) || date > todayISO(366) || (date === todayISO(0) && toMin(time) < nowMinutes())) return send(res, 400, { error: 'past' });
    if (!openAt(date, time)) return send(res, 409, { error: 'closed' });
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
    const kids = Math.max(0, Math.min(covers, parseInt(b.kids, 10) || 0)), babies = Math.max(0, Math.min(10, parseInt(b.babies, 10) || 0));
    const r = { id: uid(), contactId: c.id, date, time, covers, kids, babies, tableId: table.id, status: 'confirmada', source: 'Sitio web', note: notes, wa: '—', lang: ['es', 'en', 'he'].includes(b.lang) ? b.lang : 'es', created: Date.now() };
    putDoc('reservations', r.id, r);
    if (email) { kvSet('mailed:' + r.id, 1); sendReservationMail(r).catch(() => {}); }
    waNewReservations([r]);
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
  if (p === '/api/forgot' && m === 'POST') {
    if (!rateOk('forgot:' + ip)) return send(res, 429, { error: 'rate' });
    const b = await readBody(req, 5e3); const email = String(b.email || '').trim().toLowerCase();
    const a = email && db.prepare('SELECT id,email,name,pass,invite FROM accounts WHERE email=?').get(email);
    const origin = 'https://' + (req.headers.host || 'app.platinum-kosher.com');
    if (a && a.pass) { const t = token(); db.prepare('UPDATE accounts SET reset=?, reset_exp=? WHERE id=?').run(t, Date.now() + 3600e3, a.id); sendResetMail(a.email, a.name, t, origin).catch(() => {}); }
    else if (a && !a.pass) { const inv = token(); db.prepare('UPDATE accounts SET invite=?, invite_exp=? WHERE id=?').run(inv, Date.now() + 14 * 864e5, a.id); sendInviteMail(a.email, a.name, inv, origin).catch(() => {}); }
    return send(res, 200, { ok: true });
  }
  if (p === '/api/invite' && m === 'GET') {
    const t = url.searchParams.get('token') || '';
    const noAccounts = !db.prepare('SELECT 1 FROM accounts LIMIT 1').get();
    if (SETUP_TOKEN && noAccounts && t === SETUP_TOKEN) return send(res, 200, { setup: true });
    const rs = t && db.prepare('SELECT name,email,reset_exp FROM accounts WHERE reset=?').get(t);
    if (rs && rs.reset_exp > Date.now()) return send(res, 200, { name: rs.name, email: rs.email, reset: true });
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
      const id = uid(); db.prepare('INSERT INTO accounts(id,email,name,role,pass,created) VALUES(?,?,?,?,?,?)').run(id, email, name, 'Administrador', hashPass(pw), Date.now());
      return send(res, 200, { ok: true }, { 'set-cookie': startSession(res, id) });
    }
    const rs = b.token && db.prepare('SELECT id,reset_exp FROM accounts WHERE reset=?').get(String(b.token));
    if (rs && rs.reset_exp > Date.now()) {
      db.prepare('UPDATE accounts SET pass=?, reset=NULL, reset_exp=NULL WHERE id=?').run(hashPass(pw), rs.id);
      db.prepare('DELETE FROM sessions WHERE account=?').run(rs.id);
      return send(res, 200, { ok: true }, { 'set-cookie': startSession(res, rs.id) });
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
      const fresh = ops.filter(o => o && o.col === 'reservations' && o.data && !getDoc('reservations', o.id));
      applyOps(ops); mailNewReservations(fresh); waNewReservations(fresh.map(o => o.data));
      return send(res, 200, { ok: true, at: clock });
    }
    if (p === '/api/mail' && m === 'GET') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const c = mailCfg(); return send(res, 200, { configured: !!(c.apiKey && c.from), from: c.from || '', fromName: c.fromName || '', keyEnd: c.apiKey ? c.apiKey.slice(-4) : '', lastOk: kvGet('mailLastOk'), lastError: kvGet('mailLastError') });
    }
    if (p === '/api/mail' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3); const c = mailCfg();
      if (typeof b.apiKey === 'string' && b.apiKey.trim()) c.apiKey = b.apiKey.trim();
      if (typeof b.from === 'string') c.from = b.from.trim().toLowerCase();
      if (typeof b.fromName === 'string') c.fromName = b.fromName.trim().slice(0, 80);
      kvSet('mail', c); return send(res, 200, { ok: true });
    }
    if (p === '/api/wa' && m === 'GET') {
      const st = await waStatus(url.searchParams.get('fresh') === '1'); const c = waCfg(); const nw = kvGet('waNew') || {};
      const out = { engine: !!WA_URL, connected: !!st.loggedIn, jid: st.jid ? '+' + jidDigits(st.jid) : '', newChats: Object.keys(nw).length, inboxAt: kvGet('waInboxAt') || 0 };
      if (ADMIN.has(me.role)) Object.assign(out, { confirm: c.confirm !== false, remind: c.remind !== false, remindHours: c.remindHours || 3, dailyLimit: c.dailyLimit || 150, sentToday: waSentToday(), log: (kvGet('waLog') || []).slice(0, 30) });
      return send(res, 200, out);
    }
    if (p === '/api/wa' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3); const c = waCfg();
      for (const k of ['confirm', 'remind']) if (typeof b[k] === 'boolean') c[k] = b[k];
      if (b.remindHours) c.remindHours = Math.max(1, Math.min(12, +b.remindHours || 3));
      if (b.dailyLimit) c.dailyLimit = Math.max(10, Math.min(500, +b.dailyLimit || 150));
      kvSet('wa', c); return send(res, 200, { ok: true });
    }
    if (p === '/api/wa/qr' && m === 'GET') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const st = await waStatus(true); if (st.loggedIn) return send(res, 200, { ok: true, connected: true });
      await waEnsureDevice();
      let l = await gowa('GET', '/devices/' + encodeURIComponent(WA_DEV) + '/login');
      if (!l.ok) l = await gowa('GET', '/app/login');
      if (!l.ok || !l.data || !l.data.qr_link) return send(res, 200, { ok: false, error: l.error || l.status || 'qr' });
      let path = l.data.qr_link; try { const u = new URL(path); path = u.pathname + u.search; } catch (e) {}
      const img = await gowa('GET', path, null, true);
      if (!img.ok) return send(res, 200, { ok: false, error: 'qr-image' });
      return send(res, 200, { ok: true, img: 'data:' + img.type + ';base64,' + img.buf.toString('base64'), ttl: l.data.qr_duration || 30 });
    }
    if (p === '/api/wa/logout' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      let r = await gowa('POST', '/devices/' + encodeURIComponent(WA_DEV) + '/logout'); if (!r.ok) r = await gowa('GET', '/app/logout');
      WA_STATE.at = 0; return send(res, 200, { ok: r.ok });
    }
    if (p === '/api/wa/test' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3); const to = waNumber(b.to); if (!to) return send(res, 400, { error: 'phone' });
      const out = await waSend(to, 'Prueba de WhatsApp desde la app de Platinum. Si recibes este mensaje, el envío automático funciona.');
      waLog({ ok: out.ok, what: 'Prueba', name: '+' + to, err: out.ok ? undefined : String(out.error || out.status) });
      return send(res, 200, { ok: out.ok, error: out.error });
    }
    if (p === '/api/wa/chats' && m === 'GET') {
      const r = await gowa('GET', '/chats?limit=60' + (url.searchParams.get('q') ? '&search=' + encodeURIComponent(url.searchParams.get('q')) : ''));
      if (!r.ok) return send(res, 200, { ok: false, error: r.error || r.status });
      const nw = kvGet('waNew') || {}; const list = (Array.isArray(r.data) ? r.data : (r.data && r.data.data) || []).filter(c => !/@g\.us$|@broadcast$|@newsletter$/.test(c.jid || ''));
      return send(res, 200, { ok: true, chats: list.map(c => { const ct = contactByJid(c.jid); return { jid: c.jid, name: ct ? [ct.first, ct.last].filter(Boolean).join(' ') : (c.name || ''), phone: /@s\.whatsapp\.net$/.test(c.jid) ? '+' + jidDigits(c.jid) : '', contactId: ct ? ct.id : null, at: c.last_message_time || c.updated_at || '', isNew: !!nw[c.jid], preview: nw[c.jid] ? nw[c.jid].text : '' }; }) });
    }
    if (p.startsWith('/api/wa/chat/') && m === 'GET') {
      const jid = decodeURIComponent(p.slice('/api/wa/chat/'.length));
      const r = await gowa('GET', '/chat/' + encodeURIComponent(jid) + '/messages?limit=60');
      if (!r.ok) return send(res, 200, { ok: false, error: r.error || r.status });
      const nw = kvGet('waNew') || {}; if (nw[jid]) { delete nw[jid]; kvSet('waNew', nw); }
      const msgs = (r.data && r.data.data) || []; const ct = contactByJid(jid);
      return send(res, 200, { ok: true, jid, contactId: ct ? ct.id : null, name: ct ? [ct.first, ct.last].filter(Boolean).join(' ') : ((r.data && r.data.chat_info && r.data.chat_info.name) || ''), messages: msgs.map(x => ({ id: x.id, me: !!x.is_from_me, text: x.content || '', media: x.media_type || '', at: x.timestamp })).sort((a, b) => String(a.at).localeCompare(String(b.at))) });
    }
    if (p === '/api/wa/send' && m === 'POST') {
      const b = await readBody(req, 20e3); const text = String(b.text || '').trim().slice(0, 4000);
      const to = b.jid ? String(b.jid) : waNumber(b.phone); if (!to || !text) return send(res, 400, { error: 'invalid' });
      const out = await waSend(to, text); waLog({ ok: out.ok, what: 'Mensaje de ' + (me.name || 'equipo'), name: b.name || to, err: out.ok ? undefined : String(out.error || out.status) });
      return send(res, 200, { ok: out.ok, error: out.error });
    }
    if (p === '/api/mail/test' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3); const to = String(b.to || me.email);
      const r = { id: 'test-' + uid(), date: todayISO(1), time: '20:00', covers: 2, lang: 'es' };
      const ics = Buffer.from(reservationIcs(r, { first: me.name })).toString('base64');
      const out = await sendMail({ to, toName: me.name, subject: 'Prueba de correo · Platinum', html: mailHtml('Correo de prueba', '<p>Si recibes este correo, los envíos de Platinum funcionan. El archivo adjunto es un ejemplo de invitación de calendario.</p>'), attachments: [{ name: 'prueba.ics', content: ics }] });
      return send(res, out.ok ? 200 : 502, out);
    }
    if (p === '/api/accounts' && m === 'GET') {
      return send(res, 200, db.prepare('SELECT id,email,name,role,last,invite IS NOT NULL AS pending FROM accounts ORDER BY created').all());
    }
    if (p === '/api/accounts' && m === 'POST') {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const b = await readBody(req, 5e3);
      const email = String(b.email || '').trim().toLowerCase(), name = String(b.name || '').trim(), role = ROLES.includes(b.role) ? b.role : 'Equipo';
      if (!/^[^@\s]+@[^@\s]+$/.test(email) || !name) return send(res, 400, { error: 'invalid' });
      if (db.prepare('SELECT 1 FROM accounts WHERE email=?').get(email)) return send(res, 409, { error: 'exists' });
      const id = uid(), inv = token();
      db.prepare('INSERT INTO accounts(id,email,name,role,invite,invite_exp,created) VALUES(?,?,?,?,?,?,?)').run(id, email, name, role, inv, Date.now() + 14 * 864e5, Date.now());
      const origin = 'https://' + (req.headers.host || 'app.platinum-kosher.com');
      const mailed = (await sendInviteMail(email, name, inv, origin, { by: me.name, role })).ok;
      return send(res, 200, { id, invite: inv, mailed });
    }
    const am = p.match(/^\/api\/accounts\/([\w-]+)(\/reset)?$/);
    if (am) {
      if (!ADMIN.has(me.role)) return send(res, 403, { error: 'role' });
      const a = db.prepare('SELECT id,role FROM accounts WHERE id=?').get(am[1]); if (!a) return send(res, 404, { error: 'nf' });
      if (am[2] && m === 'POST') { const inv = token(); db.prepare('UPDATE accounts SET invite=?, invite_exp=? WHERE id=?').run(inv, Date.now() + 14 * 864e5, a.id); const mailed = (await sendInviteMail(a.email, a.name, inv, 'https://' + (req.headers.host || 'app.platinum-kosher.com'), { by: me.name, role: a.role })).ok; return send(res, 200, { invite: inv, mailed }); }
      if (m === 'DELETE') {
        if (a.id === me.id) return send(res, 400, { error: 'self' });
        db.prepare('DELETE FROM sessions WHERE account=?').run(a.id); db.prepare('DELETE FROM accounts WHERE id=?').run(a.id); return send(res, 200, { ok: true });
      }
      if (m === 'PATCH') {
        const b = await readBody(req, 5e3); if (!ROLES.includes(b.role)) return send(res, 400, { error: 'invalid' });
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
/* Corrección de textos del menú guardado (pedido del cliente 08/12: « Entradas » en hebreo = מָנוֹת רִאשׁוֹנוֹת, como en el sitio anterior) */
try { const md = getDoc('meta', 'menu'); const mv = md && md.v; let ch = false;
  if (Array.isArray(mv)) for (const t of mv) for (const c of (t.cats || [])) if (c.name && c.name.es === 'Entradas' && c.name.he !== 'מָנוֹת רִאשׁוֹנוֹת') { c.name.he = 'מָנוֹת רִאשׁוֹנוֹת'; ch = true; }
  if (ch) putDoc('meta', 'menu', Object.assign({}, md, { v: mv }));
} catch (e) { console.log('menu fix', e.message); }
}).listen(PORT, () => {
  console.log('Platinum listening on', PORT);
  if (!db.prepare('SELECT 1 FROM accounts LIMIT 1').get()) console.log('Primera cuenta: /invitacion?token=' + SETUP_TOKEN);
  console.log('Import token: ' + IMPORT_TOKEN);
});

// limpieza de sesiones vencidas
setInterval(() => db.prepare('DELETE FROM sessions WHERE exp<?').run(Date.now()), 6 * 3600e3).unref();
