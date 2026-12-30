// ManiFlix Host Bridge (runs via Stremio's stremio-runtime.exe / Node.js)
// 1) Streaming CORS Reverse Proxy: http://127.0.0.1:11471 -> http://127.0.0.1:11470
// 2) Hardened Local PC Persistence API (/local-api/*) -> strictly loopback Origin only!
// 3) Optional Static Web Server (when SERVE_WEB !== '0') -> strictly excludes local-data/

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const ROOT_DIR = path.resolve(__dirname);
const DATA_DIR = path.join(ROOT_DIR, 'local-data');
const CHATS_DIR = path.join(DATA_DIR, 'chats');
const UPLOADS_DIR = path.join(DATA_DIR, 'uploads');
const PROFILES_FILE = path.join(DATA_DIR, 'profiles.json');
const ADDONS_FILE = path.join(DATA_DIR, 'addons.json');
const OWNER_FLAG_FILE = path.join(DATA_DIR, 'owner.flag');

const STREMIO_HOST = '127.0.0.1';
const STREMIO_PORT = Number(process.env.STREMIO_PORT || 11470);
const PROXY_PORT = Number(process.env.PROXY_PORT || 11471);
const WEB_PORT = Number(process.env.WEB_PORT || 8765);
const SERVE_WEB = process.env.SERVE_WEB !== '0';

[DATA_DIR, CHATS_DIR, UPLOADS_DIR].forEach((dir) => {
  if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
});

// Atomic JSON write so abrupt kill never truncates profiles/chats/addons to 0 bytes
function writeJsonAtomic(filePath, data) {
  const tmpPath = `${filePath}.${process.pid}.${Date.now()}.tmp`;
  fs.writeFileSync(tmpPath, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmpPath, filePath);
}

// Cap Stremio cacheSize on non-owner PCs (preserve explicit 0 = no cache!)
function capStremioCacheSetting() {
  try {
    if (fs.existsSync(OWNER_FLAG_FILE)) return;
    const appData = process.env.APPDATA || '';
    const settingsFile = path.join(appData, 'stremio', 'stremio-server', 'server-settings.json');
    if (fs.existsSync(settingsFile)) {
      const cfg = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
      if (typeof cfg.cacheSize === 'number' && cfg.cacheSize > 2147483648) {
        cfg.cacheSize = 2147483648;
        writeJsonAtomic(settingsFile, cfg);
      }
    }
  } catch {}
}
capStremioCacheSetting();

const MIME = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
};

// Only allow local ManiFlix loopback origins to access /local-api/*
function isAllowedLocalOrigin(origin) {
  if (!origin) return true; // same-origin / non-browser local calls
  return /^https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?$/i.test(origin);
}

function applyLocalApiCors(req, res) {
  const origin = req.headers.origin || '';
  if (origin && isAllowedLocalOrigin(origin)) {
    res.setHeader('Access-Control-Allow-Origin', origin);
    res.setHeader('Vary', 'Origin');
  }
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, HEAD, OPTIONS');
  res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Accept');
  res.setHeader('Access-Control-Max-Age', '600');
}

function applyStreamCors(req, res) {
  res.setHeader('Access-Control-Allow-Origin', '*');
  res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, HEAD, OPTIONS');
  res.setHeader(
    'Access-Control-Allow-Headers',
    req.headers['access-control-request-headers'] || 'Content-Type, Range, Accept, Origin'
  );
  res.setHeader('Access-Control-Expose-Headers', 'Content-Length, Content-Range, Accept-Ranges, Content-Type');
  res.setHeader('Access-Control-Max-Age', '86400');
}

function sendJson(res, status, obj) {
  if (res.headersSent) return;
  const body = JSON.stringify(obj);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  });
  res.end(body);
}

function readJsonBody(req, maxBytes = 12 * 1024 * 1024) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let total = 0;
    req.on('data', (chunk) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new Error('Dosya boyutu cok buyuk (maks 12 MB).'));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on('end', () => {
      try {
        const raw = Buffer.concat(chunks).toString('utf8');
        resolve(raw ? JSON.parse(raw) : {});
      } catch {
        reject(new Error('Gecersiz JSON verisi.'));
      }
    });
    req.on('error', reject);
  });
}

function sanitizeRoomKey(raw) {
  return String(raw || 'solo')
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 64) || 'solo';
}

function sanitizePrefix(raw) {
  const clean = String(raw || 'img').replace(/[^a-z0-9_-]/gi, '').slice(0, 16);
  return clean || 'img';
}

function readProfilesStore() {
  try {
    if (fs.existsSync(PROFILES_FILE)) return JSON.parse(fs.readFileSync(PROFILES_FILE, 'utf8'));
  } catch {}
  return { activeProfileId: null, profiles: [] };
}

function writeProfilesStore(store) {
  writeJsonAtomic(PROFILES_FILE, store);
}

function readAddonsStore() {
  try {
    if (fs.existsSync(ADDONS_FILE)) return JSON.parse(fs.readFileSync(ADDONS_FILE, 'utf8'));
  } catch {}
  return [];
}

function writeAddonsStore(addons) {
  writeJsonAtomic(ADDONS_FILE, addons);
}

function readChatLog(roomKey) {
  const file = path.join(CHATS_DIR, `${sanitizeRoomKey(roomKey)}.json`);
  try {
    if (fs.existsSync(file)) return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {}
  return [];
}

function writeChatLog(roomKey, messages) {
  const file = path.join(CHATS_DIR, `${sanitizeRoomKey(roomKey)}.json`);
  writeJsonAtomic(file, messages.slice(-500));
}

function saveDataUrlImageToDisk(dataUrl, prefix = 'img') {
  const m = String(dataUrl || '').match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,(.+)$/i);
  if (!m) throw new Error('Gecersiz gorsel formati.');
  let ext = m[1].toLowerCase();
  if (ext === 'jpeg') ext = 'jpg';
  const buf = Buffer.from(m[2], 'base64');
  if (buf.length > 10 * 1024 * 1024) throw new Error('Gorsel 10 MB sinirini asiyor.');
  const safePrefix = sanitizePrefix(prefix);
  const filename = `${safePrefix}-${Date.now()}-${crypto.randomBytes(4).toString('hex')}.${ext}`;
  const fullPath = path.join(UPLOADS_DIR, filename);
  fs.writeFileSync(fullPath, buf);
  return { filename, size: buf.length, relativeUrl: `/local-api/uploads/${filename}` };
}

function cleanupChatUploads(messages) {
  try {
    for (const m of messages) {
      if (m && typeof m.imageUrl === 'string' && m.imageUrl.startsWith('/local-api/uploads/chat-')) {
        const fname = path.basename(m.imageUrl);
        const full = path.join(UPLOADS_DIR, fname);
        if (fs.existsSync(full)) fs.unlinkSync(full);
      }
    }
  } catch {}
}

async function handleLocalApi(req, res) {
  // Reject requests coming from remote websites or Cloudflare tunnel!
  const origin = req.headers.origin || '';
  const host = String(req.headers.host || '');
  const isLocalHostHeader = /^(127\.0\.0\.1|localhost)(:\d+)?$/i.test(host);
  if (!isLocalHostHeader || (origin && !isAllowedLocalOrigin(origin))) {
    return sendJson(res, 403, { error: 'Yerel API yalnizca ManiFlix masaustu uygulamasindan erisilebilir.' });
  }

  let pathname = '/';
  try {
    const urlObj = new URL(req.url, `http://127.0.0.1:${PROXY_PORT}`);
    pathname = decodeURIComponent(urlObj.pathname);
  } catch {
    return sendJson(res, 400, { error: 'Gecersiz URL.' });
  }

  if (req.method === 'GET' && pathname === '/local-api/status') {
    const pStore = readProfilesStore();
    const uploadCount = fs.existsSync(UPLOADS_DIR) ? fs.readdirSync(UPLOADS_DIR).length : 0;
    const chatCount = fs.existsSync(CHATS_DIR) ? fs.readdirSync(CHATS_DIR).length : 0;
    const addonsCount = readAddonsStore().length;
    return sendJson(res, 200, {
      ok: true,
      isOwner: fs.existsSync(OWNER_FLAG_FILE),
      storagePath: DATA_DIR,
      profiles: pStore.profiles.length,
      uploads: uploadCount,
      chatFiles: chatCount,
      addons: addonsCount,
    });
  }

  if (req.method === 'GET' && pathname === '/local-api/addons') {
    return sendJson(res, 200, { ok: true, addons: readAddonsStore() });
  }
  if (req.method === 'POST' && pathname === '/local-api/addons') {
    const body = await readJsonBody(req);
    const list = Array.isArray(body.addons) ? body.addons : [];
    writeAddonsStore(list);
    return sendJson(res, 200, { ok: true, addons: list });
  }

  if (req.method === 'GET' && pathname === '/local-api/profiles') {
    return sendJson(res, 200, readProfilesStore());
  }

  if (req.method === 'POST' && pathname === '/local-api/profiles') {
    const body = await readJsonBody(req);
    const store = readProfilesStore();
    const id = body.id || `prof_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`;

    let avatarUrl = body.clearAvatar ? '' : (body.avatarUrl || '');
    let avatarDataUrl = body.clearAvatar ? '' : (body.avatarDataUrl || body.existingAvatarDataUrl || '');
    if (body.avatarDataUrl && body.avatarDataUrl.startsWith('data:image/')) {
      const saved = saveDataUrlImageToDisk(body.avatarDataUrl, 'avatar');
      avatarUrl = saved.relativeUrl;
      avatarDataUrl = body.avatarDataUrl;
    }

    const profile = {
      id,
      name: String(body.name || 'İzleyici').trim().slice(0, 28) || 'İzleyici',
      bio: String(body.bio || '').trim().slice(0, 80),
      color: String(body.color || '#d92027').slice(0, 20),
      avatarUrl,
      avatarDataUrl,
      updatedAt: Date.now(),
    };

    const idx = store.profiles.findIndex((p) => p.id === id);
    if (idx >= 0) store.profiles[idx] = { ...store.profiles[idx], ...profile };
    else store.profiles.push({ ...profile, createdAt: Date.now() });

    store.activeProfileId = id;
    writeProfilesStore(store);
    return sendJson(res, 200, { ok: true, profile, store });
  }

  if (req.method === 'PUT' && pathname === '/local-api/profiles/active') {
    const body = await readJsonBody(req);
    const store = readProfilesStore();
    if (store.profiles.some((p) => p.id === body.id)) {
      store.activeProfileId = body.id;
      writeProfilesStore(store);
      return sendJson(res, 200, { ok: true, store });
    }
    return sendJson(res, 404, { error: 'Profil bulunamadi.' });
  }

  if (req.method === 'DELETE' && pathname.startsWith('/local-api/profiles/')) {
    const id = pathname.replace('/local-api/profiles/', '');
    const store = readProfilesStore();
    store.profiles = store.profiles.filter((p) => p.id !== id);
    if (store.activeProfileId === id) store.activeProfileId = store.profiles[0]?.id || null;
    writeProfilesStore(store);
    return sendJson(res, 200, { ok: true, store });
  }

  if (req.method === 'POST' && pathname === '/local-api/upload') {
    const body = await readJsonBody(req);
    const saved = saveDataUrlImageToDisk(body.dataUrl, body.prefix || 'chat');
    return sendJson(res, 200, { ok: true, ...saved });
  }

  if (req.method === 'GET' && pathname.startsWith('/local-api/uploads/')) {
    const safeName = path.basename(pathname.replace('/local-api/uploads/', ''));
    const fullPath = path.join(UPLOADS_DIR, safeName);
    if (!fullPath.startsWith(UPLOADS_DIR + path.sep) || !fs.existsSync(fullPath) || !fs.statSync(fullPath).isFile()) {
      return sendJson(res, 404, { error: 'Dosya bulunamadi.' });
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'public, max-age=31536000',
    });
    const stream = fs.createReadStream(fullPath);
    stream.on('error', () => { try { res.end(); } catch {} });
    stream.pipe(res);
    return;
  }

  if (pathname.startsWith('/local-api/chat/')) {
    const roomKey = pathname.replace('/local-api/chat/', '');
    if (req.method === 'GET') {
      return sendJson(res, 200, { ok: true, roomKey, messages: readChatLog(roomKey) });
    }
    if (req.method === 'POST') {
      const msg = await readJsonBody(req);
      let imageUrl = msg.imageUrl || '';
      if (msg.imageDataUrl && msg.imageDataUrl.startsWith('data:image/')) {
        const saved = saveDataUrlImageToDisk(msg.imageDataUrl, 'chat');
        imageUrl = saved.relativeUrl;
      }
      // Don't bloat chat JSON with duplicated huge base64 avatars if avatarUrl exists
      const entry = {
        id: msg.id || `msg_${Date.now()}_${crypto.randomBytes(3).toString('hex')}`,
        author: String(msg.author || 'İzleyici').slice(0, 28),
        color: msg.color || '#d92027',
        avatarUrl: msg.avatarUrl || '',
        avatarDataUrl: msg.avatarUrl ? '' : String(msg.avatarDataUrl || '').slice(0, 32000),
        text: String(msg.text || '').slice(0, 1000),
        imageUrl,
        ts: msg.ts || Date.now(),
        self: !!msg.self,
      };
      const logs = readChatLog(roomKey);
      if (!logs.some((x) => x.id === entry.id)) {
        logs.push(entry);
        writeChatLog(roomKey, logs);
      }
      return sendJson(res, 200, { ok: true, message: entry });
    }
    if (req.method === 'DELETE') {
      const existing = readChatLog(roomKey);
      cleanupChatUploads(existing);
      writeChatLog(roomKey, []);
      return sendJson(res, 200, { ok: true });
    }
  }

  return sendJson(res, 404, { error: 'Bilinmeyen local-api ucu.' });
}

// ---- 1. STREAMING CORS PROXY + HARDENED LOCAL API (11471) ----
const proxyServer = http.createServer(async (req, res) => {
  const isLocalApi = req.url && req.url.startsWith('/local-api/');

  if (isLocalApi) {
    applyLocalApiCors(req, res);
    if (req.method === 'OPTIONS') {
      res.writeHead(204);
      res.end();
      return;
    }
    try {
      await handleLocalApi(req, res);
    } catch (err) {
      sendJson(res, 400, { error: err?.message || 'Yerel depolama hatasi.' });
    }
    return;
  }

  applyStreamCors(req, res);
  if (req.method === 'OPTIONS') {
    res.writeHead(204);
    res.end();
    return;
  }

  const upstreamHeaders = { ...req.headers };
  upstreamHeaders.host = `${STREMIO_HOST}:${STREMIO_PORT}`;
  upstreamHeaders.origin = 'https://web.stremio.com';
  delete upstreamHeaders['accept-encoding'];

  const proxyReq = http.request(
    {
      hostname: STREMIO_HOST,
      port: STREMIO_PORT,
      path: req.url,
      method: req.method,
      headers: upstreamHeaders,
      timeout: 30000,
    },
    (proxyRes) => {
      const outHeaders = { ...proxyRes.headers };
      delete outHeaders['access-control-allow-origin'];
      delete outHeaders['access-control-allow-methods'];
      delete outHeaders['access-control-allow-headers'];
      delete outHeaders['access-control-credentials'];
      outHeaders['access-control-allow-origin'] = '*';
      outHeaders['access-control-allow-methods'] = 'GET, POST, PUT, DELETE, HEAD, OPTIONS';
      outHeaders['access-control-allow-headers'] =
        req.headers['access-control-request-headers'] || 'Content-Type, Range, Accept, Origin';
      outHeaders['access-control-expose-headers'] = 'Content-Length, Content-Range, Accept-Ranges, Content-Type';
      outHeaders['cache-control'] = 'no-store, no-cache, must-revalidate, max-age=0';
      delete outHeaders['etag'];
      delete outHeaders['last-modified'];

      res.writeHead(proxyRes.statusCode || 200, outHeaders);
      proxyRes.on('error', () => { try { res.end(); } catch {} });
      proxyRes.pipe(res);
    }
  );

  proxyReq.on('timeout', () => { try { proxyReq.destroy(); } catch {} });
  proxyReq.on('error', (err) => {
    if (!res.headersSent) {
      res.writeHead(502, { 'Content-Type': 'application/json', 'Access-Control-Allow-Origin': '*' });
      res.end(JSON.stringify({ error: 'Stremio server unreachable', detail: err.message }));
    } else {
      try { res.end(); } catch {}
    }
  });
  req.on('error', () => { try { proxyReq.destroy(); } catch {} });
  req.pipe(proxyReq);
});

proxyServer.on('error', (err) => {
  console.error('[ManiFlix Bridge] Proxy port error:', err.message);
});

proxyServer.listen(PROXY_PORT, '127.0.0.1', () => {
  console.log(`[ManiFlix Bridge] Ready on http://127.0.0.1:${PROXY_PORT}`);
});

// ---- 2. OPTIONAL STATIC WEB SERVER (8765) ----
if (SERVE_WEB) {
  const webServer = http.createServer((req, res) => {
    let cleanPath = 'index.html';
    try {
      cleanPath = decodeURIComponent((req.url || '/').split('?')[0]).replace(/^\/+/, '') || 'index.html';
    } catch {
      res.writeHead(400);
      res.end('Bad request');
      return;
    }

    // Block local-data and dotfiles strictly
    if (cleanPath.toLowerCase().startsWith('local-data') || cleanPath.startsWith('.')) {
      res.writeHead(403, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Forbidden');
      return;
    }

    const fullPath = path.resolve(ROOT_DIR, cleanPath);
    const inDataDir = fullPath === DATA_DIR || fullPath.startsWith(DATA_DIR + path.sep);
    const inGitDir = fullPath.includes(path.sep + '.git' + path.sep) || fullPath.endsWith(path.sep + '.git');
    if (
      inDataDir ||
      inGitDir ||
      !fullPath.startsWith(ROOT_DIR + path.sep) ||
      !fs.existsSync(fullPath) ||
      !fs.statSync(fullPath).isFile()
    ) {
      res.writeHead(404, { 'Content-Type': 'text/plain; charset=utf-8' });
      res.end('Not found');
      return;
    }
    const ext = path.extname(fullPath).toLowerCase();
    res.writeHead(200, {
      'Content-Type': MIME[ext] || 'application/octet-stream',
      'Cache-Control': 'no-store',
    });
    const st = fs.createReadStream(fullPath);
    st.on('error', () => { try { res.end(); } catch {} });
    st.pipe(res);
  });

  webServer.on('error', (err) => {
    console.error('[ManiFlix Web] Port error:', err.message);
  });

  webServer.listen(WEB_PORT, '127.0.0.1', () => {
    console.log(`[ManiFlix Web] Ready on http://127.0.0.1:${WEB_PORT}/`);
  });
}
