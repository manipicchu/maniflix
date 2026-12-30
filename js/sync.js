// ManiFlix Zero-Backend WebRTC P2P Room Engine (PeerJS Star Topology)
// Features:
// - NTP-style clock offset measurement (eliminates PC clock-skew drift!)
// - Atomic guest Kumanda auto-take on media/browser actions (zero dropped broadcasts!)
// - Exponential-backoff reconnect + peer.reconnect() + STUN/TURN for CGNAT friends
// - Shared Watch Queue (playlist) synced across the room
// - Change-guarded member updates (zero 15s base64 avatar flood!)

const PEER_PREFIX = 'maniflix-wp-v1-';
export const MAIN_ROOM_CODE = 'MANI-EKIP';
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
  {
    urls: 'turn:openrelay.metered.ca:80',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
  {
    urls: 'turn:openrelay.metered.ca:443?transport=tcp',
    username: 'openrelayproject',
    credential: 'openrelayproject',
  },
];

const AVATAR_COLORS = ['#d92027', '#e5a93c', '#5b8fb9', '#4e9a75', '#a67c52', '#8b6f9e'];

export function normalizeRoomCode(raw) {
  const clean = (raw || '').trim().toUpperCase().replace(/[^A-Z0-9-]/g, '');
  if (!clean) return '';
  return clean.startsWith('MANI-') ? clean : `MANI-${clean}`;
}

export class RoomSync {
  constructor(callbacks = {}) {
    this.cb = callbacks;
    this.peer = null;
    this.role = 'solo'; // 'solo' | 'host' | 'guest'
    this.roomCode = null;
    this.targetRoomCode = MAIN_ROOM_CODE;
    this.selfId = null;
    this.profileId = '';
    this.nickname = '';
    this.bio = '';
    this.avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    this.avatarDataUrl = '';
    this.avatarUrl = '';
    this.connections = new Map();
    this.hostConn = null;
    this.members = new Map();

    // NTP clock offset & RTT telemetry
    this.rttMs = 0;
    this.clockOffsetMs = 0; // hostNow - localNow
    this.hasClockSample = false;
    this.lastPongAt = 0;

    this.heartbeatTimer = null;
    this.autoReconnectTimer = null;
    this.reconnectAttempt = 0;

    this.controllerId = null;
    this.remoteLocked = false;
    this.autoPauseBuffer = true;
    this.hostTunnelUrl = '';
    this.localEngineOnline = false;
    this.isOwner = false;

    this.queue = [];
    this._pendingStreamRequests = new Map();
    this._remoteWaiters = [];
    this.localScreenStream = null;
    this.localScreenMeta = null; // { isBrowserMirror, url }
    this.activeBrowserHostId = null;
    this.mediaCalls = new Map();
  }

  setOwner(flag) {
    this.isOwner = !!flag;
  }

  getHostNow() {
    return Date.now() + (this.role === 'guest' && this.hasClockSample ? this.clockOffsetMs : 0);
  }

  setProfile(profile) {
    if (!profile) return;
    this.profileId = profile.id || this.profileId || '';
    this.nickname = (profile.name || '').trim().slice(0, 28) || 'Misafir';
    this.bio = (profile.bio || '').trim().slice(0, 80);
    this.avatarColor = profile.color || this.avatarColor;
    this.avatarDataUrl = profile.avatarDataUrl || '';
    this.avatarUrl = profile.avatarUrl || '';

    if (this.selfId && this.members.has(this.selfId)) {
      const m = this.members.get(this.selfId);
      m.name = this.nickname;
      m.bio = this.bio;
      m.color = this.avatarColor;
      m.avatarDataUrl = this.avatarDataUrl;
      if (this.role === 'host') this._broadcastMembers();
      else if (this.role === 'guest') {
        this._sendToHost({
          type: 'member_update',
          name: this.nickname,
          bio: this.bio,
          color: this.avatarColor,
          avatarDataUrl: this.avatarDataUrl,
          hasLocalEngine: this.localEngineOnline,
        });
      }
    }
  }

  // Only broadcast when status actually CHANGES (fixes 15s base64 avatar flood!)
  setLocalEngineStatus(online) {
    const next = !!online;
    if (next === this.localEngineOnline) return;
    this.localEngineOnline = next;
    if (this.selfId && this.members.has(this.selfId)) {
      this.members.get(this.selfId).hasLocalEngine = next;
      if (this.role === 'host') this._broadcastMembers();
      else if (this.role === 'guest') this._sendToHost({ type: 'member_update', hasLocalEngine: next });
    }
  }

  reportLocalDrift(driftMs) {
    const rounded = Math.round(Number(driftMs) || 0);
    if (this.selfId && this.members.has(this.selfId)) {
      this.members.get(this.selfId).driftMs = rounded;
      this.members.get(this.selfId).rttMs = this.rttMs;
    }
  }

  setHostTunnelUrl(url) {
    this.hostTunnelUrl = (url || '').trim().replace(/\/+$/, '');
    if (this.role === 'host') {
      this._broadcast({ type: 'tunnel_update', hostTunnelUrl: this.hostTunnelUrl });
    }
  }

  setHostSettings({ remoteLocked, autoPauseBuffer }) {
    if (typeof remoteLocked === 'boolean') {
      this.remoteLocked = remoteLocked;
      if (this.remoteLocked && this.role === 'host' && this.controllerId !== this.selfId) {
        this.controllerId = this.selfId;
      }
    }
    if (typeof autoPauseBuffer === 'boolean') this.autoPauseBuffer = autoPauseBuffer;
    if (this.role === 'host') this._broadcastRemoteState();
  }

  hasRemote() {
    if (this.role === 'solo') return true;
    return this.controllerId === this.selfId;
  }

  canControlPlayback() {
    return this.hasRemote();
  }

  getControllerMember() {
    if (!this.controllerId) return null;
    return this.members.get(this.controllerId) || null;
  }

  takeRemote() {
    if (this.role === 'solo') return true;
    if (this.role === 'host') {
      this.controllerId = this.selfId;
      this._broadcastRemoteState();
      return true;
    }
    if (this.remoteLocked) {
      this.cb.onRemoteDenied?.('Kumanda kilitli.');
      return false;
    }
    this._sendToHost({ type: 'take_remote' });
    return true;
  }

  // Awaits host confirmation (up to 1.2s) so guest broadcasts are NEVER silently dropped!
  ensureRemoteAsync() {
    if (this.hasRemote()) return Promise.resolve(true);
    if (this.remoteLocked && this.role === 'guest') {
      this.cb.onRemoteDenied?.('Kumanda kilitli.');
      return Promise.resolve(false);
    }
    if (this.role === 'host') {
      this.takeRemote();
      return Promise.resolve(true);
    }
    return new Promise((resolve) => {
      const timer = setTimeout(() => {
        this._remoteWaiters = this._remoteWaiters.filter((w) => w.resolve !== resolve);
        resolve(this.hasRemote());
      }, 1200);
      this._remoteWaiters.push({ resolve, timer });
      this._sendToHost({ type: 'take_remote' });
    });
  }

  _resolveRemoteWaiters(granted) {
    const list = this._remoteWaiters.splice(0);
    list.forEach((w) => {
      clearTimeout(w.timer);
      w.resolve(granted);
    });
  }

  giveRemoteTo(targetPeerId) {
    if (this.role !== 'host' || !this.members.has(targetPeerId)) return;
    this.controllerId = targetPeerId;
    this._broadcastRemoteState();
  }

  requestStreamsFromHost(mediaType, videoId) {
    if (this.role !== 'guest') return Promise.resolve(null);
    return new Promise((resolve, reject) => {
      const reqId = `sr_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      const timer = setTimeout(() => {
        this._pendingStreamRequests.delete(reqId);
        reject(new Error('Kaynak yanıtı zaman aşımına uğradı.'));
      }, 10000);
      this._pendingStreamRequests.set(reqId, { resolve, reject, timer });
      this._sendToHost({ type: 'request_streams', reqId, mediaType, videoId });
    });
  }

  // ---- PERSISTENT AUTO-RECONNECTING ROOM JOIN / HOST ----
  async joinOrHostMainRoom(code = MAIN_ROOM_CODE) {
    this.targetRoomCode = normalizeRoomCode(code) || MAIN_ROOM_CODE;
    try {
      const res = await this.createRoom(this.targetRoomCode);
      this.reconnectAttempt = 0;
      return res;
    } catch (err) {
      if (/dolu|unavailable/i.test(err?.message || '')) {
        try {
          const res = await this.joinRoom(this.targetRoomCode);
          this.reconnectAttempt = 0;
          return res;
        } catch {
          this._scheduleReconnect();
          return null;
        }
      }
      this._scheduleReconnect();
      return null;
    }
  }

  _scheduleReconnect() {
    if (this.autoReconnectTimer) clearTimeout(this.autoReconnectTimer);
    this.reconnectAttempt = Math.min(this.reconnectAttempt + 1, 6);
    const baseDelay = Math.min(15000, 1200 * Math.pow(1.7, this.reconnectAttempt - 1));
    const jitter = Math.floor(Math.random() * 900);
    this.cb.onConnectionState?.('reconnecting');
    this.autoReconnectTimer = setTimeout(() => {
      this.joinOrHostMainRoom(this.targetRoomCode).catch(() => {});
    }, baseDelay + jitter);
  }

  async createRoom(code = MAIN_ROOM_CODE) {
    this.leaveRoom(true);
    const roomCode = normalizeRoomCode(code) || MAIN_ROOM_CODE;
    const peerId = PEER_PREFIX + roomCode.toLowerCase();

    return new Promise((resolve, reject) => {
      if (typeof window.Peer === 'undefined') {
        reject(new Error('PeerJS yüklenemedi.'));
        return;
      }
      const peer = new window.Peer(peerId, { debug: 0, config: { iceServers: ICE_SERVERS } });
      this.peer = peer;

      const timeout = setTimeout(() => reject(new Error('Bağlantı zaman aşımı.')), 10000);

      peer.on('open', (id) => {
        clearTimeout(timeout);
        this.role = 'host';
        this.roomCode = roomCode;
        this.selfId = id;
        this.controllerId = id;
        this.clockOffsetMs = 0;
        this.hasClockSample = true;
        this.members.clear();
        this.members.set(id, {
          id,
          profileId: this.profileId,
          name: this.nickname || 'Misafir',
          bio: this.bio,
          color: this.avatarColor,
          avatarDataUrl: this.avatarDataUrl,
          role: 'host',
          buffering: false,
          hasLocalEngine: this.localEngineOnline,
          rttMs: 0,
          driftMs: 0,
        });

        peer.on('connection', (conn) => this._handleIncomingGuest(conn));
        peer.on('call', (call) => this._handleIncomingCall(call));
        peer.on('disconnected', () => {
          if (this.peer && !this.peer.destroyed) {
            try { this.peer.reconnect(); } catch {}
          }
        });
        this._startHeartbeatLoop();
        this.cb.onRoomJoined?.({ role: 'host', roomCode });
        this.cb.onRemoteChange?.({ controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer });
        this.cb.onMembersChange?.(this.getMembersArray());
        this.cb.onQueueChange?.(this.queue);
        resolve({ role: 'host', roomCode });
      });

      peer.on('error', (err) => {
        clearTimeout(timeout);
        if (err?.type === 'unavailable-id') reject(new Error('unavailable'));
        else reject(new Error(`Oda hatası: ${err?.message || err?.type || 'Hata'}`));
      });
    });
  }

  async joinRoom(rawCode) {
    this.leaveRoom(true);
    const roomCode = normalizeRoomCode(rawCode) || MAIN_ROOM_CODE;
    const hostPeerId = PEER_PREFIX + roomCode.toLowerCase();

    return new Promise((resolve, reject) => {
      if (typeof window.Peer === 'undefined') {
        reject(new Error('PeerJS yüklenemedi.'));
        return;
      }
      const peer = new window.Peer({ debug: 0, config: { iceServers: ICE_SERVERS } });
      this.peer = peer;

      let settled = false;
      const timeout = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.leaveRoom(true);
          reject(new Error('Odaya bağlanılamadı.'));
        }
      }, 10000);

      peer.on('open', (id) => {
        this.selfId = id;
        peer.on('call', (call) => this._handleIncomingCall(call));
        peer.on('disconnected', () => {
          if (this.peer && !this.peer.destroyed) {
            try { this.peer.reconnect(); } catch {}
          }
        });

        const conn = peer.connect(hostPeerId, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          clearTimeout(timeout);
          if (settled) return;
          settled = true;
          this.role = 'guest';
          this.roomCode = roomCode;
          this.lastPongAt = Date.now();
          conn.send({
            type: 'hello',
            profileId: this.profileId,
            name: this.nickname || 'Misafir',
            bio: this.bio,
            color: this.avatarColor,
            avatarDataUrl: this.avatarDataUrl,
            hasLocalEngine: this.localEngineOnline,
            isOwner: this.isOwner,
          });
          this._sendToHost({ type: 'ping', t0: Date.now() });
          this._startHeartbeatLoop();
          this.cb.onRoomJoined?.({ role: 'guest', roomCode });
          resolve({ role: 'guest', roomCode });
        });

        conn.on('data', (msg) => this._handleMessageFromHost(msg));
        conn.on('close', () => {
          this.leaveRoom(true);
          this.cb.onRoomLeft?.();
          this._scheduleReconnect();
        });
        conn.on('error', (err) => {
          if (!settled) {
            clearTimeout(timeout);
            settled = true;
            reject(new Error(`Bağlantı hatası: ${err?.message || 'Hata'}`));
          }
        });
      });

      peer.on('error', (err) => {
        if (!settled) {
          clearTimeout(timeout);
          settled = true;
          reject(new Error(`Oda bulunamadı (${err?.type || err?.message}).`));
        }
      });
    });
  }

  leaveRoom(silent = false) {
    this.stopScreenShare(true);
    if (this.autoReconnectTimer) { clearTimeout(this.autoReconnectTimer); this.autoReconnectTimer = null; }
    if (this.heartbeatTimer) { clearInterval(this.heartbeatTimer); this.heartbeatTimer = null; }
    this._resolveRemoteWaiters(false);
    this._pendingStreamRequests.forEach((p) => { clearTimeout(p.timer); p.reject(new Error('Bağlantı kapandı')); });
    this._pendingStreamRequests.clear();
    this.connections.forEach((c) => { try { c.close(); } catch {} });
    this.connections.clear();
    if (this.hostConn) { const hc = this.hostConn; this.hostConn = null; try { hc.close(); } catch {} }
    if (this.peer) { const p = this.peer; this.peer = null; try { p.destroy(); } catch {} }
    const wasInRoom = this.role !== 'solo';
    this.role = 'solo';
    this.roomCode = null;
    this.controllerId = null;
    this.hostTunnelUrl = '';
    this.hasClockSample = false;
    this.members.clear();
    if (wasInRoom && !silent) this.cb.onRoomLeft?.();
  }

  getMembersArray() {
    return Array.from(this.members.values());
  }

  // ---- OUTGOING ACTIONS ----
  broadcastMedia(mediaDescriptor) {
    const loadId = mediaDescriptor.loadId || `ld_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    const media = { ...mediaDescriptor, loadId };
    if (this.role === 'host') {
      this._broadcast({ type: 'load_media', media, hostTunnelUrl: this.hostTunnelUrl, sentAt: this.getHostNow() });
    } else if (this.role === 'guest') {
      // Host atomically grants Kumanda if unlocked, preventing race-dropped media loads!
      this._sendToHost({ type: 'request_load_media', media });
    }
    return media;
  }

  broadcastPlaybackState(state) {
    if (!this.hasRemote()) return;
    const sentAt = this.getHostNow();
    const payload = { type: 'playback_state', ...state, senderId: this.selfId, sentAt };
    if (this.role === 'host') this._broadcast(payload);
    else if (this.role === 'guest') this._sendToHost({ type: 'controller_playback', ...state, sentAt });
  }

  broadcastSubtitle(subPayload) {
    if (!this.hasRemote()) return;
    if (this.role === 'host') this._broadcast({ type: 'subtitle_update', subtitle: subPayload });
    else if (this.role === 'guest') this._sendToHost({ type: 'request_subtitle_update', subtitle: subPayload });
  }

  // ---- SHARED WATCH QUEUE ----
  addToQueue(media) {
    if (!media) return;
    const item = {
      qId: `q_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
      addedBy: this.nickname || 'Misafir',
      media,
    };
    if (this.role === 'solo') {
      this.queue.push(item);
      this.cb.onQueueChange?.(this.queue);
    } else if (this.role === 'host') {
      this.queue.push(item);
      this._broadcastQueue();
    } else if (this.role === 'guest') {
      this._sendToHost({ type: 'queue_add', item });
    }
  }

  removeFromQueue(qId) {
    if (!qId) return;
    if (this.role === 'solo') {
      this.queue = this.queue.filter((x) => x.qId !== qId);
      this.cb.onQueueChange?.(this.queue);
    } else if (this.role === 'host') {
      this.queue = this.queue.filter((x) => x.qId !== qId);
      this._broadcastQueue();
    } else if (this.role === 'guest') {
      this._sendToHost({ type: 'queue_remove', qId });
    }
  }

  shiftQueueNext() {
    if (!this.queue.length) return null;
    const next = this.queue[0];
    this.removeFromQueue(next.qId);
    return next.media;
  }

  _broadcastQueue() {
    this.cb.onQueueChange?.(this.queue);
    this._broadcast({ type: 'queue_update', queue: this.queue });
  }

  // ---- ISOLATED BUILT-IN FILMMAKINESI / BROWSER P2P SYNC ----
  broadcastBrowserUrl(url, forceSync = false) {
    if (!url) return;
    if (this.role === 'host') {
      if (!this.hasRemote() && !forceSync) return;
      this._broadcast({ type: 'browser_url', url, forceSync: !!forceSync, senderId: this.selfId });
    } else if (this.role === 'guest') {
      this._sendToHost({ type: 'controller_browser_url', url, forceSync: !!forceSync });
    }
  }

  broadcastBrowserIframe(src) {
    if (!src) return;
    if (this.role === 'host') {
      if (!this.hasRemote()) return;
      this._broadcast({ type: 'browser_iframe', src, senderId: this.selfId });
    } else if (this.role === 'guest') {
      this._sendToHost({ type: 'controller_browser_iframe', src });
    }
  }

  broadcastBrowserClose() {
    if (!this.hasRemote()) return;
    if (this.role === 'host') this._broadcast({ type: 'browser_close', senderId: this.selfId });
    else if (this.role === 'guest') this._sendToHost({ type: 'controller_browser_close' });
  }

  broadcastBrowserVideo(ev) {
    if (!this.hasRemote() || !ev) return;
    const payload = { action: ev.action || '', time: Number(ev.time) || 0, playing: !!ev.playing };
    if (this.role === 'host') this._broadcast({ type: 'browser_video', ...payload, senderId: this.selfId });
    else if (this.role === 'guest') this._sendToHost({ type: 'controller_browser_video', ...payload });
  }

  sendBuffering(isBuffering) {
    const next = !!isBuffering;
    const selfMember = this.selfId ? this.members.get(this.selfId) : null;
    if (selfMember && selfMember.buffering === next) return; // avoid redundant broadcasts!
    if (selfMember) selfMember.buffering = next;
    if (this.role === 'host') this._broadcastMembers();
    else if (this.role === 'guest') this._sendToHost({ type: 'buffering', buffering: next });
  }

  sendChat(text, imageDataUrl = '') {
    const clean = (text || '').trim();
    if (!clean && !imageDataUrl) return null;
    const msg = {
      type: 'chat',
      id: `msg_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
      author: this.nickname || 'Misafir',
      color: this.avatarColor,
      avatarDataUrl: this.avatarDataUrl,
      avatarUrl: this.avatarUrl,
      text: clean,
      imageDataUrl: imageDataUrl || '',
      ts: Date.now(),
      senderId: this.selfId || 'solo',
    };
    this.cb.onChatMessage?.({ ...msg, self: true });
    if (this.role === 'host') this._broadcast(msg);
    else if (this.role === 'guest') this._sendToHost(msg);
    return msg;
  }

  sendReaction(emoji) {
    const msg = { type: 'reaction', emoji, author: this.nickname, senderId: this.selfId || 'solo' };
    this.cb.onReaction?.(msg);
    if (this.role === 'host') this._broadcast(msg);
    else if (this.role === 'guest') this._sendToHost(msg);
  }

  sendTungRain(text) {
    const clean = (text || '').trim().slice(0, 120) || 'TUNG TUNG TUNG SAHUR 🪵';
    const msg = { type: 'tung_rain', text: clean, author: this.nickname, color: this.avatarColor };
    this.cb.onTungRain?.(msg);
    if (this.role === 'host') this._broadcast(msg);
    else if (this.role === 'guest') this._sendToHost(msg);
  }

  triggerPrankAd(adId, durationSec = 15) {
    if (!this.isOwner) return;
    const msg = { type: 'prank_ad', adId, durationSec };
    if (this.role === 'host') { this._broadcast(msg); this.cb.onPrankAd?.(msg); }
    else if (this.role === 'guest') this._sendToHost({ type: 'owner_prank_ad', adId, durationSec });
    else this.cb.onPrankAd?.(msg);
  }

  cancelPrankAd() {
    if (!this.isOwner) return;
    if (this.role === 'host') { this._broadcast({ type: 'prank_ad_stop' }); this.cb.onPrankAdStop?.(); }
    else if (this.role === 'guest') this._sendToHost({ type: 'owner_prank_ad_stop' });
    else this.cb.onPrankAdStop?.();
  }

  // ---- LIVE BROWSER REMOTE CONTROL (HYPERBEAM MODE) ----
  sendBrowserRemoteInput(inputPayload) {
    if (!this.hasRemote() || !inputPayload) return;
    const msg = { type: 'browser_remote_input', ...inputPayload, senderId: this.selfId };
    if (this.role === 'host') {
      if (this.activeBrowserHostId && this.activeBrowserHostId !== this.selfId) {
        const conn = this.connections.get(this.activeBrowserHostId);
        if (conn?.open) { try { conn.send(msg); } catch {} }
      }
    } else if (this.role === 'guest') {
      this._sendToHost(msg);
    }
  }

  sendBrowserRemoteNav(navPayload) {
    if (!this.hasRemote() || !navPayload) return;
    const msg = { type: 'browser_remote_nav', ...navPayload, senderId: this.selfId };
    if (this.role === 'host') {
      if (this.activeBrowserHostId && this.activeBrowserHostId !== this.selfId) {
        const conn = this.connections.get(this.activeBrowserHostId);
        if (conn?.open) { try { conn.send(msg); } catch {} }
      }
    } else if (this.role === 'guest') {
      this._sendToHost(msg);
    }
  }

  // ---- P2P 1080p HIGH-BITRATE SCREEN / LIVE BROWSER MIRROR ----
  startScreenShare(stream, meta = {}) {
    this.stopScreenShare(true);
    this.localScreenStream = stream;
    this.localScreenMeta = { isBrowserMirror: !!meta.isBrowserMirror, url: meta.url || '' };
    if (meta.isBrowserMirror) this.activeBrowserHostId = this.selfId;

    const vTrack = stream.getVideoTracks?.()[0];
    if (vTrack && 'contentHint' in vTrack) {
      try { vTrack.contentHint = 'motion'; } catch {}
    }

    const targets = this.getMembersArray().filter((m) => m.id && m.id !== this.selfId);
    targets.forEach((m) => this._callPeerWithScreen(m.id));
    const notice = {
      type: 'screen_share_state',
      active: true,
      sharerId: this.selfId,
      sharerName: this.nickname,
      isBrowserMirror: !!meta.isBrowserMirror,
      url: meta.url || '',
    };
    if (this.role === 'host') this._broadcast(notice);
    else if (this.role === 'guest') this._sendToHost(notice);
  }

  stopScreenShare(silent = false) {
    this.mediaCalls.forEach((c) => { try { c.close(); } catch {} });
    this.mediaCalls.clear();
    if (this.localScreenStream) {
      const wasMirror = !!this.localScreenMeta?.isBrowserMirror;
      this.localScreenStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      this.localScreenStream = null;
      this.localScreenMeta = null;
      if (this.activeBrowserHostId === this.selfId) this.activeBrowserHostId = null;
      if (!silent) {
        const notice = { type: 'screen_share_state', active: false, sharerId: this.selfId, isBrowserMirror: wasMirror };
        if (this.role === 'host') this._broadcast(notice);
        else if (this.role === 'guest') this._sendToHost(notice);
      }
    }
  }

  _boostCallBitrate(call) {
    const pc = call?.peerConnection;
    if (!pc) return;
    const apply = () => {
      try {
        pc.getSenders().forEach((sender) => {
          if (sender.track?.kind !== 'video') return;
          const params = sender.getParameters();
          if (!params.encodings || !params.encodings.length) params.encodings = [{}];
          params.encodings[0].maxBitrate = 4500000; // 4.5 Mbps crisp 1080p!
          params.encodings[0].maxFramerate = 60;
          params.degradationPreference = 'maintain-resolution';
          sender.setParameters(params).catch(() => {});
        });
      } catch {}
    };
    setTimeout(apply, 600);
    setTimeout(apply, 2200);
  }

  _callPeerWithScreen(peerId) {
    if (!this.peer || !this.localScreenStream || !peerId || peerId === this.selfId) return;
    if (this.mediaCalls.has(peerId)) return;
    try {
      const call = this.peer.call(peerId, this.localScreenStream, { metadata: this.localScreenMeta || {} });
      if (call) {
        this.mediaCalls.set(peerId, call);
        this._boostCallBitrate(call);
        call.on('close', () => this.mediaCalls.delete(peerId));
      }
    } catch {}
  }

  _handleIncomingCall(call) {
    try {
      call.answer();
      const meta = call.metadata || {};
      call.on('stream', (remoteStream) => this.cb.onRemoteScreenStream?.(remoteStream, call.peer, meta));
      call.on('close', () => this.cb.onRemoteScreenEnded?.(call.peer));
    } catch {}
  }

  requestFullSync() {
    if (this.role === 'guest') this._sendToHost({ type: 'request_sync' });
    else if (this.role === 'host') {
      const snap = this.cb.getHostSnapshot?.();
      if (snap) this._broadcast({ type: 'sync_pulse', ...snap, sentAt: this.getHostNow() });
    }
  }

  // ---- HEARTBEAT + PING WATCHDOG + CLOCK OFFSET ----
  _startHeartbeatLoop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.role === 'guest') {
        if (this.lastPongAt > 0 && Date.now() - this.lastPongAt > 14000) {
          // Dead zombie connection detected -> trigger clean reconnect!
          this.leaveRoom(true);
          this.cb.onRoomLeft?.();
          this._scheduleReconnect();
          return;
        }
        this._sendToHost({ type: 'ping', t0: Date.now() });
      }
      if (!this.hasRemote()) return;
      const snap = this.cb.getHostSnapshot?.();
      if (!snap || !snap.hasMedia) return;
      const sentAt = this.getHostNow();
      if (this.role === 'host' && this.connections.size > 0) {
        this._broadcast({ type: 'sync_pulse', isPlaying: snap.isPlaying, currentTime: snap.currentTime, playbackRate: snap.playbackRate, sentAt });
      } else if (this.role === 'guest') {
        this._sendToHost({ type: 'controller_sync_pulse', isPlaying: snap.isPlaying, currentTime: snap.currentTime, playbackRate: snap.playbackRate, sentAt });
      }
    }, 2800);
  }

  // ---- HOST INTERNAL ----
  _handleIncomingGuest(conn) {
    conn.on('data', (msg) => this._handleMessageFromGuest(conn, msg));
    conn.on('close', () => {
      this.connections.delete(conn.peer);
      this.members.delete(conn.peer);
      this.cb.onRemoteScreenEnded?.(conn.peer);
      if (this.controllerId === conn.peer || !this.members.has(this.controllerId)) {
        this.controllerId = this.selfId;
        this._broadcastRemoteState();
      }
      this._broadcastMembers();
      this.cb.onGuestBuffering?.(this.getMembersArray());
    });
  }

  async _handleMessageFromGuest(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'hello': {
        // Deduplicate ghost sessions with the exact same profileId (e.g. fast reload / reconnect)
        if (msg.profileId) {
          for (const [existingPeerId, existingMember] of this.members.entries()) {
            if (existingPeerId !== this.selfId && existingPeerId !== conn.peer && existingMember.profileId === msg.profileId) {
              const staleConn = this.connections.get(existingPeerId);
              this.connections.delete(existingPeerId);
              this.members.delete(existingPeerId);
              if (staleConn) { try { staleConn.close(); } catch {} }
            }
          }
        }
        this.connections.set(conn.peer, conn);
        const member = {
          id: conn.peer,
          profileId: msg.profileId || '',
          name: (msg.name || 'Misafir').slice(0, 28),
          bio: (msg.bio || '').slice(0, 80),
          color: msg.color || AVATAR_COLORS[0],
          avatarDataUrl: msg.avatarDataUrl || '',
          role: 'guest',
          buffering: false,
          hasLocalEngine: !!msg.hasLocalEngine,
          isOwner: !!msg.isOwner,
          rttMs: 0,
          driftMs: 0,
        };
        this.members.set(conn.peer, member);
        this._broadcastMembers();
        if (this.localScreenStream) this._callPeerWithScreen(conn.peer);
        const snap = this.cb.getHostSnapshot?.() || {};
        conn.send({
          type: 'welcome',
          hostTunnelUrl: this.hostTunnelUrl,
          controllerId: this.controllerId,
          remoteLocked: this.remoteLocked,
          autoPauseBuffer: this.autoPauseBuffer,
          members: this.getMembersArray(),
          queue: this.queue,
          snapshot: snap,
          hostNow: Date.now(),
        });
        break;
      }
      case 'ping':
        conn.send({ type: 'pong', t0: msg.t0, hostNow: Date.now() });
        break;
      case 'take_remote': {
        if (this.remoteLocked) {
          conn.send({ type: 'remote_denied', reason: 'Kumanda şu an kilitli.' });
        } else {
          this.controllerId = conn.peer;
          this._broadcastRemoteState();
        }
        break;
      }
      case 'request_streams': {
        try {
          const result = await this.cb.onHostFetchStreams?.(msg.mediaType, msg.videoId);
          conn.send({ type: 'streams_response', reqId: msg.reqId, streams: (result?.streams || []).slice(0, 45) });
        } catch (err) {
          conn.send({ type: 'streams_response', reqId: msg.reqId, error: err?.message || 'Kaynak alınamadı' });
        }
        break;
      }
      case 'member_update': {
        const m = this.members.get(conn.peer);
        if (m) {
          if (msg.name) m.name = String(msg.name).slice(0, 28);
          if (msg.bio !== undefined) m.bio = String(msg.bio).slice(0, 80);
          if (msg.color) m.color = msg.color;
          if (msg.avatarDataUrl !== undefined) m.avatarDataUrl = msg.avatarDataUrl;
          if (msg.hasLocalEngine !== undefined) m.hasLocalEngine = !!msg.hasLocalEngine;
          this._broadcastMembers();
        }
        break;
      }
      case 'buffering': {
        const m = this.members.get(conn.peer);
        if (m && m.buffering !== !!msg.buffering) {
          m.buffering = !!msg.buffering;
          this._broadcastMembers();
          this.cb.onGuestBuffering?.(this.getMembersArray());
        }
        break;
      }
      case 'chat': {
        const sender = this.members.get(conn.peer);
        const out = { ...msg, author: sender?.name || msg.author, color: sender?.color || msg.color, avatarDataUrl: sender?.avatarDataUrl || msg.avatarDataUrl || '', self: false };
        this.cb.onChatMessage?.(out);
        this._broadcast(out, conn.peer);
        break;
      }
      case 'reaction':
        this.cb.onReaction?.({ ...msg, senderId: conn.peer });
        this._broadcast({ ...msg, senderId: conn.peer }, conn.peer);
        break;
      case 'tung_rain': {
        const sender = this.members.get(conn.peer);
        const out = { ...msg, author: sender?.name || msg.author, color: sender?.color || msg.color };
        this.cb.onTungRain?.(out);
        this._broadcast(out, conn.peer);
        break;
      }
      case 'owner_prank_ad': {
        const sender = this.members.get(conn.peer);
        if (!sender?.isOwner) break; // Reject forged prank ads from non-owners
        const out = { type: 'prank_ad', adId: msg.adId, durationSec: msg.durationSec || 15 };
        this.cb.onPrankAd?.(out);
        this._broadcast(out);
        break;
      }
      case 'owner_prank_ad_stop': {
        const sender = this.members.get(conn.peer);
        if (!sender?.isOwner) break;
        this.cb.onPrankAdStop?.();
        this._broadcast({ type: 'prank_ad_stop' });
        break;
      }
      case 'queue_add':
        if (msg.item && msg.item.media) {
          this.queue.push(msg.item);
          this._broadcastQueue();
        }
        break;
      case 'queue_remove':
        if (msg.qId) {
          this.queue = this.queue.filter((x) => x.qId !== msg.qId);
          this._broadcastQueue();
        }
        break;
      case 'screen_share_state':
        if (msg.active && msg.isBrowserMirror) this.activeBrowserHostId = msg.sharerId;
        else if (!msg.active && this.activeBrowserHostId === msg.sharerId) this.activeBrowserHostId = null;
        this._broadcast(msg, conn.peer);
        this.cb.onRemoteScreenMeta?.(msg);
        if (!msg.active) this.cb.onRemoteScreenEnded?.(msg.sharerId);
        break;
      case 'browser_remote_input':
      case 'browser_remote_nav':
        if (this.controllerId === conn.peer) {
          if (this.activeBrowserHostId === this.selfId) {
            if (msg.type === 'browser_remote_input') this.cb.onLocalBrowserRemoteInput?.(msg);
            else this.cb.onLocalBrowserRemoteNav?.(msg);
          } else if (this.activeBrowserHostId) {
            const targetConn = this.connections.get(this.activeBrowserHostId);
            if (targetConn?.open) { try { targetConn.send(msg); } catch {} }
          }
        }
        break;
      case 'controller_playback':
      case 'controller_sync_pulse':
        if (this.controllerId === conn.peer) {
          const relayType = msg.type === 'controller_playback' ? 'playback_state' : 'sync_pulse';
          const out = { type: relayType, isPlaying: msg.isPlaying, currentTime: msg.currentTime, playbackRate: msg.playbackRate, action: msg.action, sentAt: msg.sentAt || Date.now() };
          this.cb.onRemotePlaybackState?.(out, 0, 0);
          this._broadcast(out, conn.peer);
        }
        break;
      case 'request_load_media':
        if (!msg.media) break;
        // Atomically grant Kumanda if unlocked so guest media selection NEVER gets dropped!
        if (this.controllerId !== conn.peer) {
          if (this.remoteLocked) {
            conn.send({ type: 'remote_denied', reason: 'Kumanda şu an kilitli.' });
            break;
          }
          this.controllerId = conn.peer;
          this._broadcastRemoteState();
        }
        this._broadcast({ type: 'load_media', media: msg.media, hostTunnelUrl: this.hostTunnelUrl, sentAt: Date.now() }, conn.peer);
        this.cb.onRemoteLoadMedia?.(msg.media, this.hostTunnelUrl, null);
        break;
      case 'request_subtitle_update':
        if (this.controllerId === conn.peer) {
          this.cb.onRemoteSubtitle?.(msg.subtitle);
          this._broadcast({ type: 'subtitle_update', subtitle: msg.subtitle }, conn.peer);
        }
        break;
      case 'controller_browser_url':
        if (!msg.url) break;
        if (this.controllerId !== conn.peer) {
          if (this.remoteLocked) {
            conn.send({ type: 'remote_denied', reason: 'Kumanda şu an kilitli.' });
            break;
          }
          this.controllerId = conn.peer;
          this._broadcastRemoteState();
        }
        this.cb.onRemoteBrowserUrl?.(msg.url, !!msg.forceSync);
        this._broadcast({ type: 'browser_url', url: msg.url, forceSync: !!msg.forceSync, senderId: conn.peer }, conn.peer);
        break;
      case 'controller_browser_iframe':
        if (this.controllerId === conn.peer && msg.src) {
          this.cb.onRemoteBrowserIframe?.(msg.src);
          this._broadcast({ type: 'browser_iframe', src: msg.src, senderId: conn.peer }, conn.peer);
        }
        break;
      case 'controller_browser_close':
        if (this.controllerId === conn.peer) {
          this.cb.onRemoteBrowserClose?.();
          this._broadcast({ type: 'browser_close', senderId: conn.peer }, conn.peer);
        }
        break;
      case 'controller_browser_video':
        if (this.controllerId === conn.peer) {
          const out = { type: 'browser_video', action: msg.action, time: msg.time, playing: !!msg.playing, senderId: conn.peer };
          this.cb.onRemoteBrowserVideo?.(out);
          this._broadcast(out, conn.peer);
        }
        break;
      case 'request_sync': {
        const snap = this.cb.getHostSnapshot?.();
        if (snap) conn.send({ type: 'sync_pulse', ...snap, sentAt: Date.now() });
        break;
      }
    }
  }

  _broadcastRemoteState() {
    const payload = { type: 'remote_state', controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer };
    this.cb.onRemoteChange?.(payload);
    this._broadcast(payload);
  }

  _broadcastMembers() {
    const list = this.getMembersArray();
    this.cb.onMembersChange?.(list);
    this._broadcast({ type: 'members', members: list });
  }

  _broadcast(msg, excludePeerId = null) {
    this.connections.forEach((conn, peerId) => {
      if (peerId === excludePeerId) return;
      if (conn.open) { try { conn.send(msg); } catch {} }
    });
  }

  // ---- GUEST INTERNAL ----
  _sendToHost(msg) {
    if (this.hostConn && this.hostConn.open) { try { this.hostConn.send(msg); } catch {} }
  }

  _handleMessageFromHost(msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'pong': {
        const now = Date.now();
        this.lastPongAt = now;
        this.rttMs = Math.max(0, now - msg.t0);
        if (typeof msg.hostNow === 'number') {
          const sampleOffset = msg.hostNow - (msg.t0 + this.rttMs / 2);
          this.clockOffsetMs = this.hasClockSample
            ? Math.round(this.clockOffsetMs * 0.75 + sampleOffset * 0.25)
            : Math.round(sampleOffset);
          this.hasClockSample = true;
        }
        this.cb.onTelemetryUpdate?.({ rttMs: this.rttMs, clockOffsetMs: this.clockOffsetMs });
        break;
      }
      case 'welcome':
        this.lastPongAt = Date.now();
        if (typeof msg.hostNow === 'number') {
          this.clockOffsetMs = Math.round(msg.hostNow - Date.now());
          this.hasClockSample = true;
        }
        this.hostTunnelUrl = msg.hostTunnelUrl || '';
        this.controllerId = msg.controllerId || null;
        this.remoteLocked = !!msg.remoteLocked;
        this.autoPauseBuffer = !!msg.autoPauseBuffer;
        this.queue = Array.isArray(msg.queue) ? msg.queue : [];
        this.members.clear();
        (msg.members || []).forEach((m) => this.members.set(m.id, m));
        this.cb.onMembersChange?.(this.getMembersArray());
        this.cb.onQueueChange?.(this.queue);
        this.cb.onRemoteChange?.({ controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer });
        this.cb.onTunnelUpdate?.(this.hostTunnelUrl);
        if (msg.snapshot?.media) this.cb.onRemoteLoadMedia?.(msg.snapshot.media, this.hostTunnelUrl, msg.snapshot);
        if (msg.snapshot?.subtitle) this.cb.onRemoteSubtitle?.(msg.snapshot.subtitle);
        if (msg.snapshot?.browserUrl) this.cb.onRemoteBrowserUrl?.(msg.snapshot.browserUrl, true);
        if (msg.snapshot?.browserIframe) this.cb.onRemoteBrowserIframe?.(msg.snapshot.browserIframe);
        break;
      case 'remote_state':
        this.controllerId = msg.controllerId;
        this.remoteLocked = !!msg.remoteLocked;
        this.autoPauseBuffer = !!msg.autoPauseBuffer;
        this._resolveRemoteWaiters(this.controllerId === this.selfId);
        this.cb.onRemoteChange?.(msg);
        break;
      case 'remote_denied':
        this._resolveRemoteWaiters(false);
        this.cb.onRemoteDenied?.(msg.reason || 'Kumanda alınamadı.');
        break;
      case 'queue_update':
        this.queue = Array.isArray(msg.queue) ? msg.queue : [];
        this.cb.onQueueChange?.(this.queue);
        break;
      case 'streams_response': {
        const pending = this._pendingStreamRequests.get(msg.reqId);
        if (pending) {
          clearTimeout(pending.timer);
          this._pendingStreamRequests.delete(msg.reqId);
          if (msg.error) pending.reject(new Error(msg.error));
          else pending.resolve({ streams: msg.streams || [], noAddons: false });
        }
        break;
      }
      case 'tunnel_update':
        this.hostTunnelUrl = msg.hostTunnelUrl || '';
        this.cb.onTunnelUpdate?.(this.hostTunnelUrl);
        break;
      case 'members':
        this.members.clear();
        (msg.members || []).forEach((m) => this.members.set(m.id, m));
        this.cb.onMembersChange?.(this.getMembersArray());
        // If we are currently streaming our live browser/screen, automatically call any newly joined friend!
        if (this.localScreenStream) {
          this.getMembersArray().forEach((m) => {
            if (m.id && m.id !== this.selfId && !this.mediaCalls.has(m.id)) {
              this._callPeerWithScreen(m.id);
            }
          });
        }
        break;
      case 'load_media':
        if (msg.hostTunnelUrl !== undefined) { this.hostTunnelUrl = msg.hostTunnelUrl || ''; this.cb.onTunnelUpdate?.(this.hostTunnelUrl); }
        this.cb.onRemoteLoadMedia?.(msg.media, this.hostTunnelUrl, null);
        break;
      case 'playback_state':
      case 'sync_pulse':
        if (!this.hasRemote()) this.cb.onRemotePlaybackState?.(msg, this.rttMs / 2, this.clockOffsetMs);
        break;
      case 'subtitle_update':
        this.cb.onRemoteSubtitle?.(msg.subtitle);
        break;
      case 'chat':
        this.cb.onChatMessage?.({ ...msg, self: false });
        break;
      case 'reaction':
        this.cb.onReaction?.(msg);
        break;
      case 'tung_rain':
        this.cb.onTungRain?.(msg);
        break;
      case 'prank_ad':
        this.cb.onPrankAd?.(msg);
        break;
      case 'prank_ad_stop':
        this.cb.onPrankAdStop?.();
        break;
      case 'screen_share_state':
        if (msg.active && msg.isBrowserMirror) this.activeBrowserHostId = msg.sharerId;
        else if (!msg.active && this.activeBrowserHostId === msg.sharerId) this.activeBrowserHostId = null;
        this.cb.onRemoteScreenMeta?.(msg);
        if (!msg.active) this.cb.onRemoteScreenEnded?.(msg.sharerId);
        break;
      case 'browser_remote_input':
        this.cb.onLocalBrowserRemoteInput?.(msg);
        break;
      case 'browser_remote_nav':
        this.cb.onLocalBrowserRemoteNav?.(msg);
        break;
      case 'browser_url':
        if ((!this.hasRemote() || msg.forceSync) && msg.url) this.cb.onRemoteBrowserUrl?.(msg.url, !!msg.forceSync);
        break;
      case 'browser_iframe':
        if (!this.hasRemote() && msg.src) this.cb.onRemoteBrowserIframe?.(msg.src);
        break;
      case 'browser_close':
        if (!this.hasRemote()) this.cb.onRemoteBrowserClose?.();
        break;
      case 'browser_video':
        if (!this.hasRemote()) this.cb.onRemoteBrowserVideo?.(msg);
        break;
    }
  }
}
