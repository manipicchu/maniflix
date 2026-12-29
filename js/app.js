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
import { KurtArenaGame } from './arena.js';

const $ = (id) => document.getElementById(id);

const els = {
  splashScreen: $('splashScreen'),
  splashBar: $('splashBar'),
  splashCaption: $('splashCaption'),

  workspace: $('workspace'),
  presenceDot: $('presenceDot'),
  presenceText: $('presenceText'),
  stremioStatusBtn: $('stremioStatusBtn'),
  engineDot: $('engineDot'),
  engineStatusText: $('engineStatusText'),
  toggleArenaBtn: $('toggleArenaBtn'),
  openCatalogBtn: $('openCatalogBtn'),
  openProfileBtn: $('openProfileBtn'),
  topbarAvatar: $('topbarAvatar'),
  topbarProfileName: $('topbarProfileName'),
  openSettingsBtn: $('openSettingsBtn'),

  playerShell: $('playerShell'),
  videoEl: $('videoEl'),
  reactionLayer: $('reactionLayer'),
  subtitleOverlay: $('subtitleOverlay'),
  prankAdOverlay: $('prankAdOverlay'),
  arenaStage: $('arenaStage'),
  arenaCanvas: $('arenaCanvas'),
  arenaCrosshair: $('arenaCrosshair'),
  arenaDmgVignette: $('arenaDmgVignette'),
  arenaKillFeed: $('arenaKillFeed'),
  arenaBanner: $('arenaBanner'),
  arenaExitBtn: $('arenaExitBtn'),
  arenaLockPrompt: $('arenaLockPrompt'),
  arenaHpVal: $('arenaHpVal'),
  arenaModeLabel: $('arenaModeLabel'),
  arenaScoreVal: $('arenaScoreVal'),
  emptyStage: $('emptyStage'),
  emptyArenaBtn: $('emptyArenaBtn'),
  emptyBrowseBtn: $('emptyBrowseBtn'),
  emptyPasteBtn: $('emptyPasteBtn'),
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
  dockAvatars: $('dockAvatars'),
  hostPrankAdBtn: $('hostPrankAdBtn'),
  remoteControlBtn: $('remoteControlBtn'),
  remoteBtnLabel: $('remoteBtnLabel'),

  sidebar: $('sidebar'),
  chatTab: $('chatTab'),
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
};

// ---- UTILITIES ----
function toast(msg, kind = '') {
  const el = document.createElement('div');
  el.className = `toast ${kind}`;
  el.textContent = msg;
  els.toastStack.appendChild(el);
  setTimeout(() => el.remove(), 3600);
}

function escapeText(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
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

function openModal(id) { $(id)?.classList.remove('hidden'); }
function closeModal(id) { $(id)?.classList.add('hidden'); }

function getCurrentRoomKey() {
  return sync.roomCode ? sync.roomCode.toLowerCase() : 'solo';
}

function renderAvatarInto(el, profileOrMember) {
  const name = profileOrMember?.name || profileOrMember?.author || '?';
  const initial = name.trim()[0]?.toUpperCase() || '?';
  const color = profileOrMember?.color || '#d92027';
  const imgSrc = profileOrMember?.avatarDataUrl || resolveLocalMediaUrl(profileOrMember?.avatarUrl);

  el.style.background = color;
  if (imgSrc) {
    el.innerHTML = `<img src="${escapeText(imgSrc)}" alt="" />`;
  } else {
    el.textContent = initial;
  }
}

function openPhotoLightbox(src, caption = '') {
  els.lightboxImg.src = src;
  els.lightboxCaption.textContent = caption;
  els.lightboxDownload.href = src;
  els.photoLightbox.classList.remove('hidden');
}

// ---- CHAT RENDERING & LOCAL PERSISTENCE ----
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
  meta.querySelector('.chat-author').textContent = msg.author || 'İzleyici';
  body.appendChild(meta);

  if (msg.text) {
    const txt = document.createElement('div');
    txt.className = 'chat-text';
    txt.textContent = msg.text;
    body.appendChild(txt);
  }

  const photoSrc = msg.imageDataUrl || resolveLocalMediaUrl(msg.imageUrl);
  if (photoSrc) {
    const img = document.createElement('img');
    img.className = 'chat-photo';
    img.src = photoSrc;
    img.alt = 'Sohbet fotoğrafı';
    img.loading = 'lazy';
    img.addEventListener('click', () => openPhotoLightbox(photoSrc, `${msg.author || 'İzleyici'} · ${timeStr}`));
    body.appendChild(img);
  }

  row.appendChild(av);
  row.appendChild(body);
  els.chatMessages.appendChild(row);
  els.chatMessages.scrollTop = els.chatMessages.scrollHeight;
}

async function handleChatMessage(msg, shouldPersist = true) {
  renderChatMessageEl(msg);
  if (shouldPersist) {
    await persistChatMessage(getCurrentRoomKey(), msg);
  }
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
  // Burst above sender's bottom-center avatar (Hyperbeam style)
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
  const phrase = String(text || 'TUNG TUNG TUNG SAHUR 🪵').trim();
  appendSystemMsg(`🪵 ${author || 'İzleyici'}: /tung ${phrase}`);

  // Short playful wooden "tung" audio knock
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
        gain.gain.setValueAtTime(0.16, ctx.currentTime + offset);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + offset + 0.12);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(ctx.currentTime + offset);
        osc.stop(ctx.currentTime + offset + 0.13);
      });
      setTimeout(() => { try { ctx.close(); } catch {} }, 800);
    }
  } catch {}

  const palette = [color || '#ffdf4d', '#ffffff', '#ff6b6b', '#ffd166', '#6ee7b7', '#93c5fd'];
  const count = 12;
  for (let i = 0; i < count; i++) {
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

// ---- PROFILES (LOCAL PC STORAGE) ----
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
    name: els.profileNameInput.value || 'M',
    color: state.draftColor,
    avatarDataUrl: state.draftAvatarDataUrl,
  });
}

function renderSavedProfilesList() {
  const { profiles, activeProfileId } = state.profilesStore;
  els.profileStorageLabel.textContent = isPcDiskStorageActive()
    ? 'PC diski: local-data/profiles.json'
    : 'Tarayıcı yerel depolaması';

  if (!profiles.length) {
    els.savedProfilesList.innerHTML = '<div class="muted-note">Henüz kayıtlı profil yok.</div>';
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
    txt.innerHTML = `<div class="member-name">${escapeText(p.name)}</div><div class="member-sub">${escapeText(p.bio || 'Kayıtlı profil')}</div>`;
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
        toast(`Aktif profil: ${p.name}`, 'ok');
      });
      actions.appendChild(useBtn);
    } else {
      const editBtn = document.createElement('button');
      editBtn.className = 'btn quiet sm';
      editBtn.textContent = 'Düzenle';
      editBtn.addEventListener('click', () => fillProfileEditor(p));
      actions.appendChild(editBtn);
    }

    if (profiles.length > 1) {
      const delBtn = document.createElement('button');
      delBtn.className = 'btn-inline danger';
      delBtn.textContent = 'Sil';
      delBtn.addEventListener('click', async () => {
        state.profilesStore = await deleteProfile(p.id);
        const active = state.profilesStore.profiles.find((x) => x.id === state.profilesStore.activeProfileId) || state.profilesStore.profiles[0];
        if (active) {
          applyActiveProfile(active);
          fillProfileEditor(active);
        }
        renderSavedProfilesList();
        toast('Profil silindi.');
      });
      actions.appendChild(delBtn);
    }

    row.appendChild(left);
    row.appendChild(actions);
    els.savedProfilesList.appendChild(row);
  });
}

async function initProfiles() {
  state.profilesStore = await loadProfiles();
  if (!state.profilesStore.profiles.length) {
    const created = await saveProfile({
      name: localStorage.getItem('kinosync_nick') || 'Furkan',
      bio: 'Sunucu sahibi',
      color: '#d92027',
    });
    state.profilesStore = created.store;
  }
  const active =
    state.profilesStore.profiles.find((p) => p.id === state.profilesStore.activeProfileId) ||
    state.profilesStore.profiles[0];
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
  if (state.localEngineOnline) {
    els.engineDot.className = 'dot online';
    els.engineStatusText.textContent = sync.hostTunnelUrl
      ? `Stremio ${state.localEngineVersion} · Tünel`
      : `Stremio ${state.localEngineVersion}`;
  } else if (sync.role === 'guest' && sync.hostTunnelUrl) {
    els.engineDot.className = 'dot online';
    els.engineStatusText.textContent = 'Host sunucusu';
  } else {
    els.engineDot.className = 'dot offline';
    els.engineStatusText.textContent = 'Stremio kapalı';
  }
}

function updateAddonChecklist() {
  // Kept for settings refresh hooks
}

function updateStorageStatusUI() {
  // Never expose local paths, server IP, or settings icon to non-owner guests!
  els.openSettingsBtn.classList.toggle('hidden', !sync.isOwner);
  els.stremioStatusBtn.classList.toggle('hidden', !sync.isOwner);
  els.chatStorageFoot.classList.toggle('hidden', !sync.isOwner);
  if (sync.isOwner && isPcDiskStorageActive()) {
    const p = getPcStoragePath();
    els.chatStorageFoot.textContent = `PC kaydı: local-data`;
    els.pcStoragePathNote.textContent = `Klasör: ${p}`;
  }
}

function updatePresenceUI() {
  const count = Math.max(1, sync.getMembersArray().length);
  if (sync.role === 'solo') {
    els.presenceDot.className = 'dot checking';
    els.presenceText.textContent = 'Bağlanıyor...';
  } else {
    els.presenceDot.className = 'dot online';
    els.presenceText.textContent = count === 1 ? 'Çevrimiçi' : `${count} kişi çevrimiçi`;
  }
}

function updateRemoteUI() {
  // Secret Prank Ad button ONLY visible on Furkan's PC (local-data/owner.flag)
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

// ---- PLAYER INSTANCE ----
const player = new CinemaPlayer(els.videoEl, els.subtitleOverlay, {
  onTimeUpdate: (cur, dur) => {
    els.currentTimeLabel.textContent = formatTime(cur);
    els.durationLabel.textContent = formatTime(dur);
    if (!state.isSeekingSlider && dur > 0) {
      els.seekSlider.max = dur;
      els.seekSlider.value = cur;
    }
    if (els.videoEl.buffered.length > 0 && dur > 0) {
      const end = els.videoEl.buffered.end(els.videoEl.buffered.length - 1);
      els.seekBuffer.style.width = `${Math.min(100, (end / dur) * 100)}%`;
    }
  },
  onPlayStateChange: (isPlaying) => {
    els.playIcon.classList.toggle('hidden', isPlaying);
    els.pauseIcon.classList.toggle('hidden', !isPlaying);
  },
  onUserAction: (action, pState) => {
    if (!sync.canControlPlayback()) {
      const holder = sync.getControllerMember();
      toast(holder ? `Kumanda ${holder.name} kullanıcısında.` : 'Kumanda sende değil.', 'err');
      sync.requestFullSync();
      return;
    }
    sync.broadcastPlaybackState({ ...pState, action });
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
  onAutoplayBlocked: () => {
    setBanner(true, 'Oynatmak için oynat tuşuna bas');
  },
  onError: (msg) => {
    setBanner(false);
    toast(msg, 'err');
  },
});

// ---- KURT ARENA 2.0 (THREE.JS 3D QUAKE x WOLFTEAM) ----
const arenaGame = new KurtArenaGame(
  els.arenaCanvas,
  {
    hpVal: els.arenaHpVal,
    modeLabel: els.arenaModeLabel,
    scoreVal: els.arenaScoreVal,
    killFeed: els.arenaKillFeed,
    banner: els.arenaBanner,
    lockPrompt: els.arenaLockPrompt,
    crosshair: els.arenaCrosshair,
    dmgVignette: els.arenaDmgVignette,
  },
  {
    getSelfName: () => state.activeProfile?.name || sync.nickname || 'Oyuncu',
    onSendArenaState: (st) => sync.sendArenaState(st),
    onSendArenaEvent: (ev) => sync.sendArenaEvent(ev),
  }
);

function setArenaOpen(open) {
  els.arenaStage.classList.toggle('hidden', !open);
  els.toggleArenaBtn.textContent = open ? 'Filme dön' : 'Arena';
  if (open) {
    els.arenaLockPrompt.classList.remove('hidden');
    arenaGame.start();
  } else {
    arenaGame.stop();
  }
}

// ---- PRANK AD INSTANCE (Host-only trigger) ----
const prankAds = new PrankAdPlayer(els.prankAdOverlay, {
  onHostCancelAd: () => sync.cancelPrankAd(),
  onAdFinished: () => {
    if (state.wasPlayingBeforeAd && state.currentMedia) {
      state.wasPlayingBeforeAd = false;
      els.videoEl.play().catch(() => {});
      if (sync.role === 'host') {
        sync.broadcastPlaybackState({ ...player.getState(), isPlaying: true, action: 'play' });
      }
    }
  },
});

function startPrankAdLocally({ adId, durationSec }) {
  state.wasPlayingBeforeAd = !!state.currentMedia && !els.videoEl.paused;
  if (!els.videoEl.paused) {
    player._guardRemote(() => els.videoEl.pause());
  }
  prankAds.play({
    adId,
    durationSec: durationSec || 15,
    isHost: sync.isOwner,
  });
}

// ---- ROOM SYNC INSTANCE ----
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
    await reloadRoomChatHistory();
  },
  onMembersChange: (members) => {
    renderMembers(members);
    updateRemoteUI();
    updatePresenceUI();
  },
  onRemoteChange: ({ remoteLocked, autoPauseBuffer }) => {
    els.remoteLockToggle.checked = !!remoteLocked;
    els.autoPauseBufferToggle.checked = !!autoPauseBuffer;
    renderMembers(sync.getMembersArray());
    updateRemoteUI();
  },
  onRemoteDenied: (reason) => toast(reason, 'err'),
  onHostFetchStreams: (mediaType, videoId) => fetchStreamsForVideo(mediaType, videoId),
  onTunnelUpdate: () => updateEngineBadge(),
  onSystemMessage: (text) => appendSystemMsg(text),
  onChatMessage: (msg) => handleChatMessage(msg, true),
  onReaction: (msg) => spawnReaction(msg.emoji, msg.senderId),
  onTungRain: (msg) => spawnTungRain(msg),
  onArenaState: (peerId, data) => arenaGame.handleRemoteState(peerId, data),
  onArenaEvent: (peerId, ev) => arenaGame.handleRemoteEvent(peerId, sync.selfId, ev),
  onPrankAd: (msg) => startPrankAdLocally(msg),
  onPrankAdStop: () => prankAds.stop(false),
  getHostSnapshot: () => ({
    hasMedia: !!state.currentMedia,
    media: state.currentMedia,
    subtitle: state.currentSubtitle,
    ...player.getState(),
  }),
  onRemoteLoadMedia: async (media, _tunnel, snapshot, rebroadcastAsHost = false) => {
    await loadMediaLocally(media, !!rebroadcastAsHost, snapshot || null);
  },
  onRemotePlaybackState: (msg, oneWayMs) => {
    player.applyRemoteState(msg, oneWayMs, msg.action === 'seek');
  },
  onRemoteSubtitle: async (sub) => {
    await applySubtitleLocally(sub, false);
  },
  onGuestBuffering: (member, isBuff) => {
    if (sync.autoPauseBuffer && isBuff && !els.videoEl.paused) {
      appendSystemMsg(`${member.name} yükleniyor...`);
    }
  },
});

function renderMembers(members) {
  const list = members.length
    ? members
    : [{
        id: 'solo',
        name: state.activeProfile?.name || sync.nickname,
        bio: state.activeProfile?.bio || '',
        color: state.activeProfile?.color || sync.avatarColor,
        avatarDataUrl: state.activeProfile?.avatarDataUrl || '',
        avatarUrl: state.activeProfile?.avatarUrl || '',
        role: 'solo',
        buffering: false,
        hasLocalEngine: state.localEngineOnline,
      }];

  els.memberCount.textContent = String(list.length);
  els.memberList.innerHTML = '';
  els.dockAvatars.innerHTML = '';

  list.forEach((m) => {
    const isController = sync.role === 'solo' || sync.controllerId === m.id;
    const isSelf = m.id === 'solo' || m.id === sync.selfId;

    // 1. Sidebar member row
    const item = document.createElement('div');
    item.className = 'member-item';

    const left = document.createElement('div');
    left.className = 'member-left';
    const av = document.createElement('div');
    av.className = 'avatar sm';
    renderAvatarInto(av, m);

    const roleTxt = m.role === 'host' ? 'Host' : m.role === 'guest' ? 'Misafir' : 'Aktif';
    const subParts = [roleTxt, isController ? 'Kumanda' : '', m.bio || ''].filter(Boolean);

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
      badge.textContent = m.buffering ? 'Yükleniyor' : isController ? 'Kumanda' : 'Eşit';
      rightBox.appendChild(badge);
    }

    item.appendChild(left);
    item.appendChild(rightBox);
    els.memberList.appendChild(item);

    // 2. Hyperbeam-style bottom-center circular avatar seat
    const seat = document.createElement('button');
    seat.type = 'button';
    seat.className = `seat-tile${isController ? ' has-remote' : ''}${m.buffering ? ' buffering' : ''}`;
    seat.dataset.memberId = m.id;
    seat.title = isSelf
      ? `${m.name} (Profili düzenle)`
      : sync.role === 'host'
        ? `${m.name} — tıklayıp kumandayı ver`
        : m.name;

    const ring = document.createElement('div');
    ring.className = 'seat-ring';
    const seatAv = document.createElement('div');
    seatAv.className = 'avatar';
    renderAvatarInto(seatAv, m);
    ring.appendChild(seatAv);

    if (isController) {
      const pip = document.createElement('span');
      pip.className = 'seat-remote-pip';
      pip.title = 'Kumanda';
      pip.innerHTML = '▶';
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

// ---- MEDIA LOADING ----
async function loadMediaLocally(media, broadcastToRoom = true, startState = null) {
  const engineBase = getEffectiveEngineBase();
  const needsEngine = !!media.infoHash || (media.url && els.modeSelect.value === 'hls' && !/\.m3u8(\?|$)/i.test(media.url));

  if (needsEngine && !state.localEngineOnline && !(sync.role === 'guest' && sync.hostTunnelUrl)) {
    toast('Stremio sunucusu bulunamadı. baslat-host.bat ile başlat.', 'err');
    openModal('settingsModal');
    return;
  }

  state.currentMedia = media;
  els.emptyStage.classList.add('hidden');
  els.npTitle.textContent = media.title || 'Yayın';
  els.npMeta.textContent = media.subtitle || (media.infoHash ? `Stremio kaynağı (${media.infoHash.slice(0, 8)})` : 'Direkt akış');
  if (media.poster) {
    els.npPoster.src = media.poster;
    els.npPoster.classList.remove('hidden');
  } else {
    els.npPoster.classList.add('hidden');
  }

  setBanner(true, 'Akış hazırlanıyor...');
  try {
    const playback = await prepareMediaPlayback(media, els.modeSelect.value, engineBase);
    state.currentPlayback = playback;
    if (playback.resolvedFileIdx !== undefined) media.fileIdx = playback.resolvedFileIdx;
    if (broadcastToRoom) sync.broadcastMedia(media);

    await player.loadPlayback(playback, media, startState);
    startStatsPolling(playback.statsUrl);

    if (media.imdbType && media.videoId) {
      loadOpenSubtitlesFor(media.imdbType, media.videoId, broadcastToRoom);
    }
  } catch (err) {
    setBanner(false);
    toast(err?.message || 'Yayın başlatılamadı.', 'err');
  }
}

function startStatsPolling(statsUrl) {
  if (state.statsTimer) clearInterval(state.statsTimer);
  if (!statsUrl) {
    els.streamStats.classList.add('hidden');
    return;
  }
  els.streamStats.classList.remove('hidden');
  const poll = async () => {
    const st = await fetchStreamStats(statsUrl);
    if (!st) return;
    const mbps = ((st.downloadSpeed || 0) / 1048576).toFixed(1);
    const peers = st.peers ?? st.unchoked ?? 0;
    els.statSpeed.textContent = `${mbps} MB/s`;
    els.statPeers.textContent = `${peers} kaynak`;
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
    els.subtitleList.innerHTML = '<div class="muted-note">Altyazı bulunamadı. Yukarıdan .srt veya .vtt yükleyebilirsin.</div>';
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
    if (sub.kind === 'text' && sub.text) {
      player.loadSubtitleText(sub.text, sub);
    } else if (sub.kind === 'url' && sub.url) {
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
  els.catalogSectionLabel.textContent = query
    ? `"${query}" sonuçları`
    : type === 'movie' ? 'Popüler filmler' : 'Popüler diziler';
  els.posterGrid.innerHTML = '<div class="muted-note">Yükleniyor...</div>';

  try {
    const metas = query ? await searchCatalog(type, query) : await fetchPopularCatalog(type);
    if (!metas.length) {
      els.posterGrid.innerHTML = '<div class="muted-note">Sonuç bulunamadı.</div>';
      return;
    }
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
    els.posterGrid.innerHTML = `<div class="muted-note">Katalog yüklenemedi: ${escapeText(err.message)}</div>`;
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
    els.detailHeader.innerHTML = `<div class="muted-note">Detay alınamadı: ${escapeText(err.message)}</div>`;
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

  const eps = (meta.videos || [])
    .filter((v) => v.season === state.selectedSeason)
    .sort((a, b) => (a.episode || 0) - (b.episode || 0));

  if (eps.length && (!state.selectedVideoId || !eps.some((e) => e.id === state.selectedVideoId))) {
    state.selectedVideoId = eps[0].id;
  }

  els.episodeList.innerHTML = eps
    .map((ep) => `
      <button class="ep-chip${ep.id === state.selectedVideoId ? ' active' : ''}" data-vid="${escapeText(ep.id)}" data-ep-title="${escapeText(`S${ep.season}E${ep.episode} ${ep.title || ep.name || ''}`)}">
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
  if (activeEp) {
    loadStreamsUI('series', activeEp.id, `${meta.name} (S${activeEp.season}E${activeEp.episode})`);
  }
}

async function loadStreamsUI(type, videoId, displayTitle) {
  els.streamList.innerHTML = '<div class="muted-note">Kaynaklar aranıyor...</div>';
  let result;
  if (sync.role === 'guest' && getConfiguredAddons().length === 0) {
    try {
      result = await sync.requestStreamsFromHost(type, videoId);
    } catch (err) {
      els.streamList.innerHTML = `<div class="muted-note">${escapeText(err.message)}</div>`;
      return;
    }
  } else {
    result = await fetchStreamsForVideo(type, videoId);
  }
  const { streams, noAddons } = result || { streams: [], noAddons: false };

  if (noAddons) {
    els.streamList.innerHTML = '<div class="muted-note">Kayıtlı eklenti yok.</div>';
    return;
  }
  if (!streams.length) {
    els.streamList.innerHTML = '<div class="muted-note">Kaynak bulunamadı.</div>';
    return;
  }

  els.streamList.innerHTML = streams
    .slice(0, 45)
    .map((s, idx) => {
      const rawName = String(s.name || s.addonName || '').replace(/\s+/g, ' ').trim();
      const rawTitle = String(s.title || s.description || '').trim();
      const lines = rawTitle.split('\n').map((l) => l.trim()).filter(Boolean);
      const qMatch = (rawName + ' ' + rawTitle).match(/\b(4K|2160p|1080p|720p|480p)\b/i);
      const qLabel = qMatch ? qMatch[1].toUpperCase() : 'HD';
      const qClass = /4K|2160P/i.test(qLabel) ? 'uhd' : /1080P/i.test(qLabel) ? 'fhd' : '';
      const primaryTitle = lines[0] || rawName || 'Kaynak';
      const subMeta = lines.slice(1).join(' · ') || rawName;
      return `
        <div class="stream-item" data-sidx="${idx}">
          <div class="stream-left">
            <span class="stream-q ${qClass}">${escapeText(qLabel)}</span>
            <div class="stream-info">
              <div class="stream-name">${escapeText(primaryTitle)}</div>
              <div class="stream-desc">${escapeText(subMeta)}</div>
            </div>
          </div>
          <span class="stream-addon-tag">${escapeText(s.addonName || '')}</span>
        </div>
      `;
    })
    .join('');

  els.streamList.querySelectorAll('.stream-item').forEach((item) => {
    item.addEventListener('click', () => {
      if (!sync.hasRemote()) {
        const holder = sync.getControllerMember();
        toast(holder ? `Kumanda ${holder.name} kullanıcısında — önce Kumandayı al.` : 'Önce Kumandayı al.', 'err');
        return;
      }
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
      if (sync.role === 'guest') {
        // Guest with remote asks Host to prepare torrent on Host Stremio and broadcast to room
        setBanner(true, 'Sunucu yayını hazırlıyor...');
        sync.broadcastMedia(media);
      } else {
        loadMediaLocally(media, true);
      }
    });
  });
}

// ---- SETTINGS ----
function renderConfiguredAddons() {
  const addons = getConfiguredAddons();
  updateAddonChecklist();
  if (!addons.length) {
    els.configuredAddonsList.innerHTML = '<div class="muted-note">Kayıtlı eklenti yok.</div>';
    return;
  }
  els.configuredAddonsList.innerHTML = addons
    .map((a) => `<span class="addon-chip"><span>${escapeText(a.name)}</span><button data-remove-url="${escapeText(a.transportUrl)}" title="Kaldır">&times;</button></span>`)
    .join('');

  els.configuredAddonsList.querySelectorAll('button[data-remove-url]').forEach((btn) => {
    btn.addEventListener('click', () => {
      removeConfiguredAddon(btn.dataset.removeUrl);
      renderConfiguredAddons();
    });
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

function bindEvents() {
  document.querySelectorAll('[data-close]').forEach((btn) => {
    btn.addEventListener('click', () => closeModal(btn.dataset.close));
  });
  document.querySelectorAll('.modal-backdrop').forEach((bg) => {
    bg.addEventListener('click', (e) => {
      if (e.target === bg) bg.classList.add('hidden');
    });
  });

  // Topbar & Empty stage (no room-creation modals!)
  els.toggleArenaBtn.addEventListener('click', () => setArenaOpen(!arenaGame.running));
  els.emptyArenaBtn.addEventListener('click', () => setArenaOpen(true));
  els.arenaExitBtn.addEventListener('click', () => setArenaOpen(false));
  els.openCatalogBtn.addEventListener('click', () => {
    openModal('catalogModal');
    switchCatalogTab('discover');
    if (!els.posterGrid.children.length) loadCatalogGrid(els.searchTypeSelect.value);
  });
  els.emptyBrowseBtn.addEventListener('click', () => els.openCatalogBtn.click());
  els.emptyPasteBtn.addEventListener('click', () => {
    openModal('catalogModal');
    switchCatalogTab('direct');
  });
  els.openProfileBtn.addEventListener('click', () => {
    fillProfileEditor(state.activeProfile);
    renderSavedProfilesList();
    openModal('profileModal');
  });
  els.openSettingsBtn.addEventListener('click', () => {
    if (!sync.isOwner) return;
    els.serverUrlInput.value = getServerUrl();
    els.hostTunnelInput.value = getHostTunnelUrl();
    renderConfiguredAddons();
    openModal('settingsModal');
  });
  els.stremioStatusBtn.addEventListener('click', () => {
    if (sync.isOwner) els.openSettingsBtn.click();
  });

  // Profile modal
  els.chooseAvatarBtn.addEventListener('click', () => els.profileAvatarFile.click());
  els.profileAvatarFile.addEventListener('change', async () => {
    const file = els.profileAvatarFile.files?.[0];
    if (!file) return;
    try {
      state.draftAvatarDataUrl = await compressImageFile(file, 200, 0.85);
      updateProfilePreview();
    } catch (err) {
      toast(err.message, 'err');
    }
    els.profileAvatarFile.value = '';
  });
  els.removeAvatarBtn.addEventListener('click', () => {
    state.draftAvatarDataUrl = '';
    updateProfilePreview();
  });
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
    if (!name) {
      toast('Lütfen bir ad yaz.', 'err');
      return;
    }
    try {
      const res = await saveProfile({
        id: els.editingProfileId.value || undefined,
        name,
        bio: els.profileBioInput.value.trim(),
        color: state.draftColor,
        avatarDataUrl: state.draftAvatarDataUrl.startsWith('data:image/') ? state.draftAvatarDataUrl : '',
        existingAvatarDataUrl: state.draftAvatarDataUrl,
        avatarUrl: state.activeProfile?.avatarUrl || '',
      });
      state.profilesStore = res.store;
      applyActiveProfile(res.profile);
      fillProfileEditor(res.profile);
      renderSavedProfilesList();
      toast('Profil bilgisayarına kaydedildi.', 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Sidebar tabs & Chat + Photo sharing
  document.querySelectorAll('.stab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.stab').forEach((t) => t.classList.toggle('active', t === tab));
      els.chatTab.classList.toggle('active', tab.dataset.tab === 'chat');
      $('membersTab').classList.toggle('active', tab.dataset.tab === 'members');
    });
  });

  els.clearChatBtn.addEventListener('click', async () => {
    await clearChatHistory(getCurrentRoomKey());
    await reloadRoomChatHistory();
    toast('Sohbet geçmişi temizlendi.');
  });

  els.attachPhotoBtn.addEventListener('click', () => els.chatPhotoInput.click());
  els.chatPhotoInput.addEventListener('change', () => {
    const file = els.chatPhotoInput.files?.[0];
    if (file) stageChatPhotoFile(file);
  });
  els.removePendingPhotoBtn.addEventListener('click', clearPendingPhoto);

  // Ctrl+V paste image directly into chat
  els.chatInput.addEventListener('paste', (e) => {
    const items = e.clipboardData?.items || [];
    for (const item of items) {
      if (item.type?.startsWith('image/')) {
        const file = item.getAsFile();
        if (file) {
          e.preventDefault();
          stageChatPhotoFile(file);
          break;
        }
      }
    }
  });

  // Drag & Drop image onto chat pane
  els.chatTab.addEventListener('dragover', (e) => {
    e.preventDefault();
    els.chatDropHint.classList.remove('hidden');
  });
  els.chatTab.addEventListener('dragleave', (e) => {
    if (!els.chatTab.contains(e.relatedTarget)) els.chatDropHint.classList.add('hidden');
  });
  els.chatTab.addEventListener('drop', (e) => {
    e.preventDefault();
    els.chatDropHint.classList.add('hidden');
    const file = e.dataTransfer?.files?.[0];
    if (file && file.type?.startsWith('image/')) stageChatPhotoFile(file);
  });

  // Quick emoji picker
  els.toggleEmojiBtn.addEventListener('click', () => {
    els.emojiPopover.classList.toggle('hidden');
  });
  els.emojiPopover.querySelectorAll('button[data-ins]').forEach((btn) => {
    btn.addEventListener('click', () => {
      els.chatInput.value += btn.dataset.ins;
      els.emojiPopover.classList.add('hidden');
      els.chatInput.focus();
    });
  });

  els.chatForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const text = els.chatInput.value.trim();
    const img = state.pendingPhotoDataUrl;
    if (!text && !img) return;
    if (/^\/tung(\s|$)/i.test(text) && !img) {
      const payload = text.replace(/^\/tung\s*/i, '').trim();
      sync.sendTungRain(payload);
      els.chatInput.value = '';
      els.emojiPopover.classList.add('hidden');
      return;
    }
    sync.sendChat(text, img);
    els.chatInput.value = '';
    clearPendingPhoto();
    els.emojiPopover.classList.add('hidden');
  });

  // Lightbox
  els.closeLightboxBtn.addEventListener('click', () => els.photoLightbox.classList.add('hidden'));
  els.photoLightbox.addEventListener('click', (e) => {
    if (e.target === els.photoLightbox) els.photoLightbox.classList.add('hidden');
  });

  els.remoteLockToggle.addEventListener('change', () => {
    sync.setHostSettings({ remoteLocked: els.remoteLockToggle.checked });
  });
  els.autoPauseBufferToggle.addEventListener('change', () => {
    sync.setHostSettings({ autoPauseBuffer: els.autoPauseBufferToggle.checked });
  });
  els.hostPrankAdBtn.addEventListener('click', () => {
    if (!sync.isOwner) return;
    const adId = pickRandomAdId(prankAds.lastAdId);
    sync.triggerPrankAd(adId, 15);
  });
  els.remoteControlBtn.addEventListener('click', () => {
    if (sync.role === 'solo') {
      toast('Kumanda sende.', 'ok');
      return;
    }
    if (sync.hasRemote()) {
      toast('Kumanda şu an sende.', 'ok');
      return;
    }
    sync.takeRemote();
  });

  document.querySelectorAll('.react-btn').forEach((btn) => {
    btn.addEventListener('click', () => sync.sendReaction(btn.dataset.emoji));
  });

  // Player controls
  els.playPauseBtn.addEventListener('click', () => player.togglePlay());
  els.videoEl.addEventListener('click', () => player.togglePlay());
  els.rewindBtn.addEventListener('click', () => player.seekBy(-10));
  els.forwardBtn.addEventListener('click', () => player.seekBy(10));
  els.forceSyncBtn.addEventListener('click', () => {
    sync.requestFullSync();
    toast('Eşitleme gönderildi.', 'ok');
  });

  els.seekSlider.addEventListener('input', () => {
    state.isSeekingSlider = true;
    els.currentTimeLabel.textContent = formatTime(Number(els.seekSlider.value));
  });
  els.seekSlider.addEventListener('change', () => {
    state.isSeekingSlider = false;
    player.seekTo(Number(els.seekSlider.value));
  });
  els.volumeSlider.addEventListener('input', () => {
    els.videoEl.volume = Number(els.volumeSlider.value);
    els.videoEl.muted = els.videoEl.volume === 0;
  });
  els.muteBtn.addEventListener('click', () => { els.videoEl.muted = !els.videoEl.muted; });
  els.speedSelect.addEventListener('change', () => player.setRate(els.speedSelect.value));
  els.audioTrackSelect.addEventListener('change', () => player.setAudioTrack(els.audioTrackSelect.value));
  els.modeSelect.addEventListener('change', () => {
    if (state.currentMedia) loadMediaLocally(state.currentMedia, false, player.getState());
  });
  els.toggleSidebarBtn.addEventListener('click', () => els.workspace.classList.toggle('sidebar-collapsed'));
  els.fullscreenBtn.addEventListener('click', () => {
    if (!document.fullscreenElement) els.workspace.requestFullscreen?.();
    else document.exitFullscreen?.();
  });

  els.playerShell.addEventListener('mousemove', () => {
    els.playerShell.classList.remove('idle-controls');
    clearTimeout(state.idleControlsTimer);
    state.idleControlsTimer = setTimeout(() => {
      if (!els.videoEl.paused) els.playerShell.classList.add('idle-controls');
    }, 3000);
  });

  document.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      els.photoLightbox.classList.add('hidden');
      return;
    }
    if (arenaGame.running) return;
    if (['INPUT', 'TEXTAREA', 'SELECT'].includes(document.activeElement?.tagName)) return;
    if (e.code === 'Space') { e.preventDefault(); player.togglePlay(); }
    else if (e.code === 'ArrowLeft') { e.preventDefault(); player.seekBy(-10); }
    else if (e.code === 'ArrowRight') { e.preventDefault(); player.seekBy(10); }
    else if (e.key === 'f' || e.key === 'F') els.fullscreenBtn.click();
    else if (e.key === 'c' || e.key === 'C') els.toggleSidebarBtn.click();
    else if (e.key === 'm' || e.key === 'M') els.muteBtn.click();
  });

  // Catalog
  document.querySelectorAll('.ctab').forEach((btn) => {
    btn.addEventListener('click', () => switchCatalogTab(btn.dataset.ctab));
  });
  els.catalogSearchBtn.addEventListener('click', () => loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value));
  els.catalogSearchInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value);
  });
  els.searchTypeSelect.addEventListener('change', () => loadCatalogGrid(els.searchTypeSelect.value, els.catalogSearchInput.value));
  els.backToGridBtn.addEventListener('click', () => {
    els.catalogDetailView.classList.add('hidden');
    els.catalogGridView.classList.remove('hidden');
  });
  els.refreshStreamsBtn.addEventListener('click', () => {
    if (state.detailMeta && state.selectedVideoId) loadStreamsUI(state.detailMeta.type, state.selectedVideoId, state.detailMeta.name);
  });
  els.playDirectBtn.addEventListener('click', () => {
    if (!sync.hasRemote()) {
      toast('Önce Kumandayı al.', 'err');
      return;
    }
    try {
      const media = parseDirectInput(els.directUrlInput.value, els.directTitleInput.value, els.directFileIdxInput.value);
      closeModal('catalogModal');
      if (sync.role === 'guest') {
        setBanner(true, 'Sunucu yayını hazırlıyor...');
        sync.broadcastMedia(media);
      } else {
        loadMediaLocally(media, true);
      }
    } catch (err) {
      toast(err.message, 'err');
    }
  });

  // Subtitles
  els.subtitleBtn.addEventListener('click', () => openModal('subtitleModal'));
  els.disableSubBtn.addEventListener('click', () => {
    applySubtitleLocally(null, true);
    renderSubtitleList();
    toast('Altyazı kapatıldı.');
  });
  document.querySelectorAll('[data-offset]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = btn.dataset.offset;
      const next = val === 'reset' ? 0 : player.subOffsetMs + Number(val);
      player.setSubtitleOffset(next);
      els.subOffsetValue.textContent = `${next} ms`;
    });
  });
  els.subSizeSlider.addEventListener('input', () => {
    player.setSubtitleSize(els.subSizeSlider.value);
    els.subSizeValue.textContent = `${els.subSizeSlider.value}%`;
  });
  els.localSubFile.addEventListener('change', async () => {
    const file = els.localSubFile.files?.[0];
    if (!file) return;
    const text = await file.text();
    await applySubtitleLocally({ kind: 'text', text, label: file.name }, true);
    toast(`Altyazı yüklendi: ${file.name}`, 'ok');
    closeModal('subtitleModal');
  });

  // Settings
  els.testServerBtn.addEventListener('click', async () => {
    setServerUrl(els.serverUrlInput.value);
    els.serverTestResult.className = 'status-note';
    els.serverTestResult.textContent = 'Kontrol ediliyor...';
    const res = await refreshEngineHealth();
    if (res.online) {
      els.serverTestResult.textContent = `Stremio sunucusu aktif (v${res.version}, ${res.cacheGB} GB önbellek).`;
    } else {
      els.serverTestResult.className = 'status-note err';
      els.serverTestResult.textContent = `Bağlanılamadı (${res.error}).`;
    }
  });
  els.saveTunnelBtn.addEventListener('click', async () => {
    const clean = setHostTunnelUrl(els.hostTunnelInput.value);
    sync.setHostTunnelUrl(clean);
    if (!clean) {
      els.serverTestResult.textContent = 'Tünel temizlendi.';
      updateEngineBadge();
      return;
    }
    const check = await checkEngineAt(clean);
    if (check.online) {
      els.serverTestResult.className = 'status-note';
      els.serverTestResult.textContent = `Paylaşım tüneli aktif: ${clean}`;
      toast('Paylaşım tüneli kaydedildi.', 'ok');
    } else {
      els.serverTestResult.className = 'status-note err';
      els.serverTestResult.textContent = `Tünel yanıt vermiyor (${check.error}).`;
    }
    updateEngineBadge();
  });
  els.syncStremioAddonsBtn.addEventListener('click', async () => {
    const email = els.stremioEmailInput.value.trim();
    const pass = els.stremioPassInput.value;
    if (!email || !pass) return toast('Stremio e-posta ve şifreni gir.', 'err');
    els.syncStremioAddonsBtn.disabled = true;
    els.addonSyncStatus.textContent = 'Eklentiler çekiliyor...';
    try {
      const res = await importAddonsFromStremioAccount(email, pass);
      els.stremioPassInput.value = '';
      els.addonSyncStatus.className = 'status-note';
      els.addonSyncStatus.textContent = `${res.imported} eklenti kaydedildi (Toplam ${res.total}).`;
      renderConfiguredAddons();
      toast(`${res.imported} eklenti bağlandı.`, 'ok');
    } catch (err) {
      els.addonSyncStatus.className = 'status-note err';
      els.addonSyncStatus.textContent = err.message;
    } finally {
      els.syncStremioAddonsBtn.disabled = false;
    }
  });
  els.addCustomAddonBtn.addEventListener('click', async () => {
    const url = els.customAddonInput.value.trim();
    if (!url) return;
    try {
      const added = await addCustomAddonUrl(url);
      els.customAddonInput.value = '';
      renderConfiguredAddons();
      toast(`Eklendi: ${added.name}`, 'ok');
    } catch (err) {
      toast(err.message, 'err');
    }
  });
}

// ---- BOOTSTRAP WITH MANIFLIX SPLASH + TUNG TUNG SAHUR INTRO SOUND ----
async function init() {
  const splashStart = Date.now();
  els.splashBar.style.width = '45%';

  // Play ManiFlix Tung Tung Sahur intro sound (plays automatically inside ManiFlix.exe desktop app)
  try {
    const introAudio = new Audio('./assets/maniflix-intro.mp3');
    introAudio.volume = 0.85;
    introAudio.play().catch(() => {});
  } catch {}

  els.serverUrlInput.value = getServerUrl();
  els.hostTunnelInput.value = getHostTunnelUrl();

  const params = new URLSearchParams(location.search);
  const tunnelParam = params.get('tunnel');
  if (tunnelParam && /^https:\/\/[a-z0-9.-]+/i.test(tunnelParam)) {
    const clean = setHostTunnelUrl(tunnelParam);
    sync.setHostTunnelUrl(clean);
    els.hostTunnelInput.value = clean;
    params.delete('tunnel');
    const cleanUrl = `${location.pathname}${params.toString() ? '?' + params.toString() : ''}${location.hash}`;
    history.replaceState(null, '', cleanUrl);
  } else {
    sync.setHostTunnelUrl(getHostTunnelUrl());
  }

  bindEvents();

  // Parallel startup: PC disk storage + Stremio engine + Stremio addons
  els.splashCaption.textContent = 'Stremio eklentileri ve yerel kayıtlar yükleniyor...';
  await Promise.all([probePcStorage(), refreshEngineHealth()]);
  sync.setOwner(isOwnerPc());
  els.splashBar.style.width = '78%';

  await Promise.all([syncAddonsFromPcDisk(), initProfiles(), reloadRoomChatHistory()]);
  updateStorageStatusUI();
  renderConfiguredAddons();
  updateRemoteUI();
  els.splashBar.style.width = '100%';
  els.splashCaption.textContent = 'Ana Odaya bağlanılıyor...';

  // Auto-join (or auto-host if first online!) the fixed friend-group Main Room
  const roomParam = params.get('room');
  const targetRoom = roomParam ? normalizeRoomCode(roomParam) : MAIN_ROOM_CODE;
  sync.joinOrHostMainRoom(targetRoom).catch(() => {});

  // Let splash & intro sound land smoothly (~1.9s)
  const elapsed = Date.now() - splashStart;
  if (elapsed < 1900) await new Promise((r) => setTimeout(r, 1900 - elapsed));
  els.splashScreen.classList.add('fade-out');
  setTimeout(() => els.splashScreen.remove(), 500);

  setInterval(refreshEngineHealth, 15000);
}

init();
