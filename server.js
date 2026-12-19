'use strict';
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = process.env.PORT || 3000;
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const SECRET = process.env.SESSION_SECRET || 'sess:' + ADMIN_PASSWORD;
const BOT_TOKEN = process.env.BOT_TOKEN || '';
const STORAGE_CHAT = process.env.TG_STORAGE_CHAT_ID || '';
const ADMIN_CHAT = process.env.ADMIN_CHAT_ID || STORAGE_CHAT;
const PUBLIC_URL = (process.env.PUBLIC_URL || process.env.RENDER_EXTERNAL_URL || '').replace(/\/$/, '');
const DATA_FILE = path.join(__dirname, 'data', 'db.json');
const HOOK = BOT_TOKEN ? (BOT_TOKEN.split(':')[1] || '').slice(0, 32) : 'off';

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
  botUsername: '', logo: ''
};

/* ---------- storage (MongoDB if MONGODB_URI, else JSON file) ---------- */
let db, col = null;
async function initStore() {
  if (process.env.MONGODB_URI) {
    const { MongoClient } = require('mongodb');
    const c = new MongoClient(process.env.MONGODB_URI);
    await c.connect();
    col = c.db(process.env.MONGODB_DB || 'codexayat').collection('site');
    const d = await col.findOne({ _id: 'main' });
    db = d ? d.data : null;
    console.log('Storage: MongoDB');
  } else {
    if (fs.existsSync(DATA_FILE)) { try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) {} }
    console.log('Storage: local JSON (Render free te restart hole mushe jabe! MONGODB_URI dao)');
  }
  if (!db) db = { settings: {}, files: [] };
  db.settings = { ...DEFAULTS, ...db.settings };
  db.files = db.files || [];
  await save();
}
async function save() {
  if (col) await col.replaceOne({ _id: 'main' }, { _id: 'main', data: db }, { upsert: true });
  else { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(db)); }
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
const auth = (req, res, next) => valid(getCookie(req, 'adm')) ? next() : res.status(401).json({ error: 'Login koro' });
const tries = {};

/* ---------- telegram ---------- */
async function tg(method, body) {
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body)
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Telegram error');
  return j.result;
}
async function tgUpload(buf, name, caption) {
  if (!BOT_TOKEN || !STORAGE_CHAT) throw new Error('BOT_TOKEN ar TG_STORAGE_CHAT_ID set koro');
  const f = new FormData();
  f.append('chat_id', STORAGE_CHAT);
  f.append('caption', caption || '');
  f.append('document', new Blob([buf]), name);
  const r = await fetch(`https://api.telegram.org/bot${BOT_TOKEN}/sendDocument`, { method: 'POST', body: f });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Upload failed');
  return j.result.document.file_id;
}
const KINDS = { document: 'sendDocument', video: 'sendVideo', audio: 'sendAudio', photo: 'sendPhoto', voice: 'sendVoice' };
function parseFid(s) {
  const i = s.indexOf(':');
  if (i > 0 && KINDS[s.slice(0, i)]) return [s.slice(0, i), s.slice(i + 1)];
  return ['document', s];
}
async function deliver(chat, f) {
  if (f.type === 'link') return tg('sendMessage', { chat_id: chat, text: `📥 ${f.title}\n${f.url}` });
  const [kind, id] = parseFid(f.fileId);
  const cap = (f.title + (f.note ? '\n\n' + f.note : '')).slice(0, 1000);
  return tg(KINDS[kind], { chat_id: chat, [kind]: id, caption: cap });
}
let botUser = '';
const botName = () => db.settings.botUsername || botUser;

async function onUpdate(u) {
  const m = u.message; if (!m) return;
  const chat = m.chat.id, text = m.text || '';
  if (text.startsWith('/id')) return tg('sendMessage', { chat_id: chat, text: 'Chat ID: ' + chat });
  if (text.startsWith('/start')) {
    const p = (text.split(' ')[1] || '');
    if (p.startsWith('f_')) {
      const f = db.files.find(x => x.id === p.slice(2));
      if (!f) return tg('sendMessage', { chat_id: chat, text: '❌ File paoa jayni. Website theke abar try koro.' });
      await deliver(chat, f);
      f.downloads = (f.downloads || 0) + 1; await save();
      return;
    }
    const s = db.settings;
    return tg('sendMessage', {
      chat_id: chat, text: `👋 ${s.siteName} official file bot e swagotom!\nFile nite website theke download button e click koro.`,
      reply_markup: { inline_keyboard: [[
        ...(PUBLIC_URL ? [{ text: '🌐 Website', url: PUBLIC_URL }] : []),
        ...(s.telegram ? [{ text: 'Telegram', url: s.telegram }] : [])
      ]].filter(r => r.length) }
    });
  }
  if (String(chat) === String(ADMIN_CHAT)) {
    let kind = '', id = '';
    if (m.document) { kind = 'document'; id = m.document.file_id; }
    else if (m.video) { kind = 'video'; id = m.video.file_id; }
    else if (m.audio) { kind = 'audio'; id = m.audio.file_id; }
    else if (m.voice) { kind = 'voice'; id = m.voice.file_id; }
    else if (m.photo) { kind = 'photo'; id = m.photo[m.photo.length - 1].file_id; }
    if (id) return tg('sendMessage', { chat_id: chat, text: `✅ File ID (admin panel e "Telegram file_id" e paste koro):\n\n${kind}:${id}` });
  }
}

/* ---------- app ---------- */
const app = express();
app.disable('x-powered-by');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const jsonBody = express.json({ limit: '1mb' });
const wrap = (fn) => (req, res) => fn(req, res).catch(e => res.status(400).json({ error: e.message }));

app.get('/healthz', (q, r) => r.send('ok'));
app.post('/tg/:t', jsonBody, (req, res) => {
  res.sendStatus(200);
  if (req.params.t !== HOOK) return;
  onUpdate(req.body).catch(e => console.error('bot:', e.message));
});

const pubSettings = () => ({ ...db.settings, logo: db.settings.logo || '/logo.jpg', bot: botName() });
const sorted = () => db.files.slice().sort((a, b) => (a.order || 0) - (b.order || 0));

app.get('/api/public', (q, r) => r.json({ settings: pubSettings(), files: sorted().map(f => ({ id: f.id, title: f.title })) }));
app.get('/api/file/:id', (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: 'not found' });
  res.json({ settings: pubSettings(), file: { id: f.id, title: f.title, password: f.password || 'NO', note: f.note || '' } });
});
app.get('/go/:id', wrap(async (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).send('File not found');
  if (f.type === 'link') { f.downloads = (f.downloads || 0) + 1; await save(); return res.redirect(f.url); }
  const b = botName();
  if (!b) return res.status(500).send('Bot not configured');
  res.redirect(`https://t.me/${b}?start=f_${f.id}`);
}));

/* admin */
app.post('/api/admin/login', jsonBody, (req, res) => {
  const ip = req.headers['x-forwarded-for'] || req.ip;
  const t = tries[ip] = (tries[ip] || []).filter(x => x > Date.now() - 600000);
  if (t.length >= 10) return res.status(429).json({ error: 'Onek beshi try. 10 min pore abar.' });
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { t.push(Date.now()); return res.status(401).json({ error: 'Password vul' }); }
  const exp = Date.now() + 7 * 864e5;
  res.setHeader('Set-Cookie', `adm=${encodeURIComponent(sign(exp))}; HttpOnly; Path=/; Max-Age=${7 * 86400}; SameSite=Strict${PUBLIC_URL.startsWith('https') ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (q, res) => { res.setHeader('Set-Cookie', 'adm=; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/admin/data', auth, (q, res) => res.json({
  settings: db.settings, files: sorted(),
  bot: { username: botName(), token: !!BOT_TOKEN, storage: !!STORAGE_CHAT, mongo: !!col, url: PUBLIC_URL }
}));
app.put('/api/admin/settings', auth, jsonBody, wrap(async (req, res) => {
  for (const k of Object.keys(DEFAULTS)) if (k !== 'logo' && k in req.body) db.settings[k] = typeof DEFAULTS[k] === 'boolean' ? !!req.body[k] : String(req.body[k]).slice(0, 500);
  await save(); res.json({ ok: true });
}));
app.post('/api/admin/logo', auth, upload.single('logo'), wrap(async (req, res) => {
  if (!req.file) throw new Error('Image dao');
  if (!/^image\//.test(req.file.mimetype) || req.file.size > 1.5 * 1024 * 1024) throw new Error('Image hote hobe, max 1.5MB');
  db.settings.logo = `data:${req.file.mimetype};base64,${req.file.buffer.toString('base64')}`;
  await save(); res.json({ ok: true });
}));
app.delete('/api/admin/logo', auth, wrap(async (q, res) => { db.settings.logo = ''; await save(); res.json({ ok: true }); }));

async function fillFile(f, b, file) {
  if (b.title !== undefined) f.title = String(b.title).trim().slice(0, 120);
  if (!f.title) throw new Error('Title dao');
  f.password = String(b.password || 'NO').slice(0, 60);
  f.note = String(b.note || '').slice(0, 500);
  const src = b.source || 'keep';
  if (src === 'upload') {
    if (!file) throw new Error('File select koro');
    f.fileId = 'document:' + await tgUpload(file.buffer, file.originalname, f.title);
    f.type = 'tg'; delete f.url;
  } else if (src === 'fileid') {
    if (!b.fileId) throw new Error('file_id dao');
    f.fileId = String(b.fileId).trim(); f.type = 'tg'; delete f.url;
  } else if (src === 'link') {
    if (!/^https?:\/\//.test(b.url || '')) throw new Error('Valid link dao (http/https)');
    f.url = b.url.trim(); f.type = 'link'; delete f.fileId;
  } else if (!f.type) throw new Error('Source select koro');
}
app.post('/api/admin/files', auth, upload.single('file'), wrap(async (req, res) => {
  const f = { id: crypto.randomBytes(4).toString('hex').slice(0, 6), downloads: 0, createdAt: Date.now(),
    order: Math.max(0, ...db.files.map(x => x.order || 0)) + 1 };
  await fillFile(f, req.body, req.file);
  db.files.push(f); await save(); res.json({ ok: true, id: f.id });
}));
app.put('/api/admin/files/:id', auth, upload.single('file'), wrap(async (req, res) => {
  const f = db.files.find(x => x.id === req.params.id); if (!f) throw new Error('not found');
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
/* logo.jpg repo te na thakle default SVG logo */
app.get('/logo.jpg', (q, r, next) => fs.existsSync(path.join(__dirname, 'public', 'logo.jpg')) ? next() : r.sendFile(path.join(__dirname, 'public', 'logo.svg')));
app.use(express.static(path.join(__dirname, 'public')));

(async () => {
  await initStore();
  if (BOT_TOKEN) {
    try { botUser = (await tg('getMe', {})).username; console.log('Bot: @' + botUser); } catch (e) { console.error('getMe:', e.message); }
    if (PUBLIC_URL) {
      try { await tg('setWebhook', { url: `${PUBLIC_URL}/tg/${HOOK}`, allowed_updates: ['message'] }); console.log('Webhook set'); }
      catch (e) { console.error('setWebhook:', e.message); }
    } else console.log('PUBLIC_URL nai: webhook set hoyni');
  } else console.log('BOT_TOKEN set kora nai');
  app.listen(PORT, () => console.log('Running on ' + PORT));
})();
