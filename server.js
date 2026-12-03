/* =========================================================
   DeepWork backend
   Express + Multer (uploads) + WebSocket (realtime)
   Persists everything as JSON files in ./data
   ========================================================= */
'use strict';

const express = require('express');
const multer  = require('multer');
const cors    = require('cors');
const fs      = require('fs');
const path    = require('path');
const http    = require('http');
const crypto  = require('crypto');
const { WebSocketServer } = require('ws');

const PORT       = process.env.PORT || 3000;
const ROOT       = __dirname;
const DATA_DIR   = path.join(ROOT, 'data');
const PUBLIC_DIR = path.join(ROOT, 'public');
const UPLOAD_DIR = path.join(PUBLIC_DIR, 'uploads');

/* ---------- ensure directories ---------- */
[DATA_DIR, PUBLIC_DIR, UPLOAD_DIR].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

const FILES_DB   = path.join(DATA_DIR, 'files.json');
const FOLDERS_DB = path.join(DATA_DIR, 'folders.json');
const MSGS_DB    = path.join(DATA_DIR, 'messages.json');
const CONTACTS_DB = path.join(DATA_DIR, 'contacts.json');
/* ---------- tiny JSON store ---------- */
function readJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) {
      fs.writeFileSync(file, JSON.stringify(fallback, null, 2));
      return fallback;
    }
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch (err) {
    console.warn('readJSON failed for', file, err.message);
    return fallback;
  }
}
function writeJSON(file, data) {
  try {
    fs.writeFileSync(file, JSON.stringify(data, null, 2));
  } catch (err) {
    console.warn('writeJSON failed for', file, err.message);
  }
}

/* ---------- in-memory state, seeded from disk ---------- */
let folders  = readJSON(FOLDERS_DB, [{ id: 'root', name: 'Home', parent: null }]);
let files    = readJSON(FILES_DB,   []);
let messages = readJSON(MSGS_DB,    []);
let contacts = readJSON(CONTACTS_DB, []);
function persist() {
  writeJSON(FOLDERS_DB, folders);
  writeJSON(FILES_DB,   files);
  writeJSON(MSGS_DB,    messages);
  writeJSON(CONTACTS_DB, contacts);
}

/* ---------- Express ---------- */
const app = express();
app.use(cors());
app.use(express.json({ limit: '2mb' }));
app.use(express.static(PUBLIC_DIR));
app.use('/uploads', express.static(UPLOAD_DIR));

/* ---------- Multer ---------- */
const storage = multer.diskStorage({
  destination: (_req, _file, cb) => cb(null, UPLOAD_DIR),
  filename:    (_req, file, cb) => {
    const id = crypto.randomBytes(10).toString('hex');
    const ext = path.extname(file.originalname).toLowerCase();
    cb(null, id + ext);
  }
});
const upload = multer({
  storage,
  limits: { fileSize: 25 * 1024 * 1024 } // 25 MB
});

/* =========================================================
   REST API
   ========================================================= */

/* ---------- full state ---------- */
app.get('/api/state', (_req, res) => {
  res.json({ files, folders, messages, contacts }); // <--- Add contacts here
});

/* ---------- folders ---------- */
app.post('/api/folders', (req, res) => {
  const { name, parent } = req.body || {};
  if (!name || !name.trim()) return res.status(400).json({ error: 'name required' });
  const folder = {
    id: crypto.randomUUID(),
    name: name.trim(),
    parent: parent || 'root',
    created: Date.now()
  };
  folders.push(folder);
  persist();
  broadcast({ type: 'folders:update', folders });
  res.json(folder);
});

app.delete('/api/folders/:id', (req, res) => {
  const id = req.params.id;
  if (id === 'root') return res.status(400).json({ error: 'cannot delete root' });

  // collect subtree
  const doomed = new Set([id]);
  let changed = true;
  while (changed) {
    changed = false;
    for (const f of folders) {
      if (doomed.has(f.parent) && !doomed.has(f.id)) {
        doomed.add(f.id);
        changed = true;
      }
    }
  }

  // delete files on disk inside doomed folders
  files
    .filter(f => doomed.has(f.folderId))
    .forEach(f => {
      if (f.storedName) {
        const p = path.join(UPLOAD_DIR, f.storedName);
        if (fs.existsSync(p)) fs.unlinkSync(p);
      }
    });

  folders  = folders.filter(f => !doomed.has(f.id));
  files    = files.filter(f => !doomed.has(f.folderId));
  persist();
  broadcast({ type: 'folders:update', folders });
  broadcast({ type: 'files:update',   files   });
  res.json({ ok: true });
});

/* ---------- files ---------- */
app.post('/api/files', upload.single('file'), (req, res) => {
  if (!req.file) return res.status(400).json({ error: 'no file uploaded' });

  const folderId = req.body.folderId || 'root';
  const rec = {
    id: crypto.randomUUID(),
    name: req.file.originalname,
    folderId,
    size: req.file.size,
    type: req.file.mimetype || 'application/octet-stream',
    storedName: req.file.filename,
    url: '/uploads/' + req.file.filename,
    created: Date.now()
  };
  files.push(rec);
  persist();
  broadcast({ type: 'files:update', files });
  res.json(rec);
});

app.patch('/api/files/:id', (req, res) => {
  const f = files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: 'not found' });
  if (typeof req.body.name === 'string' && req.body.name.trim()) {
    f.name = req.body.name.trim();
  }
  if (typeof req.body.folderId === 'string') {
    f.folderId = req.body.folderId;
  }
  persist();
  broadcast({ type: 'files:update', files });
  res.json(f);
});

app.delete('/api/files/:id', (req, res) => {
  const f = files.find(x => x.id === req.params.id);
  if (!f) return res.status(404).json({ error: 'not found' });
  if (f.storedName) {
    const p = path.join(UPLOAD_DIR, f.storedName);
    if (fs.existsSync(p)) fs.unlinkSync(p);
  }
  files = files.filter(x => x.id !== f.id);
  persist();
  broadcast({ type: 'files:update', files });
  res.json({ ok: true });
});

/* ---------- messages ---------- */
app.get('/api/messages/:contactId', (req, res) => {
  res.json(messages.filter(m => m.contactId === req.params.contactId));
});

app.post('/api/messages', (req, res) => {
  const { contactId, text, file, from } = req.body || {};
  if (!contactId || !text) return res.status(400).json({ error: 'contactId and text required' });
  const msg = {
    id: crypto.randomUUID(),
    contactId,
    text: String(text),
    file: file || null,
    from: from === 'them' ? 'them' : 'me',
    ts: Date.now()
  };
  messages.push(msg);
  persist();
  broadcast({ type: 'message:new', msg });
  res.json(msg);
});
/* =========================================================
   CONTACTS (phone-book style)
   ========================================================= */
app.get('/api/contacts', (_req, res) => {
  res.json(contacts);
});

app.post('/api/contacts', (req, res) => {
  const { name, phone, color } = req.body || {};
  if (!name || !phone) return res.status(400).json({ error: 'name and phone required' });
  const normalized = phone.replace(/[\s\-()]/g, '');
  if (contacts.some(c => c.phone === normalized)) {
    return res.status(409).json({ error: 'contact with this phone already exists' });
  }
  const contact = {
    id: crypto.randomUUID(),
    name: name.trim(),
    phone: normalized,
    color: color || '#' + Math.floor(Math.random()*0xFFFFFF).toString(16).padStart(6,'0'),
    created: Date.now()
  };
  contacts.push(contact);
  persistContacts();
  broadcast({ type: 'contacts:update', contacts });
  res.json(contact);
});

app.delete('/api/contacts/:id', (req, res) => {
  contacts = contacts.filter(c => c.id !== req.params.id);
  persistContacts();
  broadcast({ type: 'contacts:update', contacts });
  res.json({ ok: true });
});
/* =========================================================
   HTTP + WebSocket
   ========================================================= */
const server = http.createServer(app);
const wss = new WebSocketServer({ server, path: '/ws' });

function broadcast(payload) {
  const data = JSON.stringify(payload);
  for (const client of wss.clients) {
    if (client.readyState === 1) client.send(data);
  }
}

wss.on('connection', ws => {
  console.log('🟢 WS client connected — total', wss.clients.size);

  // send current state as "hello"
  ws.send(JSON.stringify({ type: 'hello', files, folders, messages, contacts }));

  ws.on('close', () => console.log('🔴 WS client left — total', wss.clients.size));
  ws.on('error', err => console.warn('WS error', err.message));
});

server.listen(PORT, () => {
  console.log(`\n🚀 DeepWork running at http://localhost:${PORT}`);
  console.log(`   REST  → /api/state  /api/files  /api/folders  /api/messages`);
  console.log(`   WS    → ws://localhost:${PORT}/ws`);
  console.log(`   Files → public/uploads/`);
  console.log(`   Data  → data/\n`);
});
