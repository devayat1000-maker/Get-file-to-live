'use strict';
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const zlib = require('zlib');
const https = require('https');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || '';
const SECRET = process.env.SESSION_SECRET || 'sess:' + ADMIN_PASSWORD;
const ENV_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const DATA_FILE = path.join(__dirname, 'data', 'db.json');
const HOOK = crypto.createHmac('sha256', SECRET).update('hook').digest('hex').slice(0, 32);
const BACKUP_NAME = 'codex-backup.json';
const MARK = '\u2063'; // invisible marker for uploads made from the panel
const KV_URL = (process.env.SUPABASE_KV_URL || '').trim();
const KV_SECRET = process.env.SUPABASE_KV_SECRET || '';

const DEFAULTS = {
  siteName: 'CODEX AYAT', verified: true,
  welcome: 'WELCOME TO MY OFFICIAL PROFILE!',
  listTitle: 'MY ALL FILES DOWNLOAD BUTTON',
  btnPrefix: 'DOWNLOAD',
  socialTitle: 'FOLLOW MY OTHER SOCIAL MEDIA',
  telegram: 'https://t.me/CODEX_AYAT',
  youtube: 'https://www.youtube.com/@codexayat',
  facebook: 'https://www.facebook.com/share/1dQ2tTY24D/',
  promoText: 'Want a website like this? Click the Contact Now button below.',
  promoBtnText: 'Contact Now', promoLink: '',
  footerPre: 'POWERED BY', footerBrand: 'CODEXAYAT', footerPost: 'PLATFORM',
  colorAccent: '#fccb00', colorBg: '#000000', colorCard: '#000000', colorText: '#ffffff',
  musicOn: false, musicBtn: false, musicVolume: '50', musicUrl: '',
  musicFileId: '', musicName: '', musicMime: '', musicVer: 0,
  bgHeadUrl: '', bgHeadFileId: '', bgHeadMime: '', bgHeadName: '', bgHeadVer: 0, bgHeadDim: '30',
  bgPageUrl: '', bgPageFileId: '', bgPageMime: '', bgPageName: '', bgPageVer: 0, bgPageDim: '45',
  adsTop: [], adsBottom: [], adsGlobal: '',
  smartOn: false, smartLink: '', smartWait: '10',
  vplinkOn: false, vplinkKey: '', vplinkApi: 'https://vplink.in/api',
  logo: ''
};
const COLOR_KEYS = ['colorAccent', 'colorBg', 'colorCard', 'colorText'];
const INTERNAL_KEYS = ['logo', 'musicFileId', 'musicName', 'musicMime', 'musicVer',
  'bgHeadFileId', 'bgHeadMime', 'bgHeadName', 'bgHeadVer', 'bgPageFileId', 'bgPageMime', 'bgPageName', 'bgPageVer',
  'adsTop', 'adsBottom', 'adsGlobal', 'smartOn', 'smartLink', 'smartWait', 'vplinkOn', 'vplinkKey', 'vplinkApi'];
const MONET_PRIVATE = ['vplinkKey', 'vplinkApi'];
const MONET_FILE_ONLY = ['adsTop', 'adsBottom', 'adsGlobal', 'smartOn', 'smartLink', 'smartWait', 'vplinkOn'];
const BG_SLOTS = { head: 'bgHead', page: 'bgPage' };

/* ---------- default logo (logo.b64 + checksum) ---------- */
let LOGO_BUF = null;
try {
  const buf = Buffer.from(fs.readFileSync(path.join(__dirname, 'logo.b64'), 'utf8').trim(), 'base64');
  const want = fs.readFileSync(path.join(__dirname, 'logo.sha256'), 'utf8').trim();
  if (crypto.createHash('sha256').update(buf).digest('hex') === want) LOGO_BUF = buf;
  else console.error('logo.b64 checksum mismatch, SVG logo use hobe');
} catch (e) { console.error('logo load:', e.message); }

/* ---------- admin app icons (generated PNG, no libs) ---------- */
function crc32(buf) {
  let crc = 0xffffffff;
  for (let n = 0; n < buf.length; n++) {
    let c = (crc ^ buf[n]) & 0xff;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    crc = (crc >>> 8) ^ c;
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function pngChunk(type, data) {
  const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function makePng(n) {
  const row = n * 4 + 1, raw = Buffer.alloc(row * n);
  const bg = [11, 11, 11], yl = [252, 203, 0];
  const cov = (d, r) => Math.max(0, Math.min(1, (r - d) * n + 0.5));
  const mix = (a, b, t) => [0, 1, 2].map(i => a[i] + (b[i] - a[i]) * t);
  for (let y = 0; y < n; y++) {
    raw[y * row] = 0;
    for (let x = 0; x < n; x++) {
      const d = Math.hypot(x + 0.5 - n / 2, y + 0.5 - n / 2) / n;
      let c = bg;
      c = mix(c, yl, cov(d, 0.36)); c = mix(c, bg, cov(d, 0.2)); c = mix(c, yl, cov(d, 0.08));
      const o = y * row + 1 + x * 4;
      raw[o] = c[0]; raw[o + 1] = c[1]; raw[o + 2] = c[2]; raw[o + 3] = 255;
    }
  }
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(n, 0); ihdr.writeUInt32BE(n, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), pngChunk('IHDR', ihdr), pngChunk('IDAT', zlib.deflateSync(raw)), pngChunk('IEND', Buffer.alloc(0))]);
}
const ICONS = {};

/* ---------- storage: Supabase (via gateway) > Postgres (DATABASE_URL) > local JSON, + Telegram channel backup ---------- */
let db, pool = null, storageMode = 'file', storageError = '', TOKEN = '', seededFromEnv = false;
const tgFileCache = new Map(); // file_id -> { path, at }
async function kv(method, body) {
  const r = await fetch(KV_URL, {
    method, headers: { 'content-type': 'application/json', 'x-kv-secret': KV_SECRET },
    body: body ? JSON.stringify(body) : undefined, signal: AbortSignal.timeout(20000)
  });
  const t = await r.text(); let j = null; try { j = JSON.parse(t); } catch (e) {}
  if (!r.ok) throw new Error((j && j.error) || ('Supabase HTTP ' + r.status));
  return j;
}
async function connectPg() {
  const { Pool } = require('pg');
  const u = process.env.DATABASE_URL;
  const external = /@[^/]*\./.test(u);
  const tryOpts = external ? [{ rejectUnauthorized: false }, false] : [false, { rejectUnauthorized: false }];
  let lastErr;
  for (const ssl of tryOpts) {
    const p = new Pool({ connectionString: u, ssl, max: 4, connectionTimeoutMillis: 8000 });
    p.on('error', e => console.error('pg pool:', e.message));
    try {
      await p.query('CREATE TABLE IF NOT EXISTS kv (key TEXT PRIMARY KEY, value JSONB NOT NULL, updated_at TIMESTAMPTZ NOT NULL DEFAULT now())');
      return p;
    } catch (e) { lastErr = e; await p.end().catch(() => {}); }
  }
  throw lastErr;
}
async function initStore() {
  db = null;
  if (KV_URL && KV_SECRET) {
    try {
      const r = await kv('GET');
      let m = r.items || {};
      if (!Object.keys(m).length && process.env.DATABASE_URL) { // one-time copy from the old Render Postgres
        try {
          const p = await connectPg();
          const q = await p.query('SELECT key, value FROM kv');
          const old = {}; q.rows.forEach(x => { old[x.key] = x.value; });
          await p.end().catch(() => {});
          if (Object.keys(old).length) { await kv('POST', { items: old }); m = old; console.log('Render Postgres theke Supabase e data copy hoyeche'); }
        } catch (e) { console.error('purono data copy skip:', e.message); }
      }
      db = { settings: m.settings || {}, files: m.files || [], bot: m.bot || {} };
      storageMode = 'supabase';
      console.log('Storage: Supabase');
    } catch (e) { storageError = 'Supabase: ' + e.message; console.error('Supabase connect hoyni:', e.message); }
  }
  if (!db && process.env.DATABASE_URL) {
    try {
      const p = await connectPg();
      const r = await p.query('SELECT key, value FROM kv');
      const m = {}; r.rows.forEach(x => { m[x.key] = x.value; });
      pool = p; storageMode = 'postgres';
      db = { settings: m.settings || {}, files: m.files || [], bot: m.bot || {} };
      console.log('Storage: Postgres');
    } catch (e) { storageError = (storageError ? storageError + ' | ' : '') + e.message; console.error('Postgres connect hoyni:', e.message); }
  }
  if (!db) {
    if (fs.existsSync(DATA_FILE)) { try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) {} }
    if (!db) db = {};
    console.log('Storage: local JSON');
  }
  db.settings = { ...DEFAULTS, ...(db.settings || {}) };
  db.files = db.files || [];
  db.bot = db.bot || {};
  TOKEN = db.bot.token || process.env.BOT_TOKEN || '';
  // VPLINK_KEY env thakle ar panel e key na thakle, oita boshiye vplink dhap chalu kori
  if (process.env.VPLINK_KEY && !db.settings.vplinkKey) {
    db.settings.vplinkKey = process.env.VPLINK_KEY.trim();
    db.settings.vplinkOn = true;
    seededFromEnv = true;
  }
}
async function doPersist() {
  if (storageMode === 'supabase') {
    await kv('POST', { items: { settings: db.settings, files: db.files, bot: db.bot } });
  } else if (pool) {
    const c = await pool.connect();
    try {
      await c.query('BEGIN');
      for (const k of ['settings', 'files', 'bot']) {
        await c.query('INSERT INTO kv (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value, updated_at = now()', [k, JSON.stringify(db[k])]);
      }
      await c.query('COMMIT');
    } catch (e) { await c.query('ROLLBACK').catch(() => {}); throw e; }
    finally { c.release(); }
  } else {
    fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true });
    fs.writeFileSync(DATA_FILE, JSON.stringify(db));
  }
}
let chain = Promise.resolve();
function persist() { chain = chain.then(doPersist).catch(e => console.error('save:', e.message)); return chain; }
function saveLocal() { persist(); }
async function save(doBackup = true) { await persist(); if (doBackup) scheduleBackup(); }

/* ---------- telegram ---------- */
async function api(method, body, token = TOKEN) {
  if (!token) throw new Error('বট টোকেন সেট করা নেই');
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {})
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'টেলিগ্রাম এরর');
  return j.result;
}
/* file upload: HTTP/1.1 multipart (fetch/HTTP2 e boro file upload e "fetch failed" hoy) */
function tgMultipart(method, fields, fileField, fileName, buf, mime) {
  return new Promise((resolve, reject) => {
    if (!TOKEN) return reject(new Error('বট টোকেন সেট করা নেই'));
    const boundary = '----ca' + crypto.randomBytes(12).toString('hex');
    const parts = [];
    for (const [k, v] of Object.entries(fields)) parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${k}"\r\n\r\n${v}\r\n`));
    const safe = String(fileName || 'file').replace(/[^\w.\-]+/g, '_').slice(-80) || 'file';
    parts.push(Buffer.from(`--${boundary}\r\nContent-Disposition: form-data; name="${fileField}"; filename="${safe}"\r\nContent-Type: ${mime || 'application/octet-stream'}\r\n\r\n`));
    parts.push(buf);
    parts.push(Buffer.from(`\r\n--${boundary}--\r\n`));
    const body = Buffer.concat(parts);
    const req = https.request({
      hostname: 'api.telegram.org', path: `/bot${TOKEN}/${method}`, method: 'POST',
      headers: { 'Content-Type': 'multipart/form-data; boundary=' + boundary, 'Content-Length': body.length }
    }, (res) => {
      const ch = [];
      res.on('data', d => ch.push(d));
      res.on('end', () => {
        let j; try { j = JSON.parse(Buffer.concat(ch).toString()); } catch (e) { return reject(new Error('টেলিগ্রামের উত্তর বোঝা যায়নি (HTTP ' + res.statusCode + ')')); }
        if (!j.ok) { const e = new Error(j.description || 'টেলিগ্রাম এরর'); e.tg = true; return reject(e); }
        resolve(j.result);
      });
    });
    req.setTimeout(180000, () => req.destroy(new Error('আপলোড টাইমআউট')));
    req.on('error', reject);
    req.write(body); req.end();
  });
}
const publicUrl = () => ENV_URL || db.bot.publicUrl || '';

let bt = null;
function scheduleBackup() { clearTimeout(bt); bt = setTimeout(() => backup().catch(e => console.error('backup:', e.message)), 4000); }
async function backup() {
  const b = db.bot;
  if (!TOKEN || !b.storageChat) return;
  const buf = Buffer.from(JSON.stringify({ v: 1, settings: { ...db.settings, vplinkKey: '' }, files: db.files, savedAt: Date.now() }));
  const cap = '🗄 CODEX AYAT ব্যাকআপ (এটা ডিলিট করবেন না)';
  if (b.backupMsgId) {
    try {
      await tgMultipart('editMessageMedia', { chat_id: String(b.storageChat), message_id: String(b.backupMsgId), media: JSON.stringify({ type: 'document', media: 'attach://file', caption: cap }) }, 'file', BACKUP_NAME, buf, 'application/json');
      b.lastBackup = Date.now(); saveLocal(); return;
    } catch (e) { if (/not modified/i.test(e.message)) return; }
  }
  const m = await tgMultipart('sendDocument', { chat_id: String(b.storageChat), caption: cap, disable_content_type_detection: 'true' }, 'document', BACKUP_NAME, buf, 'application/json');
  b.backupMsgId = m.message_id; b.lastBackup = Date.now(); saveLocal();
  await api('pinChatMessage', { chat_id: b.storageChat, message_id: m.message_id, disable_notification: true }).catch(() => {});
}
async function restore() {
  const b = db.bot;
  if (!TOKEN || !b.storageChat) throw new Error('আগে বট কানেক্ট করুন আর চ্যানেলে বটকে অ্যাডমিন করুন');
  const c = await api('getChat', { chat_id: b.storageChat });
  const pm = c.pinned_message, d = pm && pm.document;
  if (!d || d.file_name !== BACKUP_NAME) throw new Error('চ্যানেলে কোনো ব্যাকআপ পাওয়া যায়নি');
  const f = await api('getFile', { file_id: d.file_id });
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`);
  const snap = await r.json();
  db.settings = { ...DEFAULTS, ...(snap.settings || {}), vplinkKey: db.settings.vplinkKey || '' };
  db.files = snap.files || [];
  b.backupMsgId = pm.message_id;
  tgFileCache.clear();
  saveLocal();
  return db.files.length;
}
async function startBot(origin) {
  if (!TOKEN) return;
  const me = await api('getMe');
  db.bot.username = me.username;
  const base = ENV_URL || origin || db.bot.publicUrl;
  if (base) {
    db.bot.publicUrl = base;
    await api('setWebhook', { url: `${base}/tg/${HOOK}`, allowed_updates: ['message', 'channel_post', 'my_chat_member'] });
  }
  saveLocal();
}

async function tgUpload(buf, name, caption) {
  if (!TOKEN) throw new Error('আগে বট ট্যাব থেকে বট কানেক্ট করুন');
  if (!db.bot.storageChat) throw new Error('স্টোরেজ চ্যানেল কানেক্ট হয়নি। বটকে চ্যানেলে অ্যাডমিন করুন');
  const fields = { chat_id: String(db.bot.storageChat), caption: MARK + (caption || ''), disable_content_type_detection: 'true' };
  let m, lastErr;
  for (let i = 0; i < 3 && !m; i++) {
    try { m = await tgMultipart('sendDocument', fields, 'document', name, buf); }
    catch (e) { lastErr = e; console.error('tgUpload try ' + (i + 1) + ':', e.message, e.code || ''); if (e.tg) break; await new Promise(r => setTimeout(r, 1500)); }
  }
  if (!m) throw new Error('আপলোড হয়নি: ' + (lastErr ? lastErr.message : 'অজানা এরর'));
  // video/audio hole telegram "document" er jaygay video/audio dey, tai sob ta dekhi
  const x = m.document || m.video || m.audio || m.animation || m.voice || (m.photo && m.photo[m.photo.length - 1]);
  if (!x) throw new Error('টেলিগ্রামের উত্তরে ফাইলের আইডি পাওয়া যায়নি');
  return { id: x.file_id, uq: x.file_unique_id };
}
const KINDS = { document: 'sendDocument', video: 'sendVideo', audio: 'sendAudio', photo: 'sendPhoto', voice: 'sendVoice', animation: 'sendAnimation' };
function parseFid(s) {
  const i = s.indexOf(':');
  if (i > 0 && KINDS[s.slice(0, i)]) return [s.slice(0, i), s.slice(i + 1)];
  return ['document', s];
}
async function deliver(chat, f) {
  if (f.type === 'link') return api('sendMessage', { chat_id: chat, text: `📥 ${f.title}\n${f.url}` });
  const [kind, id] = parseFid(f.fileId);
  const cap = (f.title + (f.note ? '\n\n' + f.note : '')).slice(0, 1000);
  return api(KINDS[kind], { chat_id: chat, [kind]: id, caption: cap });
}
const botName = () => db.bot.username || '';
const newId = () => crypto.randomBytes(4).toString('hex').slice(0, 6);
const nextOrder = () => Math.max(0, ...db.files.map(x => x.order || 0)) + 1;

/* stream a file stored in the Telegram storage channel (music, background video/image) over HTTP/1.1 */
async function tgFilePath(id) {
  const c = tgFileCache.get(id);
  if (c && Date.now() - c.at < 40 * 60 * 1000) return c.path;
  const f = await api('getFile', { file_id: id });
  tgFileCache.set(id, { path: f.file_path, at: Date.now() });
  return f.file_path;
}
async function proxyTg(req, res, id, mime) {
  try {
    if (!id || !TOKEN) return res.sendStatus(404);
    const p = await tgFilePath(id);
    const headers = {}; if (req.headers.range) headers.Range = req.headers.range;
    const up = https.request({ hostname: 'api.telegram.org', path: `/file/bot${TOKEN}/${p}`, method: 'GET', headers }, (r) => {
      if (r.statusCode !== 200 && r.statusCode !== 206) { tgFileCache.delete(id); r.resume(); if (!res.headersSent) res.sendStatus(502); return; }
      res.status(r.statusCode);
      res.set('Content-Type', mime || 'application/octet-stream');
      res.set('Accept-Ranges', 'bytes');
      ['content-length', 'content-range'].forEach(k => { if (r.headers[k]) res.set(k, r.headers[k]); });
      res.set('Cache-Control', 'public, max-age=3600');
      r.on('error', () => res.destroy());
      res.on('close', () => r.destroy());
      r.pipe(res);
    });
    up.on('error', () => { if (!res.headersSent) res.sendStatus(502); else res.destroy(); });
    up.setTimeout(30000, () => up.destroy());
    up.end();
  } catch (e) { if (!res.headersSent) res.sendStatus(502); }
}

/* ---------- download sessions (smart link -> vplink -> bot) ---------- */
const sessions = new Map(); // sid -> { fid, created, token, step, passed, used }
const tokens = new Map();   // token -> sid
const SESSION_TTL = 40 * 60 * 1000;
const rate = {};
function limited(req, max) {
  const ip = String(req.headers['x-forwarded-for'] || req.ip).split(',')[0].trim();
  const now = Date.now();
  const a = rate[ip] = (rate[ip] || []).filter(t => t > now - 60000);
  if (a.length >= max) return true;
  a.push(now); return false;
}
setInterval(() => {
  const now = Date.now();
  for (const [sid, s] of sessions) if (now - s.created > SESSION_TTL) { sessions.delete(sid); tokens.delete(s.token); }
  for (const ip of Object.keys(rate)) { rate[ip] = rate[ip].filter(t => t > now - 60000); if (!rate[ip].length) delete rate[ip]; }
}, 60000).unref();

async function shorten(dest, force) {
  const s = db.settings;
  if (!force && !s.vplinkOn) return null;
  if (!s.vplinkKey) return null;
  try {
    const u = new URL(s.vplinkApi || 'https://vplink.in/api');
    u.searchParams.set('api', s.vplinkKey); u.searchParams.set('url', dest); u.searchParams.set('format', 'text');
    const r = await fetch(u, { signal: AbortSignal.timeout(8000) });
    const t = (await r.text()).trim();
    if (/^https?:\/\/\S+$/.test(t)) return t;
    try { const j = JSON.parse(t); const v = j.shortenedUrl || j.shortedUrl || j.short || j.shorturl || j.link || j.url; if (v && /^https?:\/\//.test(v)) return v; } catch (e) {}
    console.error('vplink response bujha jayni:', t.slice(0, 200));
  } catch (e) { console.error('vplink:', e.message); }
  return null;
}

function mediaOf(m) {
  if (m.document) return { kind: 'document', id: m.document.file_id, uq: m.document.file_unique_id, name: m.document.file_name };
  if (m.video) return { kind: 'video', id: m.video.file_id, uq: m.video.file_unique_id, name: m.video.file_name };
  if (m.audio) return { kind: 'audio', id: m.audio.file_id, uq: m.audio.file_unique_id, name: m.audio.file_name || m.audio.title };
  if (m.animation) return { kind: 'animation', id: m.animation.file_id, uq: m.animation.file_unique_id, name: m.animation.file_name };
  if (m.voice) return { kind: 'voice', id: m.voice.file_id, uq: m.voice.file_unique_id, name: 'Voice' };
  if (m.photo && m.photo.length) { const p = m.photo[m.photo.length - 1]; return { kind: 'photo', id: p.file_id, uq: p.file_unique_id, name: 'Photo' }; }
  return null;
}

async function onUpdate(u) {
  const b = db.bot;

  /* bot added/removed as channel admin -> storage channel */
  const mc = u.my_chat_member;
  if (mc) {
    if (mc.chat.type !== 'channel') return;
    const st = mc.new_chat_member.status;
    if (st === 'administrator') {
      const changed = b.storageChat !== mc.chat.id;
      b.storageChat = mc.chat.id; b.storageTitle = mc.chat.title || '';
      if (changed) b.backupMsgId = 0;
      saveLocal();
      if (!db.files.length) await restore().catch(() => {});
      if (mc.old_chat_member.status !== 'administrator') {
        await api('sendMessage', { chat_id: mc.chat.id, text: '✅ CODEX AYAT বট কানেক্ট হয়েছে। এখন এই চ্যানেলে ফাইল আপলোড/ফরওয়ার্ড করলে ওয়েবসাইটে নিজে থেকে যোগ হবে।' }).catch(() => {});
      }
      scheduleBackup();
    } else if ((st === 'left' || st === 'kicked') && mc.chat.id === b.storageChat) {
      b.storageChat = 0; b.storageTitle = ''; b.backupMsgId = 0; saveLocal();
    }
    return;
  }

  /* file posted/forwarded in storage channel -> auto add to website */
  const cp = u.channel_post;
  if (cp) {
    if (!b.storageChat) {
      b.storageChat = cp.chat.id; b.storageTitle = cp.chat.title || ''; b.backupMsgId = 0; saveLocal();
      if (!db.files.length) await restore().catch(() => {});
    }
    if (cp.chat.id !== b.storageChat) return;
    const md = mediaOf(cp);
    if (!md || md.name === BACKUP_NAME) return;
    if ((cp.caption || '').startsWith(MARK)) return;
    if (db.files.some(f => f.uq === md.uq)) return;
    const title = ((cp.caption || '').split('\n')[0] || md.name || 'File').trim().slice(0, 120);
    db.files.push({ id: newId(), title, password: 'NO', note: '', type: 'tg', fileId: `${md.kind}:${md.id}`, uq: md.uq, downloads: 0, createdAt: Date.now(), order: nextOrder() });
    await save();
    return;
  }

  /* private chat with the bot */
  const m = u.message; if (!m) return;
  const chat = m.chat.id, text = m.text || '';
  if (text.startsWith('/id')) return api('sendMessage', { chat_id: chat, text: 'Chat ID: ' + chat });
  if (text.startsWith('/start')) {
    const p = (text.split(' ')[1] || '');
    if (p.startsWith('t_')) {
      const token = p.slice(2), sid = tokens.get(token), s = sid && sessions.get(sid);
      if (!s || !s.passed || s.used || Date.now() - s.created > SESSION_TTL) {
        return api('sendMessage', { chat_id: chat, text: '❌ লিংকের মেয়াদ শেষ বা অবৈধ। ওয়েবসাইটে গিয়ে আবার ডাউনলোড চাপুন।' });
      }
      const f = db.files.find(x => x.id === s.fid);
      if (!f) return api('sendMessage', { chat_id: chat, text: '❌ ফাইল পাওয়া যায়নি।' });
      s.used = true;
      try { await deliver(chat, f); } catch (e) { s.used = false; throw e; }
      f.downloads = (f.downloads || 0) + 1; save(false);
      return;
    }
    const s = db.settings, url = publicUrl();
    return api('sendMessage', {
      chat_id: chat, text: `👋 ${s.siteName} অফিশিয়াল ফাইল বটে স্বাগতম!\nফাইল পেতে ওয়েবসাইটের ডাউনলোড বাটনে ক্লিক করুন।`,
      reply_markup: { inline_keyboard: [[
        ...(url ? [{ text: '🌐 ওয়েবসাইট', url }] : []),
        ...(s.telegram ? [{ text: 'টেলিগ্রাম', url: s.telegram }] : [])
      ]].filter(r => r.length) }
    });
  }
}

/* ---------- auth ---------- */
const sign = (exp) => exp + '.' + crypto.createHmac('sha256', SECRET).update(String(exp)).digest('hex');
function valid(tok) {
  if (!tok) return false;
  const [e, h] = tok.split('.');
  if (!e || !h || Number(e) < Date.now()) return false;
  const x = sign(e).split('.')[1];
  return h.length === x.length && crypto.timingSafeEqual(Buffer.from(h), Buffer.from(x));
}
function getCookie(req, n) {
  const m = (req.headers.cookie || '').split(';').map(s => s.trim()).find(s => s.startsWith(n + '='));
  return m ? decodeURIComponent(m.slice(n.length + 1)) : '';
}
const auth = (req, res, next) => valid(getCookie(req, 'adm')) ? next() : res.status(401).json({ error: 'আগে লগইন করুন' });
const tries = {};

/* ---------- app ---------- */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const jsonBody = express.json({ limit: '1mb' });
const wrap = (fn) => (req, res) => fn(req, res).catch(e => { console.error('api error:', req.method, req.path, e.message); res.status(400).json({ error: e.message }); });
const originOf = (req) => publicUrl() || `${String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0]}://${req.get('host')}`;

app.get('/healthz', (q, r) => r.send('ok'));
app.post('/tg/:t', jsonBody, (req, res) => {
  res.sendStatus(200);
  if (req.params.t !== HOOK || !TOKEN) return;
  onUpdate(req.body).catch(e => console.error('bot:', e.message));
});

function bgInfo(k) {
  const s = db.settings;
  if (s[k + 'FileId']) return { src: `/bg/${k === 'bgHead' ? 'head' : 'page'}?v=${s[k + 'Ver'] || 0}`, kind: /^video\//.test(s[k + 'Mime'] || '') ? 'video' : 'image' };
  const u = s[k + 'Url'];
  if (u) return { src: u, kind: /\.(mp4|webm|mov|m4v|ogv)(\?|#|$)/i.test(u) ? 'video' : 'image' };
  return { src: '', kind: '' };
}
const pubSettings = (forFile) => {
  const s = { ...db.settings, logo: db.settings.logo || '/logo.jpg', bot: botName() };
  s.musicSrc = s.musicFileId ? '/music?v=' + (s.musicVer || 0) : (s.musicUrl || '');
  const h = bgInfo('bgHead'), p = bgInfo('bgPage');
  s.bgHeadSrc = h.src; s.bgHeadKind = h.kind; s.bgPageSrc = p.src; s.bgPageKind = p.kind;
  ['musicFileId', 'musicMime', 'bgHeadFileId', 'bgHeadMime', 'bgHeadName', 'bgPageFileId', 'bgPageMime', 'bgPageName', 'bgHeadUrl', 'bgPageUrl'].forEach(k => delete s[k]);
  MONET_PRIVATE.forEach(k => delete s[k]);
  if (!forFile) MONET_FILE_ONLY.forEach(k => delete s[k]);
  return s;
};
const sorted = () => db.files.slice().sort((a, b) => (a.order || 0) - (b.order || 0));

app.get('/api/public', (q, r) => r.json({ settings: pubSettings(false), files: sorted().map(f => ({ id: f.id, title: f.title })) }));
app.get('/api/file/:id', (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: 'not found' });
  res.json({ settings: pubSettings(true), file: { id: f.id, title: f.title, password: f.password || 'NO', note: f.note || '' } });
});

/* download flow: start -> (smart link wait) -> step -> (vplink) -> /dl/:token -> bot */
app.post('/api/dl/start', jsonBody, (req, res) => {
  if (limited(req, 20)) return res.status(429).json({ error: 'অনেক বেশি রিকোয়েস্ট। কিছুক্ষণ পর আবার চেষ্টা করুন' });
  const f = db.files.find(x => x.id === String(req.body.id || ''));
  if (!f) return res.status(404).json({ error: 'ফাইল পাওয়া যায়নি' });
  if (sessions.size > 20000) return res.status(503).json({ error: 'সার্ভার ব্যস্ত, একটু পর আবার চেষ্টা করুন' });
  const sid = crypto.randomBytes(12).toString('hex'), token = crypto.randomBytes(16).toString('hex');
  sessions.set(sid, { fid: f.id, created: Date.now(), token, step: false, passed: false, used: false });
  tokens.set(token, sid);
  res.json({ sid });
});
app.post('/api/dl/step', jsonBody, wrap(async (req, res) => {
  if (limited(req, 20)) throw new Error('অনেক বেশি রিকোয়েস্ট। কিছুক্ষণ পর আবার চেষ্টা করুন');
  const s = sessions.get(String(req.body.sid || ''));
  if (!s || Date.now() - s.created > SESSION_TTL) throw new Error('সেশন শেষ হয়ে গেছে। আবার ডাউনলোড চাপুন');
  const st = db.settings;
  const wait = (st.smartOn && st.smartLink) ? (Number(st.smartWait) || 10) : 0;
  if (Date.now() - s.created < wait * 1000 - 1500) throw new Error('আপনি নির্ধারিত সময়ের আগে ফিরে এসেছেন। আবার ডাউনলোড চাপুন');
  s.step = true;
  const dest = `${originOf(req)}/dl/${s.token}`;
  const short = await shorten(dest);
  res.json({ next: short || dest });
}));
app.get('/dl/:token', wrap(async (req, res) => {
  const sid = tokens.get(req.params.token), s = sid && sessions.get(sid);
  if (!s || !s.step || s.used || Date.now() - s.created > SESSION_TTL) {
    return res.status(410).send('<meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><body style="background:#000;color:#fff;font-family:sans-serif;text-align:center;padding:40px"><h2>❌ লিংকের মেয়াদ শেষ বা অবৈধ</h2><p>ওয়েবসাইটে গিয়ে আবার ডাউনলোড চাপুন।</p><a style="color:#fccb00" href="/">হোমে যান</a></body>');
  }
  const f = db.files.find(x => x.id === s.fid);
  if (!f) return res.status(404).send('File not found');
  if (f.type === 'link') { s.used = true; f.downloads = (f.downloads || 0) + 1; save(false); return res.redirect(f.url); }
  const b = botName();
  if (!b) return res.status(500).send('Bot not connected');
  s.passed = true;
  res.redirect(`https://t.me/${b}?start=t_${s.token}`);
}));
app.get('/go/:id', (req, res) => res.redirect('/f/' + encodeURIComponent(req.params.id)));

/* media streams (files live in the Telegram storage channel) */
app.get('/music', (req, res) => proxyTg(req, res, db.settings.musicFileId, db.settings.musicMime || 'audio/mpeg'));
app.get('/bg/:slot', (req, res) => {
  const k = BG_SLOTS[req.params.slot];
  if (!k) return res.sendStatus(404);
  proxyTg(req, res, db.settings[k + 'FileId'], db.settings[k + 'Mime']);
});

/* admin app icons */
app.get('/icon-:size(192|512).png', (req, res) => {
  const n = Number(req.params.size);
  if (!ICONS[n]) ICONS[n] = makePng(n);
  res.set('Cache-Control', 'public, max-age=86400').type('image/png').send(ICONS[n]);
});

/* admin */
app.post('/api/admin/login', jsonBody, (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Render এ ADMIN_PASSWORD সেট করুন' });
  const ip = req.headers['x-forwarded-for'] || req.ip;
  const t = tries[ip] = (tries[ip] || []).filter(x => x > Date.now() - 600000);
  if (t.length >= 10) return res.status(429).json({ error: 'অনেকবার ভুল হয়েছে। ১০ মিনিট পরে আবার চেষ্টা করুন।' });
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { t.push(Date.now()); return res.status(401).json({ error: 'পাসওয়ার্ড ভুল' }); }
  const exp = Date.now() + 7 * 864e5;
  const https = (req.headers['x-forwarded-proto'] || req.protocol) === 'https';
  res.setHeader('Set-Cookie', `adm=${encodeURIComponent(sign(exp))}; HttpOnly; Path=/; Max-Age=${7 * 86400}; SameSite=Strict${https ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (q, res) => { res.setHeader('Set-Cookie', 'adm=; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/admin/data', auth, (q, res) => res.json({
  settings: { ...db.settings, musicFileId: undefined, bgHeadFileId: undefined, bgPageFileId: undefined, vplinkKey: '', vplinkKeySet: !!db.settings.vplinkKey }, files: sorted(),
  bot: { token: !!TOKEN, username: botName(), channel: !!db.bot.storageChat, channelTitle: db.bot.storageTitle || '', lastBackup: db.bot.lastBackup || 0, url: publicUrl() },
  storage: { mode: storageMode === 'supabase' ? 'postgres' : storageMode, provider: storageMode, wanted: !!(process.env.DATABASE_URL || KV_URL), error: storageError }
}));
app.put('/api/admin/settings', auth, jsonBody, wrap(async (req, res) => {
  for (const k of Object.keys(DEFAULTS)) {
    if (INTERNAL_KEYS.includes(k) || !(k in req.body)) continue;
    if (COLOR_KEYS.includes(k)) { if (/^#[0-9a-fA-F]{6}$/.test(String(req.body[k]))) db.settings[k] = String(req.body[k]).toLowerCase(); continue; }
    if (k === 'musicVolume') { const v = Math.round(Number(req.body[k])); if (v >= 0 && v <= 100) db.settings[k] = String(v); continue; }
    if (k === 'bgHeadDim' || k === 'bgPageDim') { const v = Math.round(Number(req.body[k])); if (v >= 0 && v <= 90) db.settings[k] = String(v); continue; }
    if (k === 'bgHeadUrl' || k === 'bgPageUrl') {
      const v = String(req.body[k] || '').trim();
      if (v && !/^https?:\/\//.test(v)) throw new Error('ব্যাকগ্রাউন্ড লিংক http/https দিয়ে শুরু হতে হবে');
      db.settings[k] = v.slice(0, 500);
      if (v) { const p = k.slice(0, -3); Object.assign(db.settings, { [p + 'FileId']: '', [p + 'Mime']: '', [p + 'Name']: '', [p + 'Ver']: (db.settings[p + 'Ver'] || 0) + 1 }); }
      continue;
    }
    db.settings[k] = typeof DEFAULTS[k] === 'boolean' ? !!req.body[k] : String(req.body[k]).slice(0, 500);
  }
  await save(); res.json({ ok: true });
}));

/* ads + smart link + vplink settings */
app.put('/api/admin/monet', auth, jsonBody, wrap(async (req, res) => {
  const b = req.body, s = db.settings;
  const cleanAds = (a) => Array.isArray(a) ? a.map(x => String(x || '').slice(0, 6000)).filter(x => x.trim()).slice(0, 8) : [];
  const okUrl = (v) => !v || /^https?:\/\//.test(v);
  if ('adsTop' in b) s.adsTop = cleanAds(b.adsTop);
  if ('adsBottom' in b) s.adsBottom = cleanAds(b.adsBottom);
  if ('adsGlobal' in b) s.adsGlobal = String(b.adsGlobal || '').slice(0, 8000);
  if ('smartOn' in b) s.smartOn = !!b.smartOn;
  if ('smartLink' in b) { const v = String(b.smartLink || '').trim(); if (!okUrl(v)) throw new Error('স্মার্ট লিংক http/https দিয়ে শুরু হতে হবে'); s.smartLink = v.slice(0, 1000); }
  if ('smartWait' in b) { const n = Math.round(Number(b.smartWait)); if (n >= 3 && n <= 60) s.smartWait = String(n); }
  if ('vplinkOn' in b) s.vplinkOn = !!b.vplinkOn;
  if (b.vplinkKey) s.vplinkKey = String(b.vplinkKey).trim().slice(0, 200);
  if ('vplinkApi' in b) { const v = String(b.vplinkApi || '').trim(); if (!okUrl(v)) throw new Error('API URL http/https দিয়ে শুরু হতে হবে'); s.vplinkApi = (v || 'https://vplink.in/api').slice(0, 300); }
  await save(); res.json({ ok: true });
}));
app.post('/api/admin/vplink-test', auth, jsonBody, wrap(async (req, res) => {
  if (!db.settings.vplinkKey) throw new Error('আগে API কী সেভ করুন');
  const short = await shorten(originOf(req) + '/', true);
  if (!short) throw new Error('API থেকে শর্ট লিংক পাওয়া যায়নি। API কী আর API URL ঠিক আছে কি দেখুন');
  res.json({ ok: true, short });
}));

app.post('/api/admin/logo', auth, upload.single('logo'), wrap(async (req, res) => {
  if (!req.file) throw new Error('একটা ছবি দিন');
  if (!/^image\//.test(req.file.mimetype) || req.file.size > 1.5 * 1024 * 1024) throw new Error('ছবি হতে হবে, সর্বোচ্চ ১.৫MB');
  db.settings.logo = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
  await save(); res.json({ ok: true });
}));
app.delete('/api/admin/logo', auth, wrap(async (q, res) => { db.settings.logo = ''; await save(); res.json({ ok: true }); }));

/* background music upload (stored in the storage channel) */
app.post('/api/admin/music', auth, upload.single('music'), wrap(async (req, res) => {
  const f = req.file;
  if (!f) throw new Error('একটা মিউজিক ফাইল সিলেক্ট করুন');
  const isAudio = /^audio\//.test(f.mimetype);
  if (!isAudio && !/\.(mp3|m4a|ogg|wav|aac)$/i.test(f.originalname)) throw new Error('অডিও ফাইল (MP3) দিন');
  if (f.size > 20 * 1024 * 1024) throw new Error('মিউজিক ফাইল সর্বোচ্চ ২০MB হতে পারবে');
  const r = await tgUpload(f.buffer, f.originalname, '🎵 ব্যাকগ্রাউন্ড মিউজিক');
  Object.assign(db.settings, { musicFileId: r.id, musicName: f.originalname.slice(0, 100), musicMime: isAudio ? f.mimetype : 'audio/mpeg', musicVer: (db.settings.musicVer || 0) + 1 });
  tgFileCache.clear();
  await save(); res.json({ ok: true, name: db.settings.musicName });
}));
app.delete('/api/admin/music', auth, wrap(async (q, res) => {
  Object.assign(db.settings, { musicFileId: '', musicName: '', musicMime: '', musicVer: (db.settings.musicVer || 0) + 1 });
  tgFileCache.clear();
  await save(); res.json({ ok: true });
}));

/* background video/image upload: slot = head (hero box) | page (whole website) */
app.post('/api/admin/bg/:slot', auth, upload.single('media'), wrap(async (req, res) => {
  const k = BG_SLOTS[req.params.slot];
  if (!k) throw new Error('স্লট পাওয়া যায়নি');
  const f = req.file;
  if (!f) throw new Error('একটা ভিডিও বা ছবি সিলেক্ট করুন');
  const isVid = /^video\//.test(f.mimetype), isImg = /^image\//.test(f.mimetype);
  if (!isVid && !isImg) throw new Error('শুধু ভিডিও (MP4/WebM) বা ছবি দিন');
  if (f.size > 20 * 1024 * 1024) throw new Error('ফাইল সর্বোচ্চ ২০MB হতে পারবে। ছোট করে কমপ্রেস করুন');
  const r = await tgUpload(f.buffer, f.originalname, '🎬 ওয়েবসাইট ব্যাকগ্রাউন্ড');
  Object.assign(db.settings, { [k + 'FileId']: r.id, [k + 'Mime']: f.mimetype, [k + 'Name']: f.originalname.slice(0, 100), [k + 'Ver']: (db.settings[k + 'Ver'] || 0) + 1, [k + 'Url']: '' });
  tgFileCache.clear();
  await save(); res.json({ ok: true });
}));
app.delete('/api/admin/bg/:slot', auth, wrap(async (req, res) => {
  const k = BG_SLOTS[req.params.slot];
  if (!k) throw new Error('স্লট পাওয়া যায়নি');
  Object.assign(db.settings, { [k + 'FileId']: '', [k + 'Mime']: '', [k + 'Name']: '', [k + 'Url']: '', [k + 'Ver']: (db.settings[k + 'Ver'] || 0) + 1 });
  tgFileCache.clear();
  await save(); res.json({ ok: true });
}));

/* bot connect from panel */
app.post('/api/admin/bot', auth, jsonBody, wrap(async (req, res) => {
  const t = String(req.body.token || '').trim();
  if (/^-?\d{8,}$/.test(t)) throw new Error('এটা চ্যানেল আইডি। টোকেন না, এটা নিচের "চ্যানেল আইডি" ঘরে দিন');
  if (!/^\d+:[\w-]{30,}$/.test(t)) throw new Error('টোকেনের ফরম্যাট ঠিক নয়। BotFather থেকে পুরো টোকেন কপি করুন (যেমন 123456789:AAH...)');
  const me = await api('getMe', {}, t);
  TOKEN = t; db.bot.token = t; db.bot.username = me.username;
  const proto = String(req.headers['x-forwarded-proto'] || req.protocol).split(',')[0];
  await startBot(`${proto}://${req.get('host')}`);
  if (db.bot.storageChat && !db.files.length) await restore().catch(() => {});
  res.json({ ok: true, username: me.username });
}));
app.delete('/api/admin/bot', auth, wrap(async (q, res) => {
  if (TOKEN) await api('deleteWebhook', {}).catch(() => {});
  TOKEN = ''; db.bot.token = ''; db.bot.username = ''; saveLocal(); res.json({ ok: true });
}));
/* storage channel: manual connect by channel id */
app.post('/api/admin/channel', auth, jsonBody, wrap(async (req, res) => {
  const id = String(req.body.chatId || '').trim();
  if (!/^-\d{6,}$/.test(id)) throw new Error('চ্যানেল আইডি ঠিক নয়। এটা -100 দিয়ে শুরু হয় (যেমন -1001234567890)');
  if (!TOKEN) throw new Error('আগে বট কানেক্ট করুন');
  const c = await api('getChat', { chat_id: Number(id) }).catch(() => { throw new Error('চ্যানেল পাওয়া যায়নি। বটকে চ্যানেলে অ্যাডমিন করেছেন তো? আইডি ঠিক আছে কি দেখুন'); });
  if (c.type !== 'channel') throw new Error('এটা চ্যানেল নয়');
  const me = await api('getMe');
  const m = await api('getChatMember', { chat_id: c.id, user_id: me.id }).catch(() => null);
  if (!m || (m.status !== 'administrator' && m.status !== 'creator')) throw new Error('বট এই চ্যানেলের অ্যাডমিন নয়। অ্যাডমিন বানান (সব পারমিশন অন)');
  if (db.bot.storageChat !== c.id) db.bot.backupMsgId = 0;
  db.bot.storageChat = c.id; db.bot.storageTitle = c.title || '';
  saveLocal();
  if (!db.files.length) await restore().catch(() => {});
  scheduleBackup();
  res.json({ ok: true, title: c.title || '' });
}));
app.post('/api/admin/restore', auth, wrap(async (q, res) => { const n = await restore(); res.json({ ok: true, files: n }); }));
app.post('/api/admin/backup', auth, wrap(async (q, res) => { await backup(); res.json({ ok: true }); }));

async function fillFile(f, b, file) {
  if (b.title !== undefined) f.title = String(b.title).trim().slice(0, 120);
  if (!f.title) throw new Error('টাইটেল দিন');
  f.password = String(b.password || 'NO').slice(0, 60);
  f.note = String(b.note || '').slice(0, 500);
  const src = b.source || 'keep';
  if (src === 'upload') {
    if (!file) throw new Error('একটা ফাইল সিলেক্ট করুন');
    const r = await tgUpload(file.buffer, file.originalname, f.title);
    f.fileId = 'document:' + r.id; f.uq = r.uq; f.type = 'tg'; delete f.url;
  } else if (src === 'link') {
    if (!/^https?:\/\//.test(b.url || '')) throw new Error('সঠিক লিংক দিন (http/https)');
    f.url = b.url.trim(); f.type = 'link'; delete f.fileId;
  } else if (!f.type) throw new Error('ফাইলের সোর্স সিলেক্ট করুন');
}
app.post('/api/admin/files', auth, upload.single('file'), wrap(async (req, res) => {
  const f = { id: newId(), downloads: 0, createdAt: Date.now(), order: nextOrder() };
  await fillFile(f, req.body, req.file);
  db.files.push(f); await save(); res.json({ ok: true, id: f.id });
}));
app.put('/api/admin/files/:id', auth, upload.single('file'), wrap(async (req, res) => {
  const f = db.files.find(x => x.id === req.params.id); if (!f) throw new Error('ফাইল পাওয়া যায়নি');
  await fillFile(f, req.body, req.file); await save(); res.json({ ok: true });
}));
app.delete('/api/admin/files/:id', auth, wrap(async (req, res) => {
  db.files = db.files.filter(x => x.id !== req.params.id); await save(); res.json({ ok: true });
}));
app.post('/api/admin/files/:id/move', auth, jsonBody, wrap(async (req, res) => {
  const l = sorted(), i = l.findIndex(x => x.id === req.params.id), j = i + (req.body.dir === 'up' ? -1 : 1);
  if (i < 0 || j < 0 || j >= l.length) return res.json({ ok: true });
  [l[i], l[j]] = [l[j], l[i]]; l.forEach((x, n) => x.order = n + 1);
  await save(); res.json({ ok: true });
}));

app.get('/f/:id', (q, r) => r.sendFile(path.join(__dirname, 'public', 'file.html')));
app.get('/admin', (q, r) => r.sendFile(path.join(__dirname, 'public', 'admin.html')));
/* logo.jpg: public/ e thakle oita, na hole embedded logo, na hole SVG */
app.get('/logo.jpg', (q, r, next) => {
  if (fs.existsSync(path.join(__dirname, 'public', 'logo.jpg'))) return next();
  if (LOGO_BUF) { r.set('Cache-Control', 'public, max-age=3600'); return r.type('image/jpeg').send(LOGO_BUF); }
  r.sendFile(path.join(__dirname, 'public', 'logo.svg'));
});
app.use(express.static(path.join(__dirname, 'public')));

process.on('SIGTERM', async () => { try { await persist(); } catch (e) {} process.exit(0); });

(async () => {
  await initStore();
  app.listen(PORT, () => {
    console.log('Running on ' + PORT + ' | storage: ' + storageMode + ' | logo: ' + (LOGO_BUF ? 'embedded ok' : 'svg fallback') + ' | vplink: ' + (db.settings.vplinkKey ? (db.settings.vplinkOn ? 'on' : 'key set, off') : 'no key'));
    if (seededFromEnv) { console.log('VPLINK_KEY env theke vplink chalu kora hoyeche'); saveLocal(); }
    if (!ADMIN_PASSWORD) console.log('WARNING: ADMIN_PASSWORD set kora nai');
    if (TOKEN) startBot().then(async () => { if (db.bot.storageChat && !db.files.length) await restore().catch(() => {}); }).catch(e => console.error('startBot:', e.message));
    // free instance ghumiye na jay, tai nijeke ping
    setInterval(() => { const u = publicUrl(); if (u) fetch(u + '/healthz').catch(() => {}); }, 10 * 60 * 1000);
    // Supabase free project pause na hoy, tai 6 ghonta por por database e kaj kori
    setInterval(() => { if (storageMode === 'supabase') kv('GET').catch(e => console.error('supabase ping:', e.message)); }, 6 * 3600 * 1000);
  });
})().catch(e => { console.error('boot failed:', e); process.exit(1); });
