// Stremio Local Engine + Cinemeta + OpenSubtitles v3 + Addon Protocol Client

const CINEMETA_BASE = 'https://v3-cinemeta.strem.io';
const OPENSUBTITLES_BASE = 'https://opensubtitles-v3.strem.io';
const STREMIO_API = 'https://api.strem.io/api';

const STORAGE_SERVER_KEY = 'kinosync_server_url';
const STORAGE_TUNNEL_KEY = 'kinosync_tunnel_url';
const STORAGE_ADDONS_KEY = 'kinosync_stream_addons';

// Built-in public Stremio stream addons so friends can host & watch even when Furkan is offline
const DEFAULT_PUBLIC_ADDONS = [
  {
    id: 'com.stremio.torrentio.addon',
    name: 'Torrentio',
    transportUrl: 'https://torrentio.strem.fun/manifest.json',
    types: ['movie', 'series'],
  },
  {
    id: 'com.linvo.stremio.tpb',
    name: 'ThePirateBay+',
    transportUrl: 'https://thepiratebay-plus.strem.fun/manifest.json',
    types: ['movie', 'series'],
  },
  {
    id: 'org.stremio.pubdomainmovies',
    name: 'Public Domain Movies',
    transportUrl: 'https://v3-publicdomainmovies.strem.io/manifest.json',
    types: ['movie'],
  },
];

export function getConfiguredAddons() {
  try {
    const raw = localStorage.getItem(STORAGE_ADDONS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {}
  return DEFAULT_PUBLIC_ADDONS;
}

export function getServerUrl() {
  return (localStorage.getItem(STORAGE_SERVER_KEY) || 'http://127.0.0.1:11471').replace(/\/+$/, '');
}

export function setServerUrl(url) {
  const clean = (url || 'http://127.0.0.1:11471').trim().replace(/\/+$/, '');
  localStorage.setItem(STORAGE_SERVER_KEY, clean);
  return clean;
}

export function getHostTunnelUrl() {
  return (localStorage.getItem(STORAGE_TUNNEL_KEY) || '').trim().replace(/\/+$/, '');
}

export function setHostTunnelUrl(url) {
  const clean = (url || '').trim().replace(/\/+$/, '');
  if (clean) localStorage.setItem(STORAGE_TUNNEL_KEY, clean);
  else localStorage.removeItem(STORAGE_TUNNEL_KEY);
  return clean;
}

export async function checkEngineAt(baseUrl) {
  const base = (baseUrl || '').replace(/\/+$/, '');
  if (!base) return { online: false, error: 'URL yok' };
  try {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 3500);
    const res = await fetch(`${base}/settings`, { signal: ctrl.signal });
    clearTimeout(timer);
    if (!res.ok) return { online: false, error: `HTTP ${res.status}` };
    const data = await res.json();
    return {
      online: true,
      version: data?.values?.serverVersion || 'aktif',
      cacheGB: data?.values?.cacheSize ? Math.round(data.values.cacheSize / 1073741824) : 0,
    };
  } catch (err) {
    return { online: false, error: err?.message || 'Bağlanılamadı' };
  }
}

export function saveConfiguredAddons(addons) {
  localStorage.setItem(STORAGE_ADDONS_KEY, JSON.stringify(addons));
  // Also persist to local PC disk if host-bridge is running
  fetch(`${getServerUrl()}/local-api/addons`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ addons }),
  }).catch(() => {});
}

export async function syncAddonsFromPcDisk() {
  try {
    const res = await fetch(`${getServerUrl()}/local-api/addons`);
    if (!res.ok) return getConfiguredAddons();
    const data = await res.json();
    if (Array.isArray(data.addons) && data.addons.length > 0) {
      localStorage.setItem(STORAGE_ADDONS_KEY, JSON.stringify(data.addons));
      return data.addons;
    }
  } catch {}
  return getConfiguredAddons();
}

export async function checkLocalEngine() {
  return checkEngineAt(getServerUrl());
}

// Fetch user's stream-capable Stremio addons using Stremio API (credentials stay transient in memory)
export async function importAddonsFromStremioAccount(email, password) {
  const loginRes = await fetch(`${STREMIO_API}/login`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'Login', email, password, facebook: false }),
  });
  const loginData = await loginRes.json();
  if (loginData.error || !loginData?.result?.authKey) {
    throw new Error(loginData?.error?.message || 'Stremio girişi başarısız.');
  }
  const authKey = loginData.result.authKey;

  const colRes = await fetch(`${STREMIO_API}/addonCollectionGet`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ type: 'AddonCollectionGet', authKey, update: true }),
  });
  const colData = await colRes.json();
  const rawAddons = colData?.result?.addons || [];

  const streamAddons = [];
  const seen = new Set();
  for (const item of rawAddons) {
    const m = item.manifest;
    const url = item.transportUrl;
    if (!m || !url || seen.has(url)) continue;
    const resources = m.resources || [];
    const hasStream = resources.some((r) => r === 'stream' || (typeof r === 'object' && r.name === 'stream'));
    if (!hasStream) continue;
    // Skip dead legacy/http-only addons that cannot work on HTTPS GitHub Pages
    if (!url.startsWith('https://')) continue;
    seen.add(url);
    streamAddons.push({
      id: m.id,
      name: m.name || m.id,
      transportUrl: url,
      types: m.types || ['movie', 'series'],
    });
  }

  const existing = getConfiguredAddons();
  const merged = [...existing];
  for (const a of streamAddons) {
    if (!merged.some((x) => x.transportUrl === a.transportUrl)) {
      merged.push(a);
    }
  }
  saveConfiguredAddons(merged);
  return { imported: streamAddons.length, total: merged.length, addons: merged };
}

export async function addCustomAddonUrl(manifestUrl) {
  let clean = manifestUrl.trim();
  if (!clean.endsWith('/manifest.json')) {
    clean = clean.replace(/\/+$/, '') + '/manifest.json';
  }
  const res = await fetch(clean);
  if (!res.ok) throw new Error(`Manifest alınamadı (HTTP ${res.status})`);
  const manifest = await res.json();
  const entry = {
    id: manifest.id || clean,
    name: manifest.name || manifest.id || 'Özel Eklenti',
    transportUrl: clean,
    types: manifest.types || ['movie', 'series'],
  };
  const existing = getConfiguredAddons().filter((a) => a.transportUrl !== clean);
  existing.unshift(entry);
  saveConfiguredAddons(existing);
  return entry;
}

export function removeConfiguredAddon(transportUrl) {
  const next = getConfiguredAddons().filter((a) => a.transportUrl !== transportUrl);
  saveConfiguredAddons(next);
  return next;
}

// Cinemeta Catalog & Meta
export async function fetchPopularCatalog(type = 'movie') {
  const res = await fetch(`${CINEMETA_BASE}/catalog/${type}/top.json`);
  if (!res.ok) throw new Error('Cinemeta katalog alınamadı');
  const data = await res.json();
  return (data.metas || []).slice(0, 36);
}

export async function searchCatalog(type = 'movie', query = '') {
  const q = encodeURIComponent(query.trim());
  if (!q) return fetchPopularCatalog(type);
  const res = await fetch(`${CINEMETA_BASE}/catalog/${type}/top/search=${q}.json`);
  if (!res.ok) throw new Error('Arama başarısız');
  const data = await res.json();
  return (data.metas || []).slice(0, 36);
}

export async function fetchMeta(type, id) {
  const res = await fetch(`${CINEMETA_BASE}/meta/${type}/${encodeURIComponent(id)}.json`);
  if (!res.ok) throw new Error('İçerik detayı alınamadı');
  const data = await res.json();
  return data.meta;
}

// Query all configured Stremio stream addons in parallel
export async function fetchStreamsForVideo(type, videoId) {
  const addons = getConfiguredAddons().filter((a) => !a.types || a.types.includes(type));
  if (!addons.length) return { streams: [], noAddons: true };

  const tasks = addons.map(async (addon) => {
    try {
      const base = addon.transportUrl.replace(/\/manifest\.json$/i, '');
      const url = `${base}/stream/${type}/${encodeURIComponent(videoId)}.json`;
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 8000);
      const res = await fetch(url, { signal: ctrl.signal });
      clearTimeout(timer);
      if (!res.ok) return [];
      const data = await res.json();
      return (data.streams || [])
        .filter((s) => s.infoHash || s.url)
        .map((s) => ({
          ...s,
          addonName: addon.name,
        }));
    } catch {
      return [];
    }
  });

  const results = await Promise.all(tasks);
  return { streams: results.flat(), noAddons: false };
}

// OpenSubtitles v3 automatic subtitle lookup (prioritizing Turkish & English)
export async function fetchSubtitles(type, videoId) {
  if (!type || !videoId) return [];
  try {
    const res = await fetch(`${OPENSUBTITLES_BASE}/subtitles/${type}/${encodeURIComponent(videoId)}.json`);
    if (!res.ok) return [];
    const data = await res.json();
    const subs = data.subtitles || [];
    const rank = (lang) => {
      const l = (lang || '').toLowerCase();
      if (l === 'tur' || l === 'tr') return 0;
      if (l === 'eng' || l === 'en') return 1;
      return 2;
    };
    return subs
      .filter((s) => s.url)
      .sort((a, b) => rank(a.lang) - rank(b.lang))
      .slice(0, 40);
  } catch {
    return [];
  }
}

// Parse user-pasted magnet, infoHash, Stremio URL, or direct HTTP stream
export function parseDirectInput(rawInput, customTitle = '', customFileIdx = '') {
  const input = rawInput.trim();
  if (!input) throw new Error('Lütfen bir link veya magnet yapıştır.');

  // 1. Magnet link
  if (input.toLowerCase().startsWith('magnet:?')) {
    const xtMatch = input.match(/btih:([a-fA-F0-9]{40}|[a-zA-Z2-7]{32})/i);
    if (!xtMatch) throw new Error('Geçerli bir magnet infoHash bulunamadı.');
    const infoHash = xtMatch[1].toLowerCase();
    const trackers = [];
    const trRegex = /[?&]tr=([^&]+)/gi;
    let m;
    while ((m = trRegex.exec(input)) !== null) {
      trackers.push('tracker:' + decodeURIComponent(m[1]));
    }
    const dnMatch = input.match(/[?&]dn=([^&]+)/i);
    const title = customTitle || (dnMatch ? decodeURIComponent(dnMatch[1].replace(/\+/g, ' ')) : `Magnet (${infoHash.slice(0, 8)})`);
    return {
      title,
      infoHash,
      fileIdx: customFileIdx !== '' ? Number(customFileIdx) : null,
      sources: trackers,
      url: null,
    };
  }

  // 2. Local Stremio server URL: http://127.0.0.1:11470/<infoHash>/<fileIdx>
  const localMatch = input.match(/\/([a-fA-F0-9]{40})\/(\d+)/);
  if (localMatch) {
    return {
      title: customTitle || `Stremio Yayını (${localMatch[1].slice(0, 8)})`,
      infoHash: localMatch[1].toLowerCase(),
      fileIdx: Number(localMatch[2]),
      sources: [],
      url: null,
    };
  }

  // 3. Raw 40-char infoHash
  if (/^[a-fA-F0-9]{40}$/.test(input)) {
    return {
      title: customTitle || `Torrent (${input.slice(0, 8)})`,
      infoHash: input.toLowerCase(),
      fileIdx: customFileIdx !== '' ? Number(customFileIdx) : null,
      sources: [],
      url: null,
    };
  }

  // 4. Direct HTTP/HTTPS URL (MP4, MKV, M3U8, Debrid link)
  if (/^https?:\/\//i.test(input)) {
    return {
      title: customTitle || 'Direkt Yayın',
      infoHash: null,
      fileIdx: null,
      sources: [],
      url: input,
    };
  }

  throw new Error('Desteklenmeyen format. Magnet, Stremio linki, 40 haneli InfoHash veya HTTP(S) video linki gir.');
}

// Register torrent engine on target Stremio server (local or Host's Cloudflare tunnel) & resolve exact video fileIdx
export async function prepareMediaPlayback(media, preferMode = 'hls', engineBaseOverride = null) {
  const base = (engineBaseOverride || getServerUrl()).replace(/\/+$/, '');

  if (media.infoHash) {
    const ih = media.infoHash.toLowerCase();
    const body = {};
    if (media.sources && media.sources.length) {
      body.peerSearch = {
        sources: media.sources,
        min: 40,
        max: 200,
      };
    }

    const createRes = await fetch(`${base}/${ih}/create`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (!createRes.ok) throw new Error(`Yerel Stremio torrent motoru başlatılamadı (HTTP ${createRes.status})`);
    const engineData = await createRes.json();

    let fileIdx = media.fileIdx;
    if (fileIdx === null || fileIdx === undefined || Number.isNaN(Number(fileIdx))) {
      const files = engineData.files || [];
      if (!files.length) {
        fileIdx = 0;
      } else {
        // Pick largest video file automatically
        const videoExts = /\.(mp4|mkv|avi|mov|webm|m4v|ts)$/i;
        let bestIdx = 0;
        let bestLen = -1;
        files.forEach((f, idx) => {
          const isVid = videoExts.test(f.name || f.path || '');
          const score = (isVid ? 1e15 : 0) + (f.length || 0);
          if (score > bestLen) {
            bestLen = score;
            bestIdx = idx;
          }
        });
        fileIdx = bestIdx;
      }
    }

    const directUrl = `${base}/${ih}/${fileIdx}`;
    const hlsUrl = `${base}/${ih}/${fileIdx}/master.m3u8`;
    return {
      resolvedFileIdx: fileIdx,
      directUrl,
      hlsUrl,
      playUrl: preferMode === 'direct' ? directUrl : hlsUrl,
      isHls: preferMode !== 'direct',
      statsUrl: `${base}/${ih}/${fileIdx}/stats.json`,
    };
  }

  if (media.url) {
    const isAlreadyHls = /\.m3u8(\?|$)/i.test(media.url);
    const isLikelyNative = /\.(mp4|webm|m4v)(\?|$)/i.test(media.url);
    if (isAlreadyHls) {
      return {
        directUrl: media.url,
        hlsUrl: media.url,
        playUrl: media.url,
        isHls: true,
        statsUrl: null,
      };
    }
    const convertId = 'ks-' + Math.abs(hashCode(media.url));
    const hlsUrl = `${base}/hlsv2/${convertId}/master.m3u8?mediaURL=${encodeURIComponent(media.url)}&maxAudioChannels=2`;
    const useDirect = preferMode === 'direct' || isLikelyNative;
    return {
      directUrl: media.url,
      hlsUrl,
      playUrl: useDirect ? media.url : hlsUrl,
      isHls: !useDirect,
      statsUrl: null,
    };
  }

  throw new Error('Oynatılabilir medya kaynağı bulunamadı.');
}

export function buildVttSubtitleUrl(subUrl, offsetMs = 0, engineBaseOverride = null) {
  const base = (engineBaseOverride || getServerUrl()).replace(/\/+$/, '');
  return `${base}/subtitles.vtt?from=${encodeURIComponent(subUrl)}&offset=${Math.round(offsetMs)}`;
}

export async function fetchStreamStats(statsUrl) {
  if (!statsUrl) return null;
  try {
    const res = await fetch(statsUrl);
    if (!res.ok) return null;
    return await res.json();
  } catch {
    return null;
  }
}

function hashCode(str) {
  let h = 0;
  for (let i = 0; i < str.length; i++) {
    h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
  }
  return h;
}
