import {
  getServerUrl,
  setServerUrl,
  getHostTunnelUrl,
  setHostTunnelUrl,
  checkLocalEngine,
  checkEngineAt,
  getConfiguredAddons,
  syncAddonsFromPcDisk,
  importAddonsFromStremioAccount,
  addCustomAddonUrl,
  removeConfiguredAddon,
  fetchPopularCatalog,
  searchCatalog,
  fetchMeta,
  fetchStreamsForVideo,
  fetchSubtitles,
  parseDirectInput,
  prepareMediaPlayback,
  buildVttSubtitleUrl,
  fetchStreamStats,
} from './stremio.js';
import {
  probePcStorage,
  isPcDiskStorageActive,
  isOwnerPc,
  getPcStoragePath,
  resolveLocalMediaUrl,
  compressImageFile,
  loadProfiles,
  saveProfile,
  setActiveProfile,
  deleteProfile,
  loadChatHistory,
  persistChatMessage,
  clearChatHistory,
} from './storage.js';
import { RoomSync, MAIN_ROOM_CODE, normalizeRoomCode } from './sync.js';
import { CinemaPlayer } from './player.js';
import { PrankAdPlayer, pickRandomAdId } from './ads.js';

const $ = (id) => document.getElementById(id);

const els = {
  splashScreen: $('splashScreen'),
  splashBar: $('splashBar'),

  workspace: $('workspace'),
  openBrowserBtn: $('openBrowserBtn'),
  browserPillLabel: $('browserPillLabel'),
  shareScreenBtn: $('shareScreenBtn'),
  sharePillLabel: $('sharePillLabel'),
  openCatalogBtn: $('openCatalogBtn'),
  chatLockBtn: $('chatLockBtn'),
  chatUnlockedIcon: $('chatUnlockedIcon'),
  chatLockedIcon: $('chatLockedIcon'),
  sidebarLockBtn: $('sidebarLockBtn'),
  chatHoverEdge: $('chatHoverEdge'),
  chatUnreadDot: $('chatUnreadDot'),
  openProfileBtn: $('openProfileBtn'),
  topbarAvatar: $('topbarAvatar'),
  topbarProfileName: $('topbarProfileName'),
  openSettingsBtn: $('openSettingsBtn'),

  playerShell: $('playerShell'),
  remoteBrowserBar: $('remoteBrowserBar'),
  rbBackBtn: $('rbBackBtn'),
  rbFwdBtn: $('rbFwdBtn'),
  rbReloadBtn: $('rbReloadBtn'),
  rbUrlInput: $('rbUrlInput'),
  rbHomeBtn: $('rbHomeBtn'),
  rbControlBadge: $('rbControlBadge'),
  videoEl: $('videoEl'),
  ytPlayerContainer: $('ytPlayerContainer'),
  dropStageHint: $('dropStageHint'),
  reactionLayer: $('reactionLayer'),
  subtitleOverlay: $('subtitleOverlay'),
  prankAdOverlay: $('prankAdOverlay'),
  emptyStage: $('emptyStage'),
  emptyBrowseBtn: $('emptyBrowseBtn'),
  emptyBrowserBtn: $('emptyBrowserBtn'),
  emptyPasteBtn: $('emptyPasteBtn'),
  emptyShareBtn: $('emptyShareBtn'),
  playerBanner: $('playerBanner'),
  playerBannerText: $('playerBannerText'),
  currentTimeLabel: $('currentTimeLabel'),
  durationLabel: $('durationLabel'),
  seekSlider: $('seekSlider'),
  seekBuffer: $('seekBuffer'),
  playPauseBtn: $('playPauseBtn'),
  playIcon: $('playIcon'),
  pauseIcon: $('pauseIcon'),
  rewindBtn: $('rewindBtn'),
  forwardBtn: $('forwardBtn'),
  muteBtn: $('muteBtn'),
  volumeSlider: $('volumeSlider'),
  forceSyncBtn: $('forceSyncBtn'),
  modeSelect: $('modeSelect'),
  audioTrackSelect: $('audioTrackSelect'),
  subtitleBtn: $('subtitleBtn'),
  speedSelect: $('speedSelect'),
  toggleSidebarBtn: $('toggleSidebarBtn'),
  fullscreenBtn: $('fullscreenBtn'),

  npPoster: $('npPoster'),
  npTitle: $('npTitle'),
  npMeta: $('npMeta'),
  streamStats: $('streamStats'),
  statSpeed: $('statSpeed'),
  statPeers: $('statPeers'),
  syncDriftPill: $('syncDriftPill'),
  dockAvatars: $('dockAvatars'),
  hostPrankAdBtn: $('hostPrankAdBtn'),
  remoteControlBtn: $('remoteControlBtn'),
  remoteBtnLabel: $('remoteBtnLabel'),

  sidebar: $('sidebar'),
  chatTab: $('chatTab'),
  queueTab: $('queueTab'),
  queueCount: $('queueCount'),
  queueList: $('queueList'),
  playNextQueueBtn: $('playNextQueueBtn'),
  queueQuickForm: $('queueQuickForm'),
  queueQuickInput: $('queueQuickInput'),
  memberCount: $('memberCount'),
  clearChatBtn: $('clearChatBtn'),
  chatDropHint: $('chatDropHint'),
  chatMessages: $('chatMessages'),
  pendingPhotoBar: $('pendingPhotoBar'),
  pendingPhotoImg: $('pendingPhotoImg'),
  pendingPhotoName: $('pendingPhotoName'),
  removePendingPhotoBtn: $('removePendingPhotoBtn'),
  emojiPopover: $('emojiPopover'),
  chatForm: $('chatForm'),
  chatPhotoInput: $('chatPhotoInput'),
  attachPhotoBtn: $('attachPhotoBtn'),
  toggleEmojiBtn: $('toggleEmojiBtn'),
  chatInput: $('chatInput'),
  chatStorageFoot: $('chatStorageFoot'),
  hostControlsCard: $('hostControlsCard'),
  remoteLockToggle: $('remoteLockToggle'),
  autoPauseBufferToggle: $('autoPauseBufferToggle'),
  memberList: $('memberList'),

  firstNameModal: $('firstNameModal'),
  firstNameForm: $('firstNameForm'),
  firstNameInput: $('firstNameInput'),

  profileModal: $('profileModal'),
  profilePreviewAvatar: $('profilePreviewAvatar'),
  profileAvatarFile: $('profileAvatarFile'),
  chooseAvatarBtn: $('chooseAvatarBtn'),
  removeAvatarBtn: $('removeAvatarBtn'),
  editingProfileId: $('editingProfileId'),
  profileNameInput: $('profileNameInput'),
  profileBioInput: $('profileBioInput'),
  profileColorSwatches: $('profileColorSwatches'),
  saveProfileBtn: $('saveProfileBtn'),
  newProfileBtn: $('newProfileBtn'),
  profileStorageLabel: $('profileStorageLabel'),
  savedProfilesList: $('savedProfilesList'),

  catalogModal: $('catalogModal'),
  catalogDiscoverPane: $('catalogDiscoverPane'),
  catalogDirectPane: $('catalogDirectPane'),
  searchTypeSelect: $('searchTypeSelect'),
  catalogSearchInput: $('catalogSearchInput'),
  catalogSearchBtn: $('catalogSearchBtn'),
  catalogGridView: $('catalogGridView'),
  catalogSectionLabel: $('catalogSectionLabel'),
  posterGrid: $('posterGrid'),
  catalogDetailView: $('catalogDetailView'),
  backToGridBtn: $('backToGridBtn'),
  detailHeader: $('detailHeader'),
  episodePickerWrap: $('episodePickerWrap'),
  seasonTabs: $('seasonTabs'),
  episodeList: $('episodeList'),
  refreshStreamsBtn: $('refreshStreamsBtn'),
  streamList: $('streamList'),
  directTitleInput: $('directTitleInput'),
  directUrlInput: $('directUrlInput'),
  directFileIdxInput: $('directFileIdxInput'),
  playDirectBtn: $('playDirectBtn'),
  queueDirectBtn: $('queueDirectBtn'),

  subtitleModal: $('subtitleModal'),
  subOffsetValue: $('subOffsetValue'),
  subSizeSlider: $('subSizeSlider'),
  subSizeValue: $('subSizeValue'),
  localSubFile: $('localSubFile'),
  disableSubBtn: $('disableSubBtn'),
  subtitleList: $('subtitleList'),

  settingsModal: $('settingsModal'),
  serverUrlInput: $('serverUrlInput'),
  testServerBtn: $('testServerBtn'),
  hostTunnelInput: $('hostTunnelInput'),
  saveTunnelBtn: $('saveTunnelBtn'),
  serverTestResult: $('serverTestResult'),
  pcStoragePathNote: $('pcStoragePathNote'),
  stremioEmailInput: $('stremioEmailInput'),
  stremioPassInput: $('stremioPassInput'),
  syncStremioAddonsBtn: $('syncStremioAddonsBtn'),
  addonSyncStatus: $('addonSyncStatus'),
  customAddonInput: $('customAddonInput'),
  addCustomAddonBtn: $('addCustomAddonBtn'),
  configuredAddonsList: $('configuredAddonsList'),

  photoLightbox: $('photoLightbox'),
  diagModal: $('diagModal'),
  diagRoomRole: $('diagRoomRole'),
  diagPing: $('diagPing'),
  diagDrift: $('diagDrift'),
  diagEngine: $('diagEngine'),
  diagResyncBtn: $('diagResyncBtn'),
  diagReconnectBtn: $('diagReconnectBtn'),
  lightboxCaption: $('lightboxCaption'),
  lightboxDownload: $('lightboxDownload'),
  closeLightboxBtn: $('closeLightboxBtn'),
  lightboxImg: $('lightboxImg'),

  toastStack: $('toastStack'),
};

const state = {
  localEngineOnline: false,
  localEngineVersion: '',
  profilesStore: { activeProfileId: null, profiles: [] },
  activeProfile: null,
  draftAvatarDataUrl: '',
  draftColor: '#d92027',
  pendingPhotoDataUrl: '',
  pendingPhotoName: '',
  currentMedia: null,
  currentLoadId: null,
  currentPlayback: null,
  currentSubtitle: null,
  availableSubtitles: [],
  statsTimer: null,
  idleControlsTimer: null,
  isSeekingSlider: false,
  detailMeta: null,
  selectedVideoId: null,
  selectedSeason: 1,
  wasPlayingBeforeAd: false,
  isSharingScreen: false,
  viewingRemoteScreen: false,
  viewingLiveBrowser: false,
  browserOpen: false,
  browserStreamActive: false,
  browserUrl: '',
  browserIframe: '',
  chatLocked: false,
  chatPeekTimer: null,
  loadSeq: 0,
  lastTungAt: 0,
  pausedForGuestBuffer: false,
  localObjectUrl: '',
  lastDriftMs: 0,
};

// ---- UTILITIES ----
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  els.toastStack.appendChild(el);
  setTimeout(() => el.remove(), 3400);
}

function escapeText(s) {
  return String(s || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function safeMediaSrc(raw) {
  const s = String(raw || '').trim();
  if (!s) return '';
  if (/^data:image\/(png|jpeg|jpg|webp|gif);base64,[a-z0-9+/=\s]+$/i.test(s)) return s;
  if (/^https?:\/\/[^\s"'<>]+$/i.test(s)) return s;
  if (/^\/local-api\/uploads\/[a-z0-9._-]+$/i.test(s)) return resolveLocalMediaUrl(s);
  return '';
}

function formatTime(sec) {
  if (!Number.isFinite(sec) || sec < 0) return '00:00';
  const total = Math.floor(sec);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const pad = (n) => String(n).padStart(2, '0');
  return h > 0 ? `${h}:${pad(m)}:${pad(s)}` : `${pad(m)}:${pad(s)}`;
}

function hasNativeBrowser() {
  return Boolean(window.chrome && window.chrome.webview && typeof window.chrome.webview.postMessage === 'function');
}

function postNative(obj) {
  if (!hasNativeBrowser()) return;
  try { window.chrome.webview.postMessage(JSON.stringify(obj)); } catch {}
}

function getStageBoundsPayload() {
  const r = els.playerShell.getBoundingClientRect();
  // When hover-chat overlay is currently peeking open, shrink browser width so chat stays 100% visible over FilmMakinesi!
  const peekOpen = els.workspace.classList.contains('chat-autohide') && els.workspace.classList.contains('chat-peek-open');
  const peekOffset = peekOpen ? 258 : 0;
  return {
    x: r.left,
    y: r.top,
    w: Math.max(200, r.width - peekOffset),
    h: r.height,
    vw: window.innerWidth,
    vh: window.innerHeight,
  };
}

function sendBrowserBounds() {
  if (!state.browserOpen || !hasNativeBrowser()) return;
  postNative({ type: 'browser_bounds', ...getStageBoundsPayload() });
}

function syncNativeBrowserOverlayVisibility() {
  if (!state.browserOpen || !hasNativeBrowser()) return;
  const anyOverlayOpen =
    !els.photoLightbox.classList.contains('hidden') ||
    !els.prankAdOverlay.classList.contains('hidden') ||
    Array.from(document.querySelectorAll('.modal-backdrop')).some((m) => !m.classList.contains('hidden'));
  postNative({ type: 'browser_set_visible', visible: !anyOverlayOpen });
}

function openModal(id) {
  $(id)?.classList.remove('hidden');
  syncNativeBrowserOverlayVisibility();
}
function closeModal(id) {
  $(id)?.classList.add('hidden');
  syncNativeBrowserOverlayVisibility();
}
function getCurrentRoomKey() { return sync.roomCode ? sync.roomCode.toLowerCase() : 'solo'; }

function renderAvatarInto(el, profileOrMember) {
  const name = profileOrMember?.name || profileOrMember?.author || '?';
  const initial = name.trim()[0]?.toUpperCase() || '?';
  const color = /^#[0-9a-f]{3,8}$/i.test(profileOrMember?.color || '') ? profileOrMember.color : '#d92027';
  const imgSrc = safeMediaSrc(profileOrMember?.avatarDataUrl) || safeMediaSrc(resolveLocalMediaUrl(profileOrMember?.avatarUrl));
  el.style.background = color;
  el.textContent = '';
  if (imgSrc) {
    const img = document.createElement('img');
    img.src = imgSrc;
    img.alt = '';
    el.appendChild(img);
  } else {
    el.textContent = initial;
  }
}

function openPhotoLightbox(src, caption = '') {
  els.lightboxImg.src = src;
  els.lightboxCaption.textContent = caption;
  els.lightboxDownload.href = src;
  els.photoLightbox.classList.remove('hidden');
  syncNativeBrowserOverlayVisibility();
}

// ---- CHAT & REACTIONS ----
function appendSystemMsg(text) {
  const div = document.createElement('div');
  div.className = 'sys-msg';
  div.textContent = text;
  els.chatMessages.appendChild(div);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

function renderChatMessageEl(msg) {
  const row = document.createElement('div');
  row.className = `chat-row${msg.self ? ' self' : ''}`;

  const av = document.createElement('div');
  av.className = 'avatar sm';
  renderAvatarInto(av, msg);

  const body = document.createElement('div');
  body.className = 'chat-body';

  const timeStr = new Date(msg.ts || Date.now()).toLocaleTimeString('tr-TR', { hour: '2-digit', minute: '2-digit' });
  const meta = document.createElement('div');
  meta.className = 'chat-meta';
  meta.innerHTML = `<span class="chat-author"></span><span class="chat-time">${timeStr}</span>`;
  meta.querySelector('.chat-author').textContent = msg.author || 'Misafir';
  body.appendChild(meta);

  if (msg.text) {
    const txt = document.createElement('div');
    txt.className = 'chat-text';
    txt.textContent = msg.text;
    body.appendChild(txt);
  }

  const photoSrc = safeMediaSrc(msg.imageDataUrl) || safeMediaSrc(resolveLocalMediaUrl(msg.imageUrl));
  if (photoSrc) {
    const img = document.createElement('img');
    img.className = 'chat-photo';
    img.src = photoSrc;
    img.alt = 'Fotoğraf';
    img.loading = 'lazy';
    img.addEventListener('click', () => openPhotoLightbox(photoSrc, `${msg.author || ''} · ${timeStr}`));
    body.appendChild(img);
  }

  row.appendChild(av);
  row.appendChild(body);
  els.chatMessages.appendChild(row);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

async function handleChatMessage(msg, shouldPersist = true) {
  renderChatMessageEl(msg);
  if (state.chatLocked && !els.workspace.classList.contains('chat-peek-open') && !msg.self) {
    els.chatUnreadDot?.classList.remove('hidden');
  }
  if (shouldPersist) await persistChatMessage(getCurrentRoomKey(), msg);
}

async function reloadRoomChatHistory() {
  els.chatMessages.innerHTML = '';
  const history = await loadChatHistory(getCurrentRoomKey());
  history.forEach((m) => renderChatMessageEl(m));
}

async function stageChatPhotoFile(file) {
  try {
    const compressed = await compressImageFile(file, 1280, 0.82);
    state.pendingPhotoDataUrl = compressed;
    state.pendingPhotoName = file.name || 'Ekran görüntüsü';
    els.pendingPhotoImg.src = compressed;
    els.pendingPhotoName.textContent = state.pendingPhotoName;
    els.pendingPhotoBar.classList.remove('hidden');
    els.chatInput.focus();
  } catch (err) {
    toast(err.message, 'err');
  }
}

function clearPendingPhoto() {
  state.pendingPhotoDataUrl = '';
  state.pendingPhotoName = '';
  els.pendingPhotoImg.src = '';
  els.pendingPhotoBar.classList.add('hidden');
  els.chatPhotoInput.value = '';
}

function spawnReaction(emoji, senderId = null) {
  const seat = senderId
    ? els.dockAvatars.querySelector(`.seat-tile[data-member-id="${CSS.escape(senderId)}"]`)
    : els.dockAvatars.querySelector('.seat-tile');
  if (seat) {
    const pop = document.createElement('span');
    pop.className = 'seat-burst';
    pop.textContent = emoji;
    seat.appendChild(pop);
    setTimeout(() => pop.remove(), 1900);
  }
  const el = document.createElement('div');
  el.className = 'floating-emoji';
  el.textContent = emoji;
  el.style.left = `${14 + Math.random() * 72}%`;
  els.reactionLayer.appendChild(el);
  setTimeout(() => el.remove(), 2500);
}

function spawnTungRain({ text, author, color }) {
  const now = Date.now();
  if (now - state.lastTungAt < 1500) return; // Rate-limit against peer DOM spam
  state.lastTungAt = now;
  const phrase = String(text || 'TUNG TUNG TUNG SAHUR 🪵').trim();
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (AC) {
      const ctx = new AC();
      [0, 0.14, 0.28].forEach((offset, idx) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        const f = idx === 2 ? 290 : 230;
        osc.frequency.setValueAtTime(f, ctx.currentTime + offset);
        osc.frequency.exponentialRampToValueAtTime(f * 0.45, ctx.currentTime + offset + 0.11);
        gain.gain.setValueAtTime(0.15, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.12);
        osc.connect(gain); gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset); osc.stop(ctx.currentTime + offset + 0.13);
      });
      setTimeout(() => { try { ctx.close(); } catch {} }, 800);
    }
  } catch {}

  const palette = [color || '#ffdf4d', '#ffffff', '#ff6b6b', '#ffd166', '#6ee7b7', '#93c5fd'];
  for (let i = 0; i < 12; i++) {
    setTimeout(() => {
      const el = document.createElement('div');
      el.className = 'tung-drop';
      el.textContent = i % 4 === 3 ? `🪵 ${phrase}` : phrase;
      el.style.left = `${4 + Math.random() * 76}%`;
      el.style.fontSize = `${Math.round(20 + Math.random() * 18)}px`;
      el.style.color = palette[i % palette.length];
      const dur = (3.4 + Math.random() * 2.1).toFixed(2);
      el.style.setProperty('--fall-dur', `${dur}s`);
      el.style.setProperty('--tilt', `${Math.round(-12 + Math.random() * 24)}deg`);
      el.style.setProperty('--tilt-end', `${Math.round(-16 + Math.random() * 32)}deg`);
      els.reactionLayer.appendChild(el);
      setTimeout(() => el.remove(), (Number(dur) + 0.3) * 1000);
    }, i * 160);
  }
}

function setBanner(visible, text = '') {
  els.playerBanner.classList.toggle('hidden', !visible);
  if (text) els.playerBannerText.textContent = text;
}

// ---- PROFILES (NEVER HARDCODE "FURKAN" FOR FRIENDS!) ----
function applyActiveProfile(profile) {
  state.activeProfile = profile;
  if (!profile) return;
  sync.setProfile(profile);
  renderAvatarInto(els.topbarAvatar, profile);
  els.topbarProfileName.textContent = profile.name;
  renderMembers(sync.getMembersArray());
}

function fillProfileEditor(profile) {
  els.editingProfileId.value = profile?.id || '';
  els.profileNameInput.value = profile?.name || '';
  els.profileBioInput.value = profile?.bio || '';
  state.draftColor = profile?.color || '#d92027';
  state.draftAvatarDataUrl = profile?.avatarDataUrl || resolveLocalMediaUrl(profile?.avatarUrl) || '';
  els.profileColorSwatches.querySelectorAll('.swatch').forEach((sw) => {
    sw.classList.toggle('active', sw.dataset.color === state.draftColor);
  });
  updateProfilePreview();
}

function updateProfilePreview() {
  renderAvatarInto(els.profilePreviewAvatar, {
    name: els.profileNameInput.value || '?',
    color: state.draftColor,
    avatarDataUrl: state.draftAvatarDataUrl,
  });
}

function renderSavedProfilesList() {
  const { profiles, activeProfileId } = state.profilesStore;
  els.profileStorageLabel.textContent = sync.isOwner && isPcDiskStorageActive() ? 'local-data/profiles.json' : '';
  if (!profiles.length) {
    els.savedProfilesList.innerHTML = '<div class="muted-note">Kayıtlı profil yok.</div>';
    return;
  }
  els.savedProfilesList.innerHTML = '';
  profiles.forEach((p) => {
    const row = document.createElement('div');
    row.className = `saved-profile-row${p.id === activeProfileId ? ' active' : ''}`;
    const left = document.createElement('div');
    left.className = 'saved-profile-left';
    const av = document.createElement('div');
    av.className = 'avatar sm';
    renderAvatarInto(av, p);
    const txt = document.createElement('div');
    txt.innerHTML = `<div class="member-name">${escapeText(p.name)}</div><div class="member-sub">${escapeText(p.bio || '')}</div>`;
    left.appendChild(av);
    left.appendChild(txt);

    const actions = document.createElement('div');
    actions.className = 'inline-actions';
    if (p.id !== activeProfileId) {
      const useBtn = document.createElement('button');
      useBtn.className = 'btn secondary sm';
      useBtn.textContent = 'Seç';
      useBtn.addEventListener('click', async () => {
        state.profilesStore = await setActiveProfile(p.id);
        const chosen = state.profilesStore.profiles.find((x) => x.id === p.id);
        applyActiveProfile(chosen);
        fillProfileEditor(chosen);
        renderSavedProfilesList();
      });
      actions.appendChild(useBtn);
    }
    if (profiles.length > 1) {
      const delBtn = document.createElement('button');
      delBtn.className = 'btn-inline danger';
      delBtn.textContent = 'Sil';
      delBtn.addEventListener('click', async () => {
        state.profilesStore = await deleteProfile(p.id);
        const active = state.profilesStore.profiles.find((x) => x.id === state.profilesStore.activeProfileId) || state.profilesStore.profiles[0];
        if (active) { applyActiveProfile(active); fillProfileEditor(active); }
        renderSavedProfilesList();
      });
      actions.appendChild(delBtn);
    }
    row.appendChild(left);
    row.appendChild(actions);
    els.savedProfilesList.appendChild(row);
  });
}

function promptForFirstName() {
  return new Promise((resolve) => {
    openModal('firstNameModal');
    setTimeout(() => els.firstNameInput.focus(), 60);
    const onSubmit = async (e) => {
      e.preventDefault();
      const name = els.firstNameInput.value.trim();
      if (!name) return;
      els.firstNameForm.removeEventListener('submit', onSubmit);
      closeModal('firstNameModal');
      const colors = ['#d92027', '#e5a93c', '#5b8fb9', '#4e9a75', '#a67c52', '#8b6f9e'];
      const color = colors[Math.floor(Math.random() * colors.length)];
      const created = await saveProfile({ name, bio: '', color });
      state.profilesStore = created.store;
      resolve(created.profile);
    };
    els.firstNameForm.addEventListener('submit', onSubmit);
  });
}

async function initProfiles() {
  state.profilesStore = await loadProfiles();
  let active =
    state.profilesStore.profiles.find((p) => p.id === state.profilesStore.activeProfileId) ||
    state.profilesStore.profiles[0];

  if (!active) {
    if (isOwnerPc()) {
      const created = await saveProfile({ name: 'Furkan', bio: '', color: '#d92027' });
      state.profilesStore = created.store;
      active = created.profile;
    } else {
      // Ask friend for their own name so nobody gets called "Furkan"!
      active = await promptForFirstName();
    }
  }

  applyActiveProfile(active);
  fillProfileEditor(active);
  renderSavedProfilesList();
}

// ---- ENGINE & STATUS ----
function getEffectiveEngineBase() {
  if (sync.role === 'guest') {
    if (state.localEngineOnline) return getServerUrl();
    if (sync.hostTunnelUrl) return sync.hostTunnelUrl;
  }
  return getServerUrl();
}

function updateEngineBadge() {
  updateDiagModal();
}

function updateStorageStatusUI() {
  els.openSettingsBtn.classList.toggle('hidden', !sync.isOwner);
  els.chatStorageFoot.classList.toggle('hidden', !sync.isOwner);
  if (sync.isOwner && isPcDiskStorageActive()) {
    els.chatStorageFoot.textContent = 'PC kaydı aktif';
    els.pcStoragePathNote.textContent = `Klasör: ${getPcStoragePath()}`;
  }
}

function updatePresenceUI() {
  updateDiagModal();
}

// ---- COMPACT CHAT AUTO-HIDE LOCK (mouse right edge -> slide out!) ----
function setChatLockState(locked) {
  state.chatLocked = !!locked;
  try { localStorage.setItem('maniflix_chat_locked', state.chatLocked ? '1' : '0'); } catch {}
  els.workspace.classList.toggle('chat-autohide', state.chatLocked);
  els.workspace.classList.remove('chat-peek-open');
  els.chatHoverEdge?.classList.toggle('hidden', !state.chatLocked);
  els.chatLockBtn?.classList.toggle('locked', state.chatLocked);
  els.sidebarLockBtn?.classList.toggle('locked', state.chatLocked);
  els.chatUnlockedIcon?.classList.toggle('hidden', state.chatLocked);
  els.chatLockedIcon?.classList.toggle('hidden', !state.chatLocked);
  if (!state.chatLocked) els.chatUnreadDot?.classList.add('hidden');
  setTimeout(sendBrowserBounds, 60);
}

function openChatPeek() {
  if (!state.chatLocked) return;
  clearTimeout(state.chatPeekTimer);
  els.chatUnreadDot?.classList.add('hidden');
  if (!els.workspace.classList.contains('chat-peek-open')) {
    els.workspace.classList.add('chat-peek-open');
    setTimeout(sendBrowserBounds, 30);
  }
}

function scheduleChatPeekClose() {
  if (!state.chatLocked) return;
  clearTimeout(state.chatPeekTimer);
  state.chatPeekTimer = setTimeout(() => {
    if (document.activeElement === els.chatInput) return;
    els.workspace.classList.remove('chat-peek-open');
    setTimeout(sendBrowserBounds, 30);
  }, 260);
}

function updateRemoteUI() {
  els.hostPrankAdBtn.classList.toggle('hidden', !sync.isOwner);
  const btn = els.remoteControlBtn;
  const label = els.remoteBtnLabel;
  if (sync.role === 'solo') {
    btn.className = 'remote-btn active';
    label.textContent = 'Kumanda sende';
    return;
  }
  const mine = sync.hasRemote();
  const holder = sync.getControllerMember();
  if (mine) {
    btn.className = 'remote-btn active';
    label.textContent = 'Kumanda sende';
  } else if (sync.remoteLocked && sync.role === 'guest') {
    btn.className = 'remote-btn locked';
    label.textContent = holder ? `Kumanda: ${holder.name}` : 'Kumanda kilitli';
  } else {
    btn.className = 'remote-btn';
    label.textContent = holder ? `Kumandayı al (${holder.name})` : 'Kumandayı al';
  }
}

function stopStatsPolling() {
  if (state.statsTimer) { clearInterval(state.statsTimer); state.statsTimer = null; }
  els.streamStats.classList.add('hidden');
}

function renderQueueList(queue = []) {
  els.queueCount.textContent = String(queue.length);
  if (!queue.length) {
    els.queueList.innerHTML = '<div class="muted-note">Sıra boş. Film kaynaklarından veya aşağıdan link ekleyebilirsin.</div>';
    return;
  }
  els.queueList.innerHTML = '';
  queue.forEach((item, idx) => {
    const row = document.createElement('div');
    row.className = 'queue-item';
    const left = document.createElement('div');
    left.className = 'queue-item-left';
    const titleEl = document.createElement('div');
    titleEl.className = 'queue-item-title';
    titleEl.textContent = `${idx + 1}. ${item.media?.title || 'Yayın'}`;
    const metaEl = document.createElement('div');
    metaEl.className = 'queue-item-meta';
    metaEl.textContent = `${item.addedBy || 'Misafir'}${item.media?.subtitle ? ' · ' + item.media.subtitle : ''}`;
    left.appendChild(titleEl);
    left.appendChild(metaEl);

    const actions = document.createElement('div');
    actions.className = 'queue-item-actions';
    const playBtn = document.createElement('button');
    playBtn.className = 'btn-inline accent';
    playBtn.textContent = 'Aç';
    playBtn.addEventListener('click', async () => {
      const ok = await sync.ensureRemoteAsync();
      if (!ok) return;
      sync.removeFromQueue(item.qId);
      loadMediaLocally(item.media, true);
    });
    const delBtn = document.createElement('button');
    delBtn.className = 'btn-inline danger';
    delBtn.textContent = 'Sil';
    delBtn.addEventListener('click', () => sync.removeFromQueue(item.qId));
    actions.appendChild(playBtn);
    actions.appendChild(delBtn);

    row.appendChild(left);
    row.appendChild(actions);
    els.queueList.appendChild(row);
  });
}

function updateDiagModal() {
  if (!els.diagModal || els.diagModal.classList.contains('hidden')) return;
  els.diagRoomRole.textContent = sync.role === 'host' ? 'Host' : sync.role === 'guest' ? 'Bağlı' : 'Bağlanıyor';
  els.diagPing.textContent = sync.role === 'guest' ? `${sync.rttMs} ms` : '0 ms (Host)';
  const sec = (Math.abs(state.lastDriftMs) / 1000).toFixed(2);
  els.diagDrift.textContent = sync.role === 'solo' ? '-' : `±${sec} sn`;
  els.diagEngine.textContent = state.localEngineOnline ? `Stremio ${state.localEngineVersion}` : 'Kapalı';
}

function updateDriftPill(driftMs) {
  state.lastDriftMs = Number(driftMs) || 0;
  sync.reportLocalDrift(state.lastDriftMs);
  if (sync.role === 'solo' || !state.currentMedia) {
    els.syncDriftPill.classList.add('hidden');
    return;
  }
  const absSec = Math.abs(state.lastDriftMs) / 1000;
  els.syncDriftPill.classList.remove('hidden');
  els.syncDriftPill.textContent = `±${absSec.toFixed(1)}s${sync.role === 'guest' && sync.rttMs ? ' · ' + sync.rttMs + 'ms' : ''}`;
  els.syncDriftPill.className = `sync-drift-pill ${absSec < 0.5 ? 'good' : 'warn'}`;
  updateDiagModal();
}

function setStageEmpty(isEmpty) {
  els.emptyStage.classList.toggle('hidden', !isEmpty);
  els.playerShell.classList.toggle('is-empty', !!isEmpty);
}

async function openLocalVideoFile(file) {
  if (!file) return;
  if (state.browserOpen) closeBuiltInBrowser(false);
  if (state.isSharingScreen) toggleScreenShare();
  stopStatsPolling();
  if (state.localObjectUrl) {
    try { URL.revokeObjectURL(state.localObjectUrl); } catch {}
  }
  state.localObjectUrl = URL.createObjectURL(file);
  const media = {
    title: file.name,
    subtitle: 'Yerel dosya',
    isLocalFile: true,
    loadId: `local_${Date.now()}`,
  };
  state.currentMedia = media;
  state.currentLoadId = media.loadId;
  setStageEmpty(false);
  els.npTitle.textContent = file.name;
  els.npMeta.textContent = 'Yerel dosya (orijinal kalite)';
  els.npPoster.classList.add('hidden');
  await player.loadPlayback({ isYouTube: false, isHls: false, isLocalFile: true, playUrl: state.localObjectUrl, directUrl: state.localObjectUrl }, media, null);
  toast('Yerel dosya açıldı. Arkadaşında da aynı dosya varsa oynat/duraklat senkron çalışır.', 'ok');
}

const DEFAULT_SITE_URL = 'https://filmmakinesi.to/';

// ---- LIVE 1080p HYPERBEAM BROWSER MIRROR (1 HOST STREAMS FILMMAKINESI PIXEL-FOR-PIXEL TO EVERYONE!) ----
async function startLiveBrowserMirrorStream() {
  if (!state.browserOpen || state.browserStreamActive) return;
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
      audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: false },
      windowAudio: 'window',
      systemAudio: 'include',
    });
    state.browserStreamActive = true;
    const hasAudio = stream.getAudioTracks().length > 0;
    sync.startScreenShare(stream, { isBrowserMirror: true, url: state.browserUrl });
    els.npMeta.textContent = hasAudio ? 'Canlı 1080p sesli yayın' : 'Canlı 1080p görüntü yayını';

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      state.browserStreamActive = false;
      if (state.browserOpen) closeBuiltInBrowser(true);
    });
  } catch (err) {
    // Graceful fallback: if auto-capture fails on an older OS, keep local browser open
    state.browserStreamActive = false;
  }
}

async function openBuiltInBrowser(url = DEFAULT_SITE_URL, broadcast = true) {
  if (!hasNativeBrowser()) {
    toast('Canlı FilmMakinesi tarayıcısı ManiFlix uygulamasında çalışır; ekran paylaşımı açılıyor...');
    toggleScreenShare();
    return;
  }
  if (broadcast && !sync.hasRemote()) {
    const ok = await sync.ensureRemoteAsync();
    if (!ok) return;
  }
  if (state.isSharingScreen) toggleScreenShare();
  stopStatsPolling();
  state.viewingRemoteScreen = false;
  state.viewingLiveBrowser = false;
  els.playerShell.classList.remove('live-browser-viewer');
  els.remoteBrowserBar.classList.add('hidden');
  state.currentMedia = null;
  state.currentLoadId = null;
  els.syncDriftPill.classList.add('hidden');
  player.destroyHls();
  player.destroyYouTube();
  els.videoEl.srcObject = null;
  setStageEmpty(false);
  els.npPoster.classList.add('hidden');

  state.browserOpen = true;
  state.browserUrl = url;
  els.npTitle.textContent = 'FilmMakinesi (Canlı)';
  els.npMeta.textContent = 'Canlı yayın başlatılıyor...';
  els.openBrowserBtn.classList.add('active');

  postNative({
    type: 'browser_open',
    url,
    remote: false,
    ...getStageBoundsPayload(),
  });
  syncNativeBrowserOverlayVisibility();
}

function closeBuiltInBrowser(broadcast = true) {
  if (!state.browserOpen) return;
  state.browserOpen = false;
  state.browserUrl = '';
  state.browserIframe = '';
  if (state.browserStreamActive) {
    state.browserStreamActive = false;
    sync.stopScreenShare(false);
  }
  els.openBrowserBtn.classList.remove('active');
  postNative({ type: 'browser_close' });
  if (!state.currentMedia && !state.isSharingScreen && !state.viewingRemoteScreen) {
    els.npTitle.textContent = 'ManiFlix';
    els.npMeta.textContent = '';
    setStageEmpty(true);
  }
}

function getNormalizedVideoCoords(ev) {
  const v = els.videoEl;
  const rect = v.getBoundingClientRect();
  const vw = v.videoWidth || rect.width;
  const vh = v.videoHeight || rect.height;
  if (!vw || !vh || !rect.width || !rect.height) return null;
  const videoAspect = vw / vh;
  const elemAspect = rect.width / rect.height;
  let drawW = rect.width, drawH = rect.height, offX = 0, offY = 0;
  if (elemAspect > videoAspect) {
    drawW = rect.height * videoAspect;
    offX = (rect.width - drawW) / 2;
  } else {
    drawH = rect.width / videoAspect;
    offY = (rect.height - drawH) / 2;
  }
  const x = ev.clientX - rect.left - offX;
  const y = ev.clientY - rect.top - offY;
  if (x < 0 || y < 0 || x > drawW || y > drawH) return null;
  return { nx: x / drawW, ny: y / drawH };
}

function updateRemoteBrowserBarUI() {
  const show = state.viewingLiveBrowser;
  els.remoteBrowserBar.classList.toggle('hidden', !show);
  els.playerShell.classList.toggle('live-browser-viewer', show);
  if (!show) return;
  const canControl = sync.hasRemote();
  els.rbControlBadge.textContent = canControl ? 'Kontrol sende' : 'İzliyorsun';
  els.rbUrlInput.disabled = !canControl;
}

function setupNativeBrowserBridge() {
  if (!hasNativeBrowser()) return;
  window.chrome.webview.addEventListener('message', (event) => {
    let msg = event.data;
    if (typeof msg === 'string') {
      try { msg = JSON.parse(msg); } catch { return; }
    }
    if (!msg || typeof msg !== 'object') return;

    if (msg.type === 'browser_stage_ready') {
      // Once ManiFlixStage window is up, automatically start live 1080p P2P WebRTC stream!
      setTimeout(() => startLiveBrowserMirrorStream(), 350);
    } else if (msg.type === 'browser_navigated' && msg.url) {
      state.browserUrl = msg.url;
      els.rbUrlInput.value = msg.url;
      if (state.browserStreamActive) {
        sync._broadcast?.({ type: 'screen_share_state', active: true, sharerId: sync.selfId, sharerName: sync.nickname, isBrowserMirror: true, url: msg.url });
      }
    } else if (msg.type === 'browser_open_requested' && msg.url) {
      openBuiltInBrowser(msg.url, true);
    } else if (msg.type === 'browser_resync_bounds') {
      setTimeout(sendBrowserBounds, 60);
    } else if (msg.type === 'browser_closed') {
      closeBuiltInBrowser(true);
    }
  });

  if (typeof ResizeObserver !== 'undefined') {
    const ro = new ResizeObserver(() => sendBrowserBounds());
    ro.observe(els.playerShell);
  }
  window.addEventListener('resize', () => sendBrowserBounds());
  document.addEventListener('fullscreenchange', () => setTimeout(sendBrowserBounds, 60));
}

// ---- SCREEN / TAB SHARE (Google / any website at 1080p 60fps P2P) ----
async function toggleScreenShare() {
  if (state.browserOpen) closeBuiltInBrowser(false);
  if (state.isSharingScreen) {
    sync.stopScreenShare(false);
    state.isSharingScreen = false;
    els.shareScreenBtn.classList.remove('active');
    if (els.sharePillLabel) els.sharePillLabel.textContent = 'Ekran';
    els.videoEl.srcObject = null;
    els.videoEl.muted = false;
    els.npTitle.textContent = 'ManiFlix';
    els.npMeta.textContent = '';
    setStageEmpty(true);
    toast('Ekran paylaşımı durduruldu.');
    return;
  }
  if (!state.isSharingScreen && !sync.hasRemote()) {
    const ok = await sync.ensureRemoteAsync();
    if (!ok) return;
  }
  try {
    const stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 1920 }, height: { ideal: 1080 }, frameRate: { ideal: 60 } },
      audio: true,
    });
    stopStatsPolling();
    state.isSharingScreen = true;
    state.currentMedia = null;
    state.currentLoadId = null;
    els.syncDriftPill.classList.add('hidden');
    player.destroyHls();
    player.destroyYouTube();
    setStageEmpty(false);
    els.videoEl.classList.remove('hidden');
    els.videoEl.srcObject = stream;
    els.videoEl.muted = true; // avoid self echo
    els.videoEl.play().catch(() => {});
    els.npTitle.textContent = 'Canlı Ekran Paylaşımı';
    els.npMeta.textContent = `${sync.nickname} paylaşıyor`;
    els.shareScreenBtn.classList.add('active');
    if (els.sharePillLabel) els.sharePillLabel.textContent = 'Durdur';
    sync.startScreenShare(stream);

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      if (state.isSharingScreen) toggleScreenShare();
    });
  } catch {
    // user cancelled picker
  }
}

// ---- PLAYER & PRANK AD ----
const player = new CinemaPlayer(els.videoEl, els.ytPlayerContainer, els.subtitleOverlay, {
  onTimeUpdate: (cur, dur) => {
    els.currentTimeLabel.textContent = formatTime(cur);
    els.durationLabel.textContent = formatTime(dur);
    if (!state.isSeekingSlider && dur > 0) {
      els.seekSlider.max = dur;
      els.seekSlider.value = cur;
      const pct = Math.max(0, Math.min(100, (cur / dur) * 100));
      els.seekSlider.style.setProperty('--seek-pct', `${pct.toFixed(2)}%`);
    }
    if (player.activeEngine === 'video' && els.videoEl.buffered.length > 0 && dur > 0) {
      const end = els.videoEl.buffered.end(els.videoEl.buffered.length - 1);
      els.seekBuffer.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }
  },
  onPlayStateChange: (isPlaying) => {
    els.playIcon.classList.toggle('hidden', isPlaying);
    els.pauseIcon.classList.toggle('hidden', !isPlaying);
  },
  onUserAction: (action, pState) => {
    if (state.isSharingScreen || state.viewingRemoteScreen) return;
    if (!sync.canControlPlayback()) {
      const holder = sync.getControllerMember();
      toast(holder ? `Kumanda ${holder.name} kullanıcısında.` : 'Kumanda sende değil.', 'err');
      sync.requestFullSync();
      return;
    }
    sync.broadcastPlaybackState({ ...pState, action });
  },
  onSyncDrift: (driftMs) => updateDriftPill(driftMs),
  onMediaEnded: () => {
    if (sync.hasRemote() && sync.queue.length > 0) {
      const nextMedia = sync.shiftQueueNext();
      if (nextMedia) {
        toast(`Sıradaki açılıyor: ${nextMedia.title}`, 'ok');
        loadMediaLocally(nextMedia, true);
      }
    }
  },
  onBufferingChange: (isBuff, label) => {
    setBanner(isBuff, label || 'Yükleniyor...');
    sync.sendBuffering(isBuff);
  },
  onAudioTracks: (tracks) => {
    if (tracks.length > 1) {
      els.audioTrackSelect.classList.remove('hidden');
      els.audioTrackSelect.innerHTML = tracks
        .map((t) => `<option value="${t.index}" ${t.active ? 'selected' : ''}>Ses: ${escapeText(t.label)}</option>`)
        .join('');
    } else {
      els.audioTrackSelect.classList.add('hidden');
    }
  },
  onAutoplayBlocked: () => setBanner(true, 'Oynatmak için oynat tuşuna bas'),
  onError: (msg) => { setBanner(false); toast(msg, 'err'); },
});

const prankAds = new PrankAdPlayer(els.prankAdOverlay, {
  onHostCancelAd: () => sync.cancelPrankAd(),
  onAdFinished: () => {
    syncNativeBrowserOverlayVisibility();
    if (state.wasPlayingBeforeAd && state.currentMedia) {
      state.wasPlayingBeforeAd = false;
      player.playLocally();
      if (sync.hasRemote()) {
        sync.broadcastPlaybackState({ ...player.getState(), isPlaying: true, action: 'play' });
      }
    }
  },
});

function startPrankAdLocally({ adId, durationSec }) {
  state.wasPlayingBeforeAd = !!state.currentMedia && !player.isPaused();
  if (!player.isPaused()) player.pauseLocally();
  prankAds.play({ adId, durationSec: durationSec || 15, isHost: sync.isOwner });
  syncNativeBrowserOverlayVisibility();
}

// ---- ROOM SYNC ----
const sync = new RoomSync({
  onRoomJoined: async ({ role }) => {
    els.hostControlsCard.classList.toggle('hidden', role !== 'host');
    els.remoteLockToggle.checked = sync.remoteLocked;
    els.autoPauseBufferToggle.checked = sync.autoPauseBuffer;
    await reloadRoomChatHistory();
    updateEngineBadge();
    updateRemoteUI();
    updatePresenceUI();
  },
  onRoomLeft: async () => {
    els.hostControlsCard.classList.add('hidden');
    renderMembers([]);
    updateEngineBadge();
    updateRemoteUI();
    updatePresenceUI();
  },
  onMembersChange: (members) => {
    renderMembers(members);
    updateRemoteUI();
    updatePresenceUI();
    updateDiagModal();
  },
  onQueueChange: (queue) => renderQueueList(queue),
  onTelemetryUpdate: () => updateDiagModal(),
  onConnectionState: () => updateDiagModal(),
  onRemoteChange: ({ remoteLocked, autoPauseBuffer }) => {
    els.remoteLockToggle.checked = !!remoteLocked;
    els.autoPauseBufferToggle.checked = !!autoPauseBuffer;
    renderMembers(sync.getMembersArray());
    updateRemoteUI();
    updateRemoteBrowserBarUI();
  },
  onRemoteDenied: (reason) => toast(reason, 'err'),
  onHostFetchStreams: (mediaType, videoId) => fetchStreamsForVideo(mediaType, videoId),
  onTunnelUpdate: () => updateEngineBadge(),
  onSystemMessage: () => {},
  onChatMessage: (msg) => handleChatMessage(msg, true),
  onReaction: (msg) => spawnReaction(msg.emoji, msg.senderId),
  onTungRain: (msg) => spawnTungRain(msg),
  onPrankAd: (msg) => startPrankAdLocally(msg),
  onPrankAdStop: () => { prankAds.stop(false); syncNativeBrowserOverlayVisibility(); },
  onRemoteBrowserUrl: (url, forceSync = false) => {
    if (!url) return;
    if (hasNativeBrowser()) {
      openBuiltInBrowser(url, false, forceSync);
    } else {
      toast(`Odada açıldı: ${url}`);
    }
  },
  onRemoteBrowserIframe: (src) => {
    if (!src || !state.browserOpen || !hasNativeBrowser()) return;
    state.browserIframe = src;
    postNative({ type: 'browser_iframe_sync', src });
  },
  onRemoteBrowserClose: () => {
    closeBuiltInBrowser(false);
  },
  onRemoteBrowserVideo: (msg) => {
    if (!state.browserOpen || !hasNativeBrowser()) return;
    postNative({ type: 'browser_video_sync', action: msg.action || '', time: Number(msg.time) || 0, playing: !!msg.playing });
  },
  onLocalBrowserRemoteInput: (msg) => {
    if (!state.browserOpen || !hasNativeBrowser()) return;
    postNative({ type: 'browser_remote_input', ...msg });
  },
  onLocalBrowserRemoteNav: (msg) => {
    if (!state.browserOpen || !hasNativeBrowser()) return;
    postNative({ type: 'browser_remote_nav', ...msg });
  },
  onRemoteScreenMeta: (msg) => {
    if (msg.active && msg.isBrowserMirror && msg.url && state.viewingLiveBrowser) {
      els.rbUrlInput.value = msg.url;
      els.npMeta.textContent = msg.url.replace(/^https?:\/\//i, '').slice(0, 64);
    }
  },
  onRemoteScreenStream: (remoteStream, _peerId, meta = {}) => {
    if (state.browserOpen) closeBuiltInBrowser(false);
    state.viewingRemoteScreen = true;
    state.viewingLiveBrowser = !!meta.isBrowserMirror;
    state.currentMedia = null;
    player.destroyHls();
    player.destroyYouTube();
    setStageEmpty(false);
    els.videoEl.classList.remove('hidden');
    els.videoEl.srcObject = remoteStream;
    els.videoEl.muted = false;
    els.videoEl.play().catch(() => setBanner(true, 'Canlı yayını başlatmak için ekrana tıkla'));
    els.npTitle.textContent = meta.isBrowserMirror ? 'FilmMakinesi (Canlı)' : 'Canlı Ekran Paylaşımı';
    els.npMeta.textContent = meta.url ? meta.url.replace(/^https?:\/\//i, '').slice(0, 64) : 'P2P 1080p Canlı Akış';
    if (meta.url) els.rbUrlInput.value = meta.url;
    updateRemoteBrowserBarUI();
  },
  onRemoteScreenEnded: () => {
    if (!state.viewingRemoteScreen) return;
    state.viewingRemoteScreen = false;
    state.viewingLiveBrowser = false;
    updateRemoteBrowserBarUI();
    els.videoEl.srcObject = null;
    els.npTitle.textContent = 'ManiFlix';
    els.npMeta.textContent = '';
    setStageEmpty(true);
  },
  getHostSnapshot: () => ({
    hasMedia: !!state.currentMedia,
    media: state.currentMedia,
    subtitle: state.currentSubtitle,
    browserUrl: state.browserOpen ? state.browserUrl : '',
    browserIframe: state.browserOpen ? state.browserIframe : '',
    ...player.getState(),
  }),
  onRemoteLoadMedia: async (media, _tunnel, snapshot) => {
    if (!media) return;
    if (media.loadId && media.loadId === state.currentLoadId) return;
    await loadMediaLocally(media, false, snapshot || null);
  },
  onRemotePlaybackState: (msg, oneWayMs, clockOffsetMs = 0) => {
    if (state.isSharingScreen || state.viewingRemoteScreen) return;
    player.applyRemoteState(msg, oneWayMs, clockOffsetMs, msg.action === 'seek');
  },
  onRemoteSubtitle: async (sub) => applySubtitleLocally(sub, false),
  onGuestBuffering: (members) => {
    if (sync.role !== 'host' || !sync.autoPauseBuffer || !state.currentMedia) return;
    const bufferingList = (members || []).filter((m) => m.id !== sync.selfId && m.buffering);
    if (bufferingList.length > 0 && !player.isPaused()) {
      state.pausedForGuestBuffer = true;
      player.pauseLocally();
      setBanner(true, `${bufferingList[0].name} yükleniyor...`);
      if (sync.hasRemote()) sync.broadcastPlaybackState({ ...player.getState(), isPlaying: false, action: 'pause' });
    } else if (bufferingList.length === 0 && state.pausedForGuestBuffer) {
      state.pausedForGuestBuffer = false;
      setBanner(false);
      player.playLocally();
      if (sync.hasRemote()) sync.broadcastPlaybackState({ ...player.getState(), isPlaying: true, action: 'play' });
    }
  },
});

function renderMembers(members) {
  const list = members.length
    ? members
    : [{
        id: 'solo',
        name: state.activeProfile?.name || sync.nickname || 'Misafir',
        bio: state.activeProfile?.bio || '',
        color: state.activeProfile?.color || sync.avatarColor,
        avatarDataUrl: state.activeProfile?.avatarDataUrl || '',
        avatarUrl: state.activeProfile?.avatarUrl || '',
        role: 'solo',
        buffering: false,
      }];

  els.memberCount.textContent = String(list.length);
  els.memberList.innerHTML = '';
  els.dockAvatars.innerHTML = '';

  list.forEach((m) => {
    const isController = sync.role === 'solo' || sync.controllerId === m.id;
    const isSelf = m.id === 'solo' || m.id === sync.selfId;

    const item = document.createElement('div');
    item.className = 'member-item';
    const left = document.createElement('div');
    left.className = 'member-left';
    const av = document.createElement('div');
    av.className = 'avatar sm';
    renderAvatarInto(av, m);

    const subParts = [isController ? 'Kumanda' : '', m.bio || ''].filter(Boolean);
    const info = document.createElement('div');
    info.innerHTML = `<div class="member-name">${escapeText(m.name)}</div><div class="member-sub">${escapeText(subParts.join(' · '))}</div>`;
    left.appendChild(av);
    left.appendChild(info);

    const rightBox = document.createElement('div');
    rightBox.className = 'inline-actions';
    if (sync.role === 'host' && !isController) {
      const passBtn = document.createElement('button');
      passBtn.className = 'btn-inline';
      passBtn.textContent = 'Kumanda ver';
      passBtn.addEventListener('click', () => sync.giveRemoteTo(m.id));
      rightBox.appendChild(passBtn);
    } else {
      const badge = document.createElement('span');
      badge.className = `member-state${m.buffering ? ' buffering' : ''}`;
      badge.textContent = m.buffering ? 'Yükleniyor' : isController ? 'Kumanda' : 'Hazır';
      rightBox.appendChild(badge);
    }
    item.appendChild(left);
    item.appendChild(rightBox);
    els.memberList.appendChild(item);

    // Bottom-center Hyperbeam avatar seat
    const seat = document.createElement('button');
    seat.type = 'button';
    seat.className = `seat-tile${isController ? ' has-remote' : ''}${m.buffering ? ' buffering' : ''}`;
    seat.dataset.memberId = m.id;
    seat.title = isSelf ? `${m.name} (Profil)` : sync.role === 'host' ? `${m.name} (Kumandayı ver)` : m.name;

    const ring = document.createElement('div');
    ring.className = 'seat-ring';
    const seatAv = document.createElement('div');
    seatAv.className = 'avatar';
    renderAvatarInto(seatAv, m);
    ring.appendChild(seatAv);
    if (isController) {
      const pip = document.createElement('span');
      pip.className = 'seat-remote-pip';
      pip.textContent = '▶';
      ring.appendChild(pip);
    }
    const nameEl = document.createElement('span');
    nameEl.className = 'seat-name';
    nameEl.textContent = m.name;
    seat.appendChild(ring);
    seat.appendChild(nameEl);
    seat.addEventListener('click', () => {
      if (isSelf) {
        fillProfileEditor(state.activeProfile);
        renderSavedProfilesList();
        openModal('profileModal');
      } else if (sync.role === 'host') {
        sync.giveRemoteTo(m.id);
      }
    });
    els.dockAvatars.appendChild(seat);
  });
}

// ---- MEDIA LOADING (YOUTUBE + STREMIO + DIRECT) ----
async function loadMediaLocally(media, broadcastToRoom = true, startState = null) {
  const seq = ++state.loadSeq;
  if (state.browserOpen) closeBuiltInBrowser(false);
  if (state.isSharingScreen) toggleScreenShare();
  stopStatsPolling();
  state.viewingRemoteScreen = false;
  state.pausedForGuestBuffer = false;
  state.currentSubtitle = null;
  els.seekBuffer.style.width = '0%';
  els.videoEl.srcObject = null;
  els.videoEl.muted = false;

  const isYT = !!media.youtubeId;
  const engineBase = getEffectiveEngineBase();
  const needsEngine = !isYT && (!!media.infoHash || (media.url && els.modeSelect.value === 'hls' && !/\.m3u8(\?|$)/i.test(media.url)));

  if (needsEngine && !state.localEngineOnline && !(sync.role === 'guest' && sync.hostTunnelUrl)) {
    toast('Yerel Stremio motoru çalışmıyor. YouTube, Google veya Ekran paylaşımını kullanabilirsin.', 'err');
    return;
  }

  const withId = media.loadId ? media : { ...media, loadId: `ld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}` };
  setStageEmpty(false);
  els.npTitle.textContent = withId.title || 'Yayın';
  els.npMeta.textContent = isYT ? 'YouTube' : (withId.subtitle || '');
  if (withId.poster) {
    els.npPoster.src = withId.poster;
    els.npPoster.classList.remove('hidden');
  } else {
    els.npPoster.classList.add('hidden');
  }

  if (broadcastToRoom) sync.broadcastMedia(withId);

  setBanner(true, isYT ? 'YouTube açılıyor...' : 'Yayın hazırlanıyor...');
  try {
    const playback = await prepareMediaPlayback(withId, els.modeSelect.value, engineBase);
    if (seq !== state.loadSeq) return; // Stale async load cancelled!
    state.currentMedia = withId;
    state.currentLoadId = withId.loadId;
    state.currentPlayback = playback;
    if (playback.resolvedFileIdx !== undefined) withId.fileIdx = playback.resolvedFileIdx;

    await player.loadPlayback(playback, withId, startState);
    if (seq !== state.loadSeq) return;
    startStatsPolling(playback.statsUrl);

    if (withId.imdbType && withId.videoId) {
      loadOpenSubtitlesFor(withId.imdbType, withId.videoId, broadcastToRoom);
    }
  } catch (err) {
    if (seq !== state.loadSeq) return;
    setBanner(false);
    toast(err?.message || 'Yayın başlatılamadı.', 'err');
  }
}

function startStatsPolling(statsUrl) {
  if (state.statsTimer) clearInterval(state.statsTimer);
  if (!statsUrl) { els.streamStats.classList.add('hidden'); return; }
  els.streamStats.classList.remove('hidden');
  const poll = async () => {
    const st = await fetchStreamStats(statsUrl);
    if (!st) return;
    const mbps = ((st.downloadSpeed || 0) / 1048576).toFixed(1);
    const peers = st.peers ?? st.unchoked ?? 0;
    els.statSpeed.textContent = `${mbps} MB/s`;
    els.statPeers.textContent = `${peers}`;
  };
  poll();
  state.statsTimer = setInterval(poll, 2500);
}

// ---- SUBTITLES ----
async function loadOpenSubtitlesFor(type, videoId, autoSelectTurkish = false) {
  els.subtitleList.innerHTML = '<div class="muted-note">Altyazılar aranıyor...</div>';
  const subs = await fetchSubtitles(type, videoId);
  state.availableSubtitles = subs;
  renderSubtitleList();

  if (autoSelectTurkish && subs.length > 0 && !state.currentSubtitle) {
    const trSub = subs.find((s) => ['tur', 'tr'].includes((s.lang || '').toLowerCase()));
    if (trSub) {
      await applySubtitleLocally({ kind: 'url', url: trSub.url, lang: trSub.lang, label: 'Türkçe' }, true);
      toast('Türkçe altyazı yüklendi.', 'ok');
    }
  }
}

function renderSubtitleList() {
  if (!state.availableSubtitles.length) {
    els.subtitleList.innerHTML = '<div class="muted-note">Altyazı bulunamadı.</div>';
    return;
  }
  els.subtitleList.innerHTML = state.availableSubtitles
    .map((s, idx) => {
      const lang = (s.lang || '??').toUpperCase();
      const label = lang === 'TUR' || lang === 'TR' ? 'Türkçe' : lang;
      const active = state.currentSubtitle?.url === s.url ? ' active' : '';
      return `<div class="sub-item${active}" data-sub-idx="${idx}"><span>${label} altyazı #${idx + 1}</span><span class="stream-addon-tag">${lang}</span></div>`;
    })
    .join('');

  els.subtitleList.querySelectorAll('.sub-item').forEach((el) => {
    el.addEventListener('click', async () => {
      const s = state.availableSubtitles[Number(el.dataset.subIdx)];
      if (!s) return;
      await applySubtitleLocally({ kind: 'url', url: s.url, lang: s.lang, label: `${s.lang}` }, true);
      renderSubtitleList();
      closeModal('subtitleModal');
    });
  });
}

async function applySubtitleLocally(sub, broadcast = true) {
  state.currentSubtitle = sub;
  if (!sub) {
    player.clearSubtitles();
    if (broadcast) sync.broadcastSubtitle(null);
    return;
  }
  try {
    if (sub.kind === 'text' && sub.text) player.loadSubtitleText(sub.text, sub);
    else if (sub.kind === 'url' && sub.url) {
      const vttUrl = buildVttSubtitleUrl(sub.url, 0, getEffectiveEngineBase());
      await player.loadSubtitleFromVttUrl(vttUrl, sub);
    }
    if (broadcast) sync.broadcastSubtitle(sub);
  } catch (err) {
    toast(`Altyazı yüklenemedi: ${err.message}`, 'err');
  }
}

// ---- CATALOG ----
async function loadCatalogGrid(type = 'movie', query = '') {
  els.catalogDetailView.classList.add('hidden');
  els.catalogGridView.classList.remove('hidden');
  els.catalogSectionLabel.textContent = query ? `"${query}"` : type === 'movie' ? 'Popüler filmler' : 'Popüler diziler';
  els.posterGrid.innerHTML = '<div class="muted-note">Yükleniyor...</div>';
  try {
    const metas = query ? await searchCatalog(type, query) : await fetchPopularCatalog(type);
    if (!metas.length) { els.posterGrid.innerHTML = '<div class="muted-note">Sonuç yok.</div>'; return; }
    els.posterGrid.innerHTML = metas
      .map((m) => `
        <div class="poster-card" data-id="${escapeText(m.id)}" data-type="${escapeText(m.type || type)}">
          <img src="${escapeText(m.poster || '')}" alt="${escapeText(m.name)}" loading="lazy" />
          <div class="poster-card-title">${escapeText(m.name)}</div>
          <div class="poster-card-year">${escapeText(m.releaseInfo || m.year || '')}</div>
        </div>
      `)
      .join('');
    els.posterGrid.querySelectorAll('.poster-card').forEach((card) => {
      card.addEventListener('click', () => openTitleDetail(card.dataset.type, card.dataset.id));
    });
  } catch (err) {
    els.posterGrid.innerHTML = `<div class="muted-note">${escapeText(err.message)}</div>`;
  }
}

async function openTitleDetail(type, id) {
  els.catalogGridView.classList.add('hidden');
  els.catalogDetailView.classList.remove('hidden');
  els.detailHeader.innerHTML = '<div class="muted-note">Yükleniyor...</div>';
  els.episodePickerWrap.classList.add('hidden');
  els.streamList.innerHTML = '';
  try {
    const meta = await fetchMeta(type, id);
    state.detailMeta = meta;
    const subParts = [meta.releaseInfo, meta.imdbRating ? `IMDb ${meta.imdbRating}` : '', (meta.genres || []).slice(0, 3).join(', ')].filter(Boolean);
    els.detailHeader.innerHTML = `
      <img class="detail-poster" src="${escapeText(meta.poster || '')}" alt="" />
      <div class="detail-info">
        <h2>${escapeText(meta.name)}</h2>
        <div class="detail-sub">${escapeText(subParts.join(' — '))}</div>
        <div class="detail-desc">${escapeText(meta.description || '')}</div>
      </div>
    `;
    if (type === 'series' && Array.isArray(meta.videos) && meta.videos.length) {
      els.episodePickerWrap.classList.remove('hidden');
      const seasons = [...new Set(meta.videos.map((v) => v.season).filter((s) => s > 0))].sort((a, b) => a - b);
      state.selectedSeason = seasons[0] || 1;
      renderSeasonsAndEpisodes(meta, seasons);
    } else {
      state.selectedVideoId = meta.id;
      loadStreamsUI(type, meta.id, meta.name);
    }
  } catch (err) {
    els.detailHeader.innerHTML = `<div class="muted-note">${escapeText(err.message)}</div>`;
  }
}

function renderSeasonsAndEpisodes(meta, seasons) {
  els.seasonTabs.innerHTML = seasons
    .map((s) => `<button class="season-btn${s === state.selectedSeason ? ' active' : ''}" data-season="${s}">Sezon ${s}</button>`)
    .join('');
  els.seasonTabs.querySelectorAll('.season-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      state.selectedSeason = Number(btn.dataset.season);
      renderSeasonsAndEpisodes(meta, seasons);
    });
  });

  const eps = (meta.videos || []).filter((v) => v.season === state.selectedSeason).sort((a, b) => (a.episode || 0) - (b.episode || 0));
  if (eps.length && (!state.selectedVideoId || !eps.some((e) => e.id === state.selectedVideoId))) state.selectedVideoId = eps[0].id;

  els.episodeList.innerHTML = eps
    .map((ep) => `
      <button class="ep-chip${ep.id === state.selectedVideoId ? ' active' : ''}" data-vid="${escapeText(ep.id)}" data-ep-title="${escapeText(`S${ep.season}E${ep.episode}`)}">
        <div class="ep-num">S${ep.season} B${ep.episode}</div>
        <div class="ep-name">${escapeText(ep.title || ep.name || `Bölüm ${ep.episode}`)}</div>
      </button>
    `)
    .join('');

  els.episodeList.querySelectorAll('.ep-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      state.selectedVideoId = chip.dataset.vid;
      els.episodeList.querySelectorAll('.ep-chip').forEach((c) => c.classList.toggle('active', c === chip));
      loadStreamsUI('series', chip.dataset.vid, `${meta.name} (${chip.dataset.epTitle})`);
    });
  });

  const activeEp = eps.find((e) => e.id === state.selectedVideoId) || eps[0];
  if (activeEp) loadStreamsUI('series', activeEp.id, `${meta.name} (S${activeEp.season}E${activeEp.episode})`);
}

async function loadStreamsUI(type, videoId, displayTitle) {
  els.streamList.innerHTML = '<div class="muted-note">Kaynaklar aranıyor...</div>';
  let result;
  if (sync.role === 'guest' && getConfiguredAddons().length === 0) {
    try { result = await sync.requestStreamsFromHost(type, videoId); }
    catch (err) { els.streamList.innerHTML = `<div class="muted-note">${escapeText(err.message)}</div>`; return; }
  } else {
    result = await fetchStreamsForVideo(type, videoId);
  }
  const { streams } = result || { streams: [] };
  if (!streams.length) { els.streamList.innerHTML = '<div class="muted-note">Kaynak bulunamadı.</div>'; return; }

  els.streamList.innerHTML = streams
    .slice(0, 40)
    .map((s, idx) => {
      const rawName = String(s.name || s.addonName || '').replace(/\s+/g, ' ').trim();
      const rawTitle = String(s.title || s.description || '').trim();
      const lines = rawTitle.split('\n').map((l) => l.trim()).filter(Boolean);
      const qMatch = (rawName + ' ' + rawTitle).match(/\b(4K|2160p|1080p|720p|480p)\b/i);
      const qLabel = qMatch ? qMatch[1].toUpperCase() : 'HD';
      const qClass = /4K|2160P/i.test(qLabel) ? 'uhd' : /1080P/i.test(qLabel) ? 'fhd' : '';
      return `
        <div class="stream-item" data-sidx="${idx}">
          <div class="stream-left">
            <span class="stream-q ${qClass}">${escapeText(qLabel)}</span>
            <div class="stream-info">
              <div class="stream-name">${escapeText(lines[0] || rawName || 'Kaynak')}</div>
              <div class="stream-desc">${escapeText(lines.slice(1).join(' · ') || rawName)}</div>
            </div>
          </div>
          <div class="inline-actions">
            <button type="button" class="btn-inline stream-queue-btn" data-qidx="${idx}" title="Sıraya ekle">+ Sıra</button>
            <span class="stream-addon-tag">${escapeText(s.addonName || '')}</span>
          </div>
        </div>
      `;
    })
    .join('');

  els.streamList.querySelectorAll('.stream-queue-btn').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      const s = streams[Number(btn.dataset.qidx)];
      if (!s) return;
      sync.addToQueue({
        title: displayTitle,
        subtitle: (s.name || s.addonName || '').replace(/\n/g, ' '),
        poster: state.detailMeta?.poster || '',
        imdbType: type,
        videoId,
        infoHash: s.infoHash || null,
        fileIdx: s.fileIdx !== undefined ? s.fileIdx : null,
        sources: s.sources || [],
        url: s.url || null,
      });
      toast(`Sıraya eklendi: ${displayTitle}`, 'ok');
    });
  });

  els.streamList.querySelectorAll('.stream-item').forEach((item) => {
    item.addEventListener('click', async () => {
      const ok = await sync.ensureRemoteAsync();
      if (!ok) return;
      const s = streams[Number(item.dataset.sidx)];
      if (!s) return;
      const media = {
        title: displayTitle,
        subtitle: (s.name || s.addonName || '').replace(/\n/g, ' '),
        poster: state.detailMeta?.poster || '',
        imdbType: type,
        videoId,
        infoHash: s.infoHash || null,
        fileIdx: s.fileIdx !== undefined ? s.fileIdx : null,
        sources: s.sources || [],
        url: s.url || null,
      };
      closeModal('catalogModal');
      loadMediaLocally(media, true);
    });
  });
}

// ---- SETTINGS ----
function renderConfiguredAddons() {
  const addons = getConfiguredAddons();
  if (!addons.length) { els.configuredAddonsList.innerHTML = '<div class="muted-note">Kayıtlı eklenti yok.</div>'; return; }
  els.configuredAddonsList.innerHTML = addons
    .map((a) => `<span class="addon-chip"><span>${escapeText(a.name)}</span><button data-remove-url="${escapeText(a.transportUrl)}">&times;</button></span>`)
    .join('');
  els.configuredAddonsList.querySelectorAll('button[data-remove-url]').forEach((btn) => {
    btn.addEventListener('click', () => { removeConfiguredAddon(btn.dataset.removeUrl); renderConfiguredAddons(); });
  });
}

async function refreshEngineHealth() {
  const res = await checkLocalEngine();
  state.localEngineOnline = res.online;
  state.localEngineVersion = res.version || '';
  sync.setLocalEngineStatus(res.online);
  updateEngineBadge();
  return res;
}

function switchCatalogTab(name) {
  document.querySelectorAll('.ctab').forEach((b) => b.classList.toggle('active', b.dataset.ctab === name));
  els.catalogDiscoverPane.classList.toggle('hidden', name !== 'discover');
  els.catalogDirectPane.classList.toggle('hidden', name !== 'direct');
}

// ---- EVENTS ----
function bindEvents() {
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg && bg.id !== 'firstNameModal') {
        bg.classList.add('hidden');
        syncNativeBrowserOverlayVisibility();
      }
    });
  });

  els.chatLockBtn?.addEventListener('click', () => setChatLockState(!state.chatLocked));
  els.sidebarLockBtn?.addEventListener('click', () => setChatLockState(!state.chatLocked));
  els.chatHoverEdge?.addEventListener('mouseenter', openChatPeek);
  els.chatHoverEdge?.addEventListener('click', openChatPeek);
  els.sidebar.addEventListener('mouseenter', () => { if (state.chatLocked) openChatPeek(); });
  els.sidebar.addEventListener('mouseleave', scheduleChatPeekClose);
  els.chatInput.addEventListener('blur', () => {
    if (state.chatLocked && !els.sidebar.matches(':hover')) scheduleChatPeekClose();
  });

  els.diagResyncBtn.addEventListener('click', () => {
    sync.requestFullSync();
    toast('Eşitleme istendi.');
  });
  els.diagReconnectBtn.addEventListener('click', () => {
    sync.joinOrHostMainRoom(sync.targetRoomCode);
    closeModal('diagModal');
    toast('Yeniden bağlanıyor...');
  });

  // Drag-and-drop local video (.mp4/.mkv/.webm) or subtitle (.srt/.vtt) directly onto player stage!
  els.playerShell.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.dropStageHint.classList.remove('hidden');
  });
  els.playerShell.addEventListener('dragleave', (e) => {
    if (!els.playerShell.contains(e.relatedTarget)) els.dropStageHint.classList.add('hidden');
  });
  els.playerShell.addEventListener('drop', async (e) => {
    e.preventDefault();
    els.dropStageHint.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (!file) return;
    if (/\.(srt|vtt)$/i.test(file.name)) {
      await applySubtitleLocally({ kind: 'text', text: await file.text(), label: file.name }, false);
      toast(`Altyazı yüklendi: ${file.name}`, 'ok');
    } else if (/\.(mp4|mkv|webm|mov|m4v)$/i.test(file.name) || file.type?.startsWith('video/')) {
      openLocalVideoFile(file);
    }
  });

  els.openBrowserBtn.addEventListener('click', () => {
    if (state.browserOpen) closeBuiltInBrowser(true);
    else openBuiltInBrowser(DEFAULT_SITE_URL, true);
  });
  els.emptyBrowserBtn.addEventListener('click', () => openBuiltInBrowser(DEFAULT_SITE_URL, true));
  els.shareScreenBtn.addEventListener('click', toggleScreenShare);
  els.emptyShareBtn.addEventListener('click', toggleScreenShare);
  els.openCatalogBtn.addEventListener('click', () => {
    openModal('catalogModal');
    switchCatalogTab('discover');
    if (!els.posterGrid.children.length) loadCatalogGrid(els.searchTypeSelect.value);
  });
  els.emptyBrowseBtn.addEventListener('click', () => els.openCatalogBtn.click());
  els.emptyPasteBtn.addEventListener('click', () => { openModal('catalogModal'); switchCatalogTab('direct'); });
  els.openProfileBtn.addEventListener('click', () => { fillProfileEditor(state.activeProfile); renderSavedProfilesList(); openModal('profileModal'); });
  els.openSettingsBtn.addEventListener('click', () => {
    if (!sync.isOwner) return;
    els.serverUrlInput.value = getServerUrl();
    els.hostTunnelInput.value = getHostTunnelUrl();
    renderConfiguredAddons();
    openModal('settingsModal');
  });

  // Profile modal
  els.chooseAvatarBtn.addEventListener('click', () => els.profileAvatarFile.click());
  els.profileAvatarFile.addEventListener('change', async () => {
    const file = els.profileAvatarFile.files?.[0];
    if (!file) return;
    try { state.draftAvatarDataUrl = await compressImageFile(file, 200, 0.85); updateProfilePreview(); }
    catch (err) { toast(err.message, 'err'); }
    els.profileAvatarFile.value = '';
  });
  els.removeAvatarBtn.addEventListener('click', () => { state.draftAvatarDataUrl = ''; updateProfilePreview(); });
  els.profileNameInput.addEventListener('input', updateProfilePreview);
  els.profileColorSwatches.querySelectorAll('.swatch').forEach((sw) => {
    sw.addEventListener('click', () => {
      state.draftColor = sw.dataset.color;
      els.profileColorSwatches.querySelectorAll('.swatch').forEach((x) => x.classList.toggle('active', x === sw));
      updateProfilePreview();
    });
  });
  els.newProfileBtn.addEventListener('click', () => {
    fillProfileEditor({ id: '', name: '', bio: '', color: '#d92027', avatarDataUrl: '' });
    els.profileNameInput.focus();
  });
  els.saveProfileBtn.addEventListener('click', async () => {
    const name = els.profileNameInput.value.trim();
    if (!name) return toast('Lütfen bir ad yaz.', 'err');
    const editingId = els.editingProfileId.value || undefined;
    const isCleared = !state.draftAvatarDataUrl;
    const isNew = !editingId;
    try {
      const res = await saveProfile({
        id: editingId,
        name,
        bio: els.profileBioInput.value.trim(),
        color: state.draftColor,
        clearAvatar: isCleared,
        avatarDataUrl: state.draftAvatarDataUrl.startsWith('data:image/') ? state.draftAvatarDataUrl : '',
        existingAvatarDataUrl: isCleared ? '' : state.draftAvatarDataUrl,
        avatarUrl: (isCleared || isNew) ? '' : (state.activeProfile?.avatarUrl || ''),
      });
      state.profilesStore = res.store;
      applyActiveProfile(res.profile);
      fillProfileEditor(res.profile);
      renderSavedProfilesList();
      toast('Profil kaydedildi.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Sidebar & Queue & Chat
  document.querySelectorAll('.stab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.stab').forEach((t) => t.classList.toggle('active', t === tab));
      els.chatTab.classList.toggle('active', tab.dataset.tab === 'chat');
      els.queueTab.classList.toggle('active', tab.dataset.tab === 'queue');
      $('membersTab').classList.toggle('active', tab.dataset.tab === 'members');
    });
  });
  els.playNextQueueBtn.addEventListener('click', async () => {
    if (!sync.queue.length) return toast('Sırada video yok.');
    const ok = await sync.ensureRemoteAsync();
    if (!ok) return;
    const nextMedia = sync.shiftQueueNext();
    if (nextMedia) loadMediaLocally(nextMedia, true);
  });
  els.queueQuickForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const raw = els.queueQuickInput.value.trim();
    if (!raw) return;
    try {
      const media = parseDirectInput(raw, '', '');
      sync.addToQueue(media);
      els.queueQuickInput.value = '';
      toast(`Sıraya eklendi: ${media.title}`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  els.clearChatBtn.addEventListener('click', async () => {
    await clearChatHistory(getCurrentRoomKey());
    await reloadRoomChatHistory();
  });
  els.attachPhotoBtn.addEventListener('click', () => els.chatPhotoInput.click());
  els.chatPhotoInput.addEventListener('change', () => {
    const file = els.chatPhotoInput.files?.[0];
    if (file) stageChatPhotoFile(file);
  });
  els.removePendingPhotoBtn.addEventListener('click', clearPendingPhoto);
  els.chatInput.addEventListener('paste', (e) => {
    for (const item of e.clipboardData?.items || []) {
      if (item.type?.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) { e.preventDefault(); stageChatPhotoFile(file); break; }
      }
    }
  });
  els.chatTab.addEventListener('dragover', (e) => { e.preventDefault(); els.chatDropHint.classList.remove('hidden'); });
  els.chatTab.addEventListener('dragleave', (e) => { if (!els.chatTab.contains(e.relatedTarget)) els.chatDropHint.classList.add('hidden'); });
  els.chatTab.addEventListener('drop', (e) => {
    e.preventDefault();
    els.chatDropHint.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type?.startsWith('image/')) stageChatPhotoFile(file);
  });
  els.toggleEmojiBtn.addEventListener('click', () => els.emojiPopover.classList.toggle('hidden'));
  els.emojiPopover.querySelectorAll('button[data-ins]').forEach((btn) => {
    btn.addEventListener('click', () => { els.chatInput.value += btn.dataset.ins; els.emojiPopover.classList.add('hidden'); els.chatInput.focus(); });
  });
  els.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.chatInput.value.trim();
    const img = state.pendingPhotoDataUrl;
    if (!text && !img) return;
    if (/^\/tung(\s|$)/i.test(text) && !img) {
      sync.sendTungRain(text.replace(/^\/tung\s*/i, '').trim());
      els.chatInput.value = '';
      els.emojiPopover.classList.add('hidden');
      return;
    }
    sync.sendChat(text, img);
    els.chatInput.value = '';
    clearPendingPhoto();
    els.emojiPopover.classList.add('hidden');
  });

  els.closeLightboxBtn.addEventListener('click', () => { els.photoLightbox.classList.add('hidden'); syncNativeBrowserOverlayVisibility(); });
  els.photoLightbox.addEventListener('click', (e) => { if (e.target === els.photoLightbox) { els.photoLightbox.classList.add('hidden'); syncNativeBrowserOverlayVisibility(); } });

  els.remoteLockToggle.addEventListener('change', () => sync.setHostSettings({ remoteLocked: els.remoteLockToggle.checked }));
  els.autoPauseBufferToggle.addEventListener('change', () => sync.setHostSettings({ autoPauseBuffer: els.autoPauseBufferToggle.checked }));
  els.hostPrankAdBtn.addEventListener('click', () => {
    if (!sync.isOwner) return;
    sync.triggerPrankAd(pickRandomAdId(prankAds.lastAdId), 15);
  });
  els.remoteControlBtn.addEventListener('click', () => {
    if (sync.role === 'solo' || sync.hasRemote()) return toast('Kumanda sende.', 'ok');
    sync.takeRemote();
  });

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => sync.sendReaction(btn.dataset.emoji));
  });

  // Player controls (guard against non-controller toggling!)
  const guardedPlayToggle = () => {
    if (state.isSharingScreen || state.viewingRemoteScreen) return;
    if (!sync.canControlPlayback()) {
      const holder = sync.getControllerMember();
      toast(holder ? `Kumanda ${holder.name} kullanıcısında.` : 'Kumanda sende değil.', 'err');
      return;
    }
    player.togglePlay();
  };
  // Viewer Remote Control interactions on Live Browser Mirror (click, scroll, keyboard, URL bar!)
  els.rbBackBtn?.addEventListener('click', () => sync.sendBrowserRemoteNav({ action: 'back' }));
  els.rbFwdBtn?.addEventListener('click', () => sync.sendBrowserRemoteNav({ action: 'forward' }));
  els.rbReloadBtn?.addEventListener('click', () => sync.sendBrowserRemoteNav({ action: 'reload' }));
  els.rbHomeBtn?.addEventListener('click', () => sync.sendBrowserRemoteNav({ action: 'home' }));
  els.rbUrlInput?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const val = els.rbUrlInput.value.trim();
      if (val) sync.sendBrowserRemoteNav({ action: 'goto', url: val });
      els.rbUrlInput.blur();
    }
  });

  let lastRemoteMoveAt = 0;
  els.videoEl.addEventListener('mousemove', (e) => {
    if (!state.viewingLiveBrowser || !sync.hasRemote()) return;
    const now = Date.now();
    if (now - lastRemoteMoveAt < 55) return;
    lastRemoteMoveAt = now;
    const pt = getNormalizedVideoCoords(e);
    if (pt) sync.sendBrowserRemoteInput({ kind: 'move', ...pt });
  });
  els.videoEl.addEventListener('wheel', (e) => {
    if (!state.viewingLiveBrowser || !sync.hasRemote()) return;
    e.preventDefault();
    const pt = getNormalizedVideoCoords(e);
    if (pt) sync.sendBrowserRemoteInput({ kind: 'wheel', ...pt, deltaY: Math.round(e.deltaY) });
  }, { passive: false });
  els.videoEl.addEventListener('dblclick', (e) => {
    if (!state.viewingLiveBrowser || !sync.hasRemote()) return;
    const pt = getNormalizedVideoCoords(e);
    if (pt) sync.sendBrowserRemoteInput({ kind: 'dblclick', ...pt, button: 'left' });
  });

  els.playPauseBtn.addEventListener('click', guardedPlayToggle);
  els.videoEl.addEventListener('click', (e) => {
    if (state.viewingRemoteScreen) {
      els.videoEl.play().catch(() => {});
      setBanner(false);
      if (state.viewingLiveBrowser) {
        if (!sync.hasRemote()) {
          toast('Kontrol etmek için "Kumandayı al" tuşuna bas.');
          return;
        }
        const pt = getNormalizedVideoCoords(e);
        if (pt) sync.sendBrowserRemoteInput({ kind: 'click', ...pt, button: 'left' });
      }
      return;
    }
    guardedPlayToggle();
  });
  els.rewindBtn.addEventListener('click', () => { if (sync.canControlPlayback()) player.seekBy(-10); });
  els.forwardBtn.addEventListener('click', () => { if (sync.canControlPlayback()) player.seekBy(10); });
  els.forceSyncBtn.addEventListener('click', () => { sync.requestFullSync(); toast('Eşitleme istendi.'); });
  els.seekSlider.addEventListener('input', () => {
    state.isSeekingSlider = true;
    const val = Number(els.seekSlider.value);
    const max = Number(els.seekSlider.max) || 100;
    els.seekSlider.style.setProperty('--seek-pct', `${Math.max(0, Math.min(100, (val / max) * 100)).toFixed(2)}%`);
    els.currentTimeLabel.textContent = formatTime(val);
  });
  els.seekSlider.addEventListener('change', () => { state.isSeekingSlider = false; player.seekTo(Number(els.seekSlider.value)); });
  els.volumeSlider.addEventListener('input', () => player.setVolume(els.volumeSlider.value));
  els.muteBtn.addEventListener('click', () => player.toggleMute());
  els.speedSelect.addEventListener('change', () => player.setRate(els.speedSelect.value));
  els.audioTrackSelect.addEventListener('change', () => player.setAudioTrack(els.audioTrackSelect.value));
  els.modeSelect.addEventListener('change', () => {
    if (state.currentMedia && !state.currentMedia.youtubeId) loadMediaLocally(state.currentMedia, false, player.getState());
  });
  els.toggleSidebarBtn.addEventListener('click', () => {
    els.workspace.classList.toggle('sidebar-collapsed');
    setTimeout(sendBrowserBounds, 40);
  });
  els.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) els.workspace.requestFullscreen?.();
    else document.exitFullscreen?.();
  });
  els.playerShell.addEventListener('mousemove', () => {
    els.playerShell.classList.remove('idle-controls');
    clearTimeout(state.idleControlsTimer);
    state.idleControlsTimer = setTimeout(() => { if (!player.isPaused()) els.playerShell.classList.add('idle-controls'); }, 3000);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.photoLightbox.classList.add('hidden');
      document.querySelectorAll('.modal-backdrop').forEach((m) => {
        if (m.id !== 'firstNameModal') m.classList.add('hidden');
      });
      syncNativeBrowserOverlayVisibility();
      return;
    }
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (state.viewingLiveBrowser && sync.hasRemote()) {
      if (e.key.length === 1 && !e.ctrlKey && !e.altKey && !e.metaKey) {
        e.preventDefault();
        sync.sendBrowserRemoteInput({ kind: 'text', text: e.key });
        return;
      }
      if (['Enter', 'Backspace', 'Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'Escape'].includes(e.key)) {
        e.preventDefault();
        sync.sendBrowserRemoteInput({ kind: 'key', key: e.key, keyCode: e.keyCode || 0 });
        return;
      }
    }
    if (e.code === 'Space') { e.preventDefault(); guardedPlayToggle(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); if (sync.canControlPlayback()) player.seekBy(-10); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); if (sync.canControlPlayback()) player.seekBy(10); }
    else if (e.key === 'f' || e.key === 'F') els.fullscreenBtn.click();
    else if (e.key === 'c' || e.key === 'C') els.toggleSidebarBtn.click();
    else if (e.key === 'm' || e.key === 'M') els.muteBtn.click();
  });

  // Catalog
  document.querySelectorAll('.ctab').forEach((btn) => btn.addEventListener('click', () => switchCatalogTab(btn.dataset.ctab)));
  els.catalogSearchBtn.addEventListener('click', () => loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value));
  els.catalogSearchInput.addEventListener('keydown', (e) => { if (e.key === 'Enter') loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value); });
  els.searchTypeSelect.addEventListener('change', () => loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value));
  els.backToGridBtn.addEventListener('click', () => { els.catalogDetailView.classList.add('hidden'); els.catalogGridView.classList.remove('hidden'); });
  els.refreshStreamsBtn.addEventListener('click', () => { if (state.detailMeta && state.selectedVideoId) loadStreamsUI(state.detailMeta.type, state.selectedVideoId, state.detailMeta.name); });
  els.playDirectBtn.addEventListener('click', async () => {
    const ok = await sync.ensureRemoteAsync();
    if (!ok) return;
    try {
      const media = parseDirectInput(els.directUrlInput.value, els.directTitleInput.value, els.directFileIdxInput.value);
      closeModal('catalogModal');
      loadMediaLocally(media, true);
    } catch (err) {
      toast(err.message, 'err');
    }
  });
  els.queueDirectBtn.addEventListener('click', () => {
    try {
      const media = parseDirectInput(els.directUrlInput.value, els.directTitleInput.value, els.directFileIdxInput.value);
      sync.addToQueue(media);
      els.directUrlInput.value = '';
      toast(`Sıraya eklendi: ${media.title}`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Subtitles
  els.subtitleBtn.addEventListener('click', () => openModal('subtitleModal'));
  els.disableSubBtn.addEventListener('click', () => { applySubtitleLocally(null, true); renderSubtitleList(); });
  document.querySelectorAll('[data-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const next = btn.dataset.offset === 'reset' ? 0 : player.subOffsetMs + Number(btn.dataset.offset);
      player.setSubtitleOffset(next);
      els.subOffsetValue.textContent = `${next} ms`;
    });
  });
  els.subSizeSlider.addEventListener('input', () => { player.setSubtitleSize(els.subSizeSlider.value); els.subSizeValue.textContent = `${els.subSizeSlider.value}%`; });
  els.localSubFile.addEventListener('change', async () => {
    const file = els.localSubFile.files?.[0];
    if (!file) return;
    await applySubtitleLocally({ kind: 'text', text: await file.text(), label: file.name }, true);
    toast(`Altyazı yüklendi: ${file.name}`, 'ok');
    closeModal('subtitleModal');
  });

  // Settings (owner only)
  els.testServerBtn.addEventListener('click', async () => {
    setServerUrl(els.serverUrlInput.value);
    const res = await refreshEngineHealth();
    els.serverTestResult.className = res.online ? 'status-note' : 'status-note err';
    els.serverTestResult.textContent = res.online ? `Stremio aktif (v${res.version}, ${res.cacheGB} GB)` : `Bağlanılamadı (${res.error})`;
  });
  els.saveTunnelBtn.addEventListener('click', async () => {
    const clean = setHostTunnelUrl(els.hostTunnelInput.value);
    sync.setHostTunnelUrl(clean);
    if (!clean) { els.serverTestResult.textContent = 'Tünel temizlendi.'; updateEngineBadge(); return; }
    const check = await checkEngineAt(clean, 3000);
    els.serverTestResult.className = check.online ? 'status-note' : 'status-note err';
    els.serverTestResult.textContent = check.online ? `Tünel aktif: ${clean}` : `Yanıt yok (${check.error})`;
    updateEngineBadge();
  });
  els.syncStremioAddonsBtn.addEventListener('click', async () => {
    const email = els.stremioEmailInput.value.trim(), pass = els.stremioPassInput.value;
    if (!email || !pass) return toast('Stremio e-posta ve şifre gir.', 'err');
    els.syncStremioAddonsBtn.disabled = true;
    try {
      const res = await importAddonsFromStremioAccount(email, pass);
      els.stremioPassInput.value = '';
      els.addonSyncStatus.textContent = `${res.imported} eklenti kaydedildi.`;
      renderConfiguredAddons();
    } catch (err) {
      els.addonSyncStatus.className = 'status-note err';
      els.addonSyncStatus.textContent = err.message;
    } finally { els.syncStremioAddonsBtn.disabled = false; }
  });
  els.addCustomAddonBtn.addEventListener('click', async () => {
    const url = els.customAddonInput.value.trim();
    if (!url) return;
    try { const added = await addCustomAddonUrl(url); els.customAddonInput.value = ''; renderConfiguredAddons(); toast(`Eklendi: ${added.name}`, 'ok'); }
    catch (err) { toast(err.message, 'err'); }
  });
}

// ---- FAST NON-BLOCKING BOOTSTRAP (<500ms!) ----
async function init() {
  const t0 = Date.now();
  els.splashBar.style.width = '55%';

  const params = new URLSearchParams(location.search);
  const tunnelParam = params.get('tunnel');
  if (tunnelParam && /^https:\/\/[a-z0-9.-]+/i.test(tunnelParam)) {
    const clean = setHostTunnelUrl(tunnelParam);
    sync.setHostTunnelUrl(clean);
    params.delete('tunnel');
    history.replaceState(null, '', `${location.pathname}${params.toString() ? '?' + params.toString() : ''}${location.hash}`);
  } else {
    sync.setHostTunnelUrl(getHostTunnelUrl());
  }

  bindEvents();
  setupNativeBrowserBridge();
  try {
    if (localStorage.getItem('maniflix_chat_locked') === '1') setChatLockState(true);
  } catch {}

  // Fast 900ms parallel probe
  await Promise.all([probePcStorage(), refreshEngineHealth()]);
  sync.setOwner(isOwnerPc());
  updateStorageStatusUI();
  updateRemoteUI();

  els.splashBar.style.width = '100%';
  const elapsed = Date.now() - t0;
  if (elapsed < 450) await new Promise((r) => setTimeout(r, 450 - elapsed));
  els.splashScreen.classList.add('fade-out');
  setTimeout(() => els.splashScreen.remove(), 350);

  // Sync addons & ensure user has their OWN real name BEFORE joining room!
  syncAddonsFromPcDisk().then(() => renderConfiguredAddons());
  await initProfiles();
  await reloadRoomChatHistory();

  const roomParam = params.get('room');
  const targetRoom = roomParam ? normalizeRoomCode(roomParam) : MAIN_ROOM_CODE;
  sync.joinOrHostMainRoom(targetRoom).catch(() => {});

  setInterval(refreshEngineHealth, 15000);
}

init();
