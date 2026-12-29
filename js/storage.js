// Local PC Storage Client (talks to host-bridge.js /local-api/* when running on user's PC,
// with transparent browser localStorage fallback for guests joining from GitHub Pages).

import { getServerUrl } from './stremio.js';

const LS_PROFILES = 'kinosync_local_profiles_v1';
const LS_CHAT_PREFIX = 'kinosync_local_chat_v1_';

let pcDiskAvailable = false;
let pcStoragePath = '';
let pcIsOwner = false;

export function isPcDiskStorageActive() {
  return pcDiskAvailable;
}

export function isOwnerPc() {
  return pcIsOwner;
}

export function getPcStoragePath() {
  return pcStoragePath;
}

export function resolveLocalMediaUrl(relativeOrAbs) {
  if (!relativeOrAbs) return '';
  if (/^(https?:|data:|blob:)/i.test(relativeOrAbs)) return relativeOrAbs;
  return `${getServerUrl()}${relativeOrAbs.startsWith('/') ? '' : '/'}${relativeOrAbs}`;
}

export async function probePcStorage() {
  try {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 2000);
    const res = await fetch(`${getServerUrl()}/local-api/status`, { signal: ctrl.signal });
    clearTimeout(t);
    if (res.ok) {
      const data = await res.json();
      pcDiskAvailable = !!data.ok;
      pcStoragePath = data.storagePath || '';
      pcIsOwner = !!data.isOwner;
      return data;
    }
  } catch {}
  pcDiskAvailable = false;
  return { ok: false };
}

// ---- IMAGE COMPRESSION HELPER (fast P2P + crisp PC storage) ----
export function compressImageFile(file, maxDim = 1280, quality = 0.82) {
  return new Promise((resolve, reject) => {
    if (!file || !file.type?.startsWith('image/')) {
      reject(new Error('Lütfen geçerli bir fotoğraf dosyası seç.'));
      return;
    }
    const reader = new FileReader();
    reader.onerror = () => reject(new Error('Dosya okunamadı.'));
    reader.onload = () => {
      const img = new Image();
      img.onerror = () => reject(new Error('Fotoğraf işlenemedi.'));
      img.onload = () => {
        let { width, height } = img;
        if (width > maxDim || height > maxDim) {
          const ratio = Math.min(maxDim / width, maxDim / height);
          width = Math.max(1, Math.round(width * ratio));
          height = Math.max(1, Math.round(height * ratio));
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        ctx.drawImage(img, 0, 0, width, height);
        const mime = file.type === 'image/png' && maxDim <= 256 ? 'image/png' : 'image/jpeg';
        const dataUrl = canvas.toDataURL(mime, quality);
        resolve(dataUrl);
      };
      img.src = reader.result;
    };
    reader.readAsDataURL(file);
  });
}

// ---- PROFILES ----
function readLsProfiles() {
  try {
    const raw = localStorage.getItem(LS_PROFILES);
    if (raw) return JSON.parse(raw);
  } catch {}
  return { activeProfileId: null, profiles: [] };
}

function writeLsProfiles(store) {
  try { localStorage.setItem(LS_PROFILES, JSON.stringify(store)); } catch {}
}

export async function loadProfiles() {
  if (pcDiskAvailable) {
    try {
      const res = await fetch(`${getServerUrl()}/local-api/profiles`);
      if (res.ok) {
        const data = await res.json();
        writeLsProfiles(data);
        return data;
      }
    } catch {}
  }
  return readLsProfiles();
}

export async function saveProfile(profileInput) {
  if (pcDiskAvailable) {
    const res = await fetch(`${getServerUrl()}/local-api/profiles`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(profileInput),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Profil kaydedilemedi.');
    writeLsProfiles(data.store);
    return data;
  }

  // Fallback for browser-only guests
  const store = readLsProfiles();
  const id = profileInput.id || `prof_${Date.now()}`;
  const profile = {
    id,
    name: String(profileInput.name || 'İzleyici').trim().slice(0, 28) || 'İzleyici',
    bio: String(profileInput.bio || '').trim().slice(0, 80),
    color: profileInput.color || '#7c5cff',
    avatarUrl: '',
    avatarDataUrl: profileInput.avatarDataUrl || profileInput.existingAvatarDataUrl || '',
    updatedAt: Date.now(),
  };
  const idx = store.profiles.findIndex((p) => p.id === id);
  if (idx >= 0) store.profiles[idx] = { ...store.profiles[idx], ...profile };
  else store.profiles.push({ ...profile, createdAt: Date.now() });
  store.activeProfileId = id;
  writeLsProfiles(store);
  return { ok: true, profile, store };
}

export async function setActiveProfile(id) {
  if (pcDiskAvailable) {
    const res = await fetch(`${getServerUrl()}/local-api/profiles/active`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id }),
    });
    if (res.ok) {
      const data = await res.json();
      writeLsProfiles(data.store);
      return data.store;
    }
  }
  const store = readLsProfiles();
  store.activeProfileId = id;
  writeLsProfiles(store);
  return store;
}

export async function deleteProfile(id) {
  if (pcDiskAvailable) {
    const res = await fetch(`${getServerUrl()}/local-api/profiles/${encodeURIComponent(id)}`, {
      method: 'DELETE',
    });
    if (res.ok) {
      const data = await res.json();
      writeLsProfiles(data.store);
      return data.store;
    }
  }
  const store = readLsProfiles();
  store.profiles = store.profiles.filter((p) => p.id !== id);
  if (store.activeProfileId === id) store.activeProfileId = store.profiles[0]?.id || null;
  writeLsProfiles(store);
  return store;
}

// ---- CHAT LOGS & PHOTOS ----
export async function loadChatHistory(roomKey = 'solo') {
  const key = (roomKey || 'solo').toLowerCase();
  if (pcDiskAvailable) {
    try {
      const res = await fetch(`${getServerUrl()}/local-api/chat/${encodeURIComponent(key)}`);
      if (res.ok) {
        const data = await res.json();
        return data.messages || [];
      }
    } catch {}
  }
  try {
    const raw = localStorage.getItem(LS_CHAT_PREFIX + key);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

export async function persistChatMessage(roomKey, msg) {
  const key = (roomKey || 'solo').toLowerCase();
  if (pcDiskAvailable) {
    try {
      const res = await fetch(`${getServerUrl()}/local-api/chat/${encodeURIComponent(key)}`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(msg),
      });
      if (res.ok) {
        const data = await res.json();
        return data.message;
      }
    } catch {}
  }

  // Fallback for browser-only guests (store text + small thumbnails)
  try {
    const list = await loadChatHistory(key);
    const entry = {
      id: msg.id || `msg_${Date.now()}`,
      author: msg.author,
      color: msg.color,
      avatarDataUrl: msg.avatarDataUrl || '',
      text: msg.text || '',
      imageDataUrl: msg.imageDataUrl || '',
      ts: msg.ts || Date.now(),
      self: !!msg.self,
    };
    if (!list.some((x) => x.id === entry.id)) {
      list.push(entry);
      localStorage.setItem(LS_CHAT_PREFIX + key, JSON.stringify(list.slice(-60)));
    }
    return entry;
  } catch {
    return msg;
  }
}

export async function clearChatHistory(roomKey = 'solo') {
  const key = (roomKey || 'solo').toLowerCase();
  if (pcDiskAvailable) {
    try {
      await fetch(`${getServerUrl()}/local-api/chat/${encodeURIComponent(key)}`, { method: 'DELETE' });
    } catch {}
  }
  localStorage.removeItem(LS_CHAT_PREFIX + key);
}
