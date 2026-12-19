'use strict';
const express = require('express');
const multer = require('multer');
const crypto = require('crypto');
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
  logo: ''
};

/* ---------- storage: local JSON + Telegram channel backup ---------- */
let db, TOKEN = '';
function initStore() {
  if (fs.existsSync(DATA_FILE)) { try { db = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) {} }
  if (!db) db = {};
  db.settings = { ...DEFAULTS, ...(db.settings || {}) };
  db.files = db.files || [];
  db.bot = db.bot || {};
  TOKEN = db.bot.token || process.env.BOT_TOKEN || '';
}
function saveLocal() {
  try { fs.mkdirSync(path.dirname(DATA_FILE), { recursive: true }); fs.writeFileSync(DATA_FILE, JSON.stringify(db)); } catch (e) { console.error('save:', e.message); }
}
function save(doBackup = true) { saveLocal(); if (doBackup) scheduleBackup(); }

/* ---------- telegram ---------- */
async function api(method, body, token = TOKEN) {
  if (!token) throw new Error('Bot token set kora nai');
  const r = await fetch(`https://api.telegram.org/bot${token}/${method}`, {
    method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body || {})
  });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Telegram error');
  return j.result;
}
async function apiForm(method, form) {
  if (!TOKEN) throw new Error('Bot token set kora nai');
  const r = await fetch(`https://api.telegram.org/bot${TOKEN}/${method}`, { method: 'POST', body: form });
  const j = await r.json();
  if (!j.ok) throw new Error(j.description || 'Telegram error');
  return j.result;
}
const publicUrl = () => ENV_URL || db.bot.publicUrl || '';

let bt = null;
function scheduleBackup() { clearTimeout(bt); bt = setTimeout(() => backup().catch(e => console.error('backup:', e.message)), 4000); }
async function backup() {
  const b = db.bot;
  if (!TOKEN || !b.storageChat) return;
  const snap = JSON.stringify({ v: 1, settings: db.settings, files: db.files, savedAt: Date.now() });
  const mk = () => new Blob([snap], { type: 'application/json' });
  const cap = '🗄 CODEX AYAT backup (eta delete koro na)';
  if (b.backupMsgId) {
    try {
      const f = new FormData();
      f.append('chat_id', String(b.storageChat)); f.append('message_id', String(b.backupMsgId));
      f.append('media', JSON.stringify({ type: 'document', media: 'attach://file', caption: cap }));
      f.append('file', mk(), BACKUP_NAME);
      await apiForm('editMessageMedia', f);
      b.lastBackup = Date.now(); saveLocal(); return;
    } catch (e) { if (/not modified/i.test(e.message)) return; }
  }
  const f = new FormData();
  f.append('chat_id', String(b.storageChat)); f.append('caption', cap); f.append('document', mk(), BACKUP_NAME);
  const m = await apiForm('sendDocument', f);
  b.backupMsgId = m.message_id; b.lastBackup = Date.now(); saveLocal();
  await api('pinChatMessage', { chat_id: b.storageChat, message_id: m.message_id, disable_notification: true }).catch(() => {});
}
async function restore() {
  const b = db.bot;
  if (!TOKEN || !b.storageChat) throw new Error('Age bot connect koro ar channel e bot ke admin banao');
  const c = await api('getChat', { chat_id: b.storageChat });
  const pm = c.pinned_message, d = pm && pm.document;
  if (!d || d.file_name !== BACKUP_NAME) throw new Error('Channel e kono backup paoa jayni');
  const f = await api('getFile', { file_id: d.file_id });
  const r = await fetch(`https://api.telegram.org/file/bot${TOKEN}/${f.file_path}`);
  const snap = await r.json();
  db.settings = { ...DEFAULTS, ...(snap.settings || {}) };
  db.files = snap.files || [];
  b.backupMsgId = pm.message_id;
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
  if (!TOKEN) throw new Error('Age Bot tab theke bot connect koro');
  if (!db.bot.storageChat) throw new Error('Storage channel connect hoyni. Bot ke channel e admin banao');
  const f = new FormData();
  f.append('chat_id', String(db.bot.storageChat));
  f.append('caption', MARK + (caption || ''));
  f.append('document', new Blob([buf]), name);
  const m = await apiForm('sendDocument', f);
  return { id: m.document.file_id, uq: m.document.file_unique_id };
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
        await api('sendMessage', { chat_id: mc.chat.id, text: '✅ CODEX AYAT bot connected. Ekhon ei channel e file upload/forward korle website e automatic add hobe.' }).catch(() => {});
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
    if (p.startsWith('f_')) {
      const f = db.files.find(x => x.id === p.slice(2));
      if (!f) return api('sendMessage', { chat_id: chat, text: '❌ File paoa jayni. Website theke abar try koro.' });
      await deliver(chat, f);
      f.downloads = (f.downloads || 0) + 1; save(false);
      return;
    }
    const s = db.settings, url = publicUrl();
    return api('sendMessage', {
      chat_id: chat, text: `👋 ${s.siteName} official file bot e swagotom!\nFile nite website theke download button e click koro.`,
      reply_markup: { inline_keyboard: [[
        ...(url ? [{ text: '🌐 Website', url }] : []),
        ...(s.telegram ? [{ text: 'Telegram', url: s.telegram }] : [])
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
const auth = (req, res, next) => valid(getCookie(req, 'adm')) ? next() : res.status(401).json({ error: 'Login koro' });
const tries = {};

/* ---------- app ---------- */
const app = express();
app.disable('x-powered-by');
const upload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 50 * 1024 * 1024 } });
const jsonBody = express.json({ limit: '1mb' });
const wrap = (fn) => (req, res) => fn(req, res).catch(e => res.status(400).json({ error: e.message }));

app.get('/healthz', (q, r) => r.send('ok'));
app.post('/tg/:t', jsonBody, (req, res) => {
  res.sendStatus(200);
  if (req.params.t !== HOOK || !TOKEN) return;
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
app.get('/go/:id', (req, res) => {
  const f = db.files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).send('File not found');
  if (f.type === 'link') { f.downloads = (f.downloads || 0) + 1; save(false); return res.redirect(f.url); }
  const b = botName();
  if (!b) return res.status(500).send('Bot not connected');
  res.redirect(`https://t.me/${b}?start=f_${f.id}`);
});

/* admin */
app.post('/api/admin/login', jsonBody, (req, res) => {
  if (!ADMIN_PASSWORD) return res.status(503).json({ error: 'Render e ADMIN_PASSWORD env set koro' });
  const ip = req.headers['x-forwarded-for'] || req.ip;
  const t = tries[ip] = (tries[ip] || []).filter(x => x > Date.now() - 600000);
  if (t.length >= 10) return res.status(429).json({ error: 'Onek beshi try. 10 min pore abar.' });
  const a = Buffer.from(String(req.body.password || '')), b = Buffer.from(ADMIN_PASSWORD);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) { t.push(Date.now()); return res.status(401).json({ error: 'Password vul' }); }
  const exp = Date.now() + 7 * 864e5;
  const https = (req.headers['x-forwarded-proto'] || req.protocol) === 'https';
  res.setHeader('Set-Cookie', `adm=${encodeURIComponent(sign(exp))}; HttpOnly; Path=/; Max-Age=${7 * 86400}; SameSite=Strict${https ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (q, res) => { res.setHeader('Set-Cookie', 'adm=; Path=/; Max-Age=0'); res.json({ ok: true }); });
app.get('/api/admin/data', auth, (q, res) => res.json({
  settings: db.settings, files: sorted(),
  bot: { token: !!TOKEN, username: botName(), channel: !!db.bot.storageChat, channelTitle: db.bot.storageTitle || '', lastBackup: db.bot.lastBackup || 0, url: publicUrl() }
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

/* bot connect from panel */
app.post('/api/admin/bot', auth, jsonBody, wrap(async (req, res) => {
  const t = String(req.body.token || '').trim();
  if (!/^\d+:[\w-]{30,}$/.test(t)) throw new Error('Token format thik na');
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
app.post('/api/admin/restore', auth, wrap(async (q, res) => { const n = await restore(); res.json({ ok: true, files: n }); }));
app.post('/api/admin/backup', auth, wrap(async (q, res) => { await backup(); res.json({ ok: true }); }));

async function fillFile(f, b, file) {
  if (b.title !== undefined) f.title = String(b.title).trim().slice(0, 120);
  if (!f.title) throw new Error('Title dao');
  f.password = String(b.password || 'NO').slice(0, 60);
  f.note = String(b.note || '').slice(0, 500);
  const src = b.source || 'keep';
  if (src === 'upload') {
    if (!file) throw new Error('File select koro');
    const r = await tgUpload(file.buffer, file.originalname, f.title);
    f.fileId = 'document:' + r.id; f.uq = r.uq; f.type = 'tg'; delete f.url;
  } else if (src === 'link') {
    if (!/^https?:\/\//.test(b.url || '')) throw new Error('Valid link dao (http/https)');
    f.url = b.url.trim(); f.type = 'link'; delete f.fileId;
  } else if (!f.type) throw new Error('Source select koro');
}
app.post('/api/admin/files', auth, upload.single('file'), wrap(async (req, res) => {
  const f = { id: newId(), downloads: 0, createdAt: Date.now(), order: nextOrder() };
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

initStore();
app.listen(PORT, () => {
  console.log('Running on ' + PORT);
  if (!ADMIN_PASSWORD) console.log('WARNING: ADMIN_PASSWORD set kora nai');
  if (TOKEN) startBot().then(async () => { if (db.bot.storageChat && !db.files.length) await restore().catch(() => {}); }).catch(e => console.error('startBot:', e.message));
  // free instance ghumiye na jay, tai nijeke ping
  setInterval(() => { const u = publicUrl(); if (u) fetch(u + '/healthz').catch(() => {}); }, 10 * 60 * 1000);
});
