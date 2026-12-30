// ManiFlix Zero-Backend WebRTC P2P Room Engine (PeerJS Star Topology)
// Fixed Kumanda authority: ONLY the current controllerId emits sync pulses (zero host/guest fighting!),
// deduplicated media loads, clean auto-host election, and owner-only broadcast ads.

const PEER_PREFIX = 'maniflix-wp-v1-';
export const MAIN_ROOM_CODE = 'MANI-EKIP';
const ICE_SERVERS = [
  { urls: 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
  { urls: 'stun:stun.cloudflare.com:3478' },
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
    this.selfId = null;
    this.nickname = '';
    this.bio = '';
    this.avatarColor = AVATAR_COLORS[Math.floor(Math.random() * AVATAR_COLORS.length)];
    this.avatarDataUrl = '';
    this.avatarUrl = '';
    this.connections = new Map();
    this.hostConn = null;
    this.members = new Map();
    this.rttMs = 0;
    this.heartbeatTimer = null;
    this.autoReconnectTimer = null;

    this.controllerId = null;
    this.remoteLocked = false;
    this.autoPauseBuffer = true;
    this.hostTunnelUrl = '';
    this.localEngineOnline = false;
    this.isOwner = false;

    this._pendingStreamRequests = new Map();
    this.localScreenStream = null;
    this.mediaCalls = new Map(); // peerId -> MediaConnection
  }

  setOwner(flag) {
    this.isOwner = !!flag;
  }

  setProfile(profile) {
    if (!profile) return;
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

  setLocalEngineStatus(online) {
    this.localEngineOnline = !!online;
    if (this.selfId && this.members.has(this.selfId)) {
      this.members.get(this.selfId).hasLocalEngine = this.localEngineOnline;
      if (this.role === 'host') this._broadcastMembers();
      else if (this.role === 'guest') this._sendToHost({ type: 'member_update', hasLocalEngine: this.localEngineOnline });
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
      this._broadcastRemoteState(`${this.nickname} kumandayı aldı.`);
      return true;
    }
    if (this.remoteLocked) {
      this.cb.onRemoteDenied?.('Kumanda kilitli.');
      return false;
    }
    this._sendToHost({ type: 'take_remote' });
    return true;
  }

  giveRemoteTo(targetPeerId) {
    if (this.role !== 'host' || !this.members.has(targetPeerId)) return;
    this.controllerId = targetPeerId;
    const target = this.members.get(targetPeerId);
    this._broadcastRemoteState(`Kumanda ${target.name} kullanıcısına geçti.`);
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

  async joinOrHostMainRoom(code = MAIN_ROOM_CODE) {
    const roomCode = normalizeRoomCode(code) || MAIN_ROOM_CODE;
    try {
      return await this.createRoom(roomCode);
    } catch (err) {
      if (/dolu|unavailable/i.test(err?.message || '')) {
        return await this.joinRoom(roomCode);
      }
      throw err;
    }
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
        this.members.clear();
        this.members.set(id, {
          id,
          name: this.nickname || 'Misafir',
          bio: this.bio,
          color: this.avatarColor,
          avatarDataUrl: this.avatarDataUrl,
          role: 'host',
          buffering: false,
          hasLocalEngine: this.localEngineOnline,
        });

        peer.on('connection', (conn) => this._handleIncomingGuest(conn));
        peer.on('call', (call) => this._handleIncomingCall(call));
        this._startHeartbeatLoop();
        this.cb.onRoomJoined?.({ role: 'host', roomCode });
        this.cb.onRemoteChange?.({ controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer });
        this.cb.onMembersChange?.(this.getMembersArray());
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
      }, 12000);

      peer.on('open', (id) => {
        this.selfId = id;
        peer.on('call', (call) => this._handleIncomingCall(call));
        const conn = peer.connect(hostPeerId, { reliable: true });
        this.hostConn = conn;

        conn.on('open', () => {
          clearTimeout(timeout);
          if (settled) return;
          settled = true;
          this.role = 'guest';
          this.roomCode = roomCode;
          conn.send({
            type: 'hello',
            name: this.nickname || 'Misafir',
            bio: this.bio,
            color: this.avatarColor,
            avatarDataUrl: this.avatarDataUrl,
            hasLocalEngine: this.localEngineOnline,
          });
          this._startHeartbeatLoop();
          this.cb.onRoomJoined?.({ role: 'guest', roomCode });
          resolve({ role: 'guest', roomCode });
        });

        conn.on('data', (msg) => this._handleMessageFromHost(msg));
        conn.on('close', () => {
          this.leaveRoom(true);
          const jitter = 400 + Math.floor(Math.random() * 800);
          this.autoReconnectTimer = setTimeout(() => {
            this.joinOrHostMainRoom(MAIN_ROOM_CODE).catch(() => this.cb.onRoomLeft?.());
          }, jitter);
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
    this._pendingStreamRequests.forEach((p) => { clearTimeout(p.timer); p.reject(new Error('Bağlantı kapandı')); });
    this._pendingStreamRequests.clear();
    this.connections.forEach((c) => { try { c.close(); } catch {} });
    this.connections.clear();
    if (this.hostConn) { try { this.hostConn.close(); } catch {} this.hostConn = null; }
    if (this.peer) { try { this.peer.destroy(); } catch {} this.peer = null; }
    const wasInRoom = this.role !== 'solo';
    this.role = 'solo';
    this.roomCode = null;
    this.controllerId = null;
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
      this._broadcast({ type: 'load_media', media, hostTunnelUrl: this.hostTunnelUrl, sentAt: Date.now() });
    } else if (this.role === 'guest' && this.hasRemote()) {
      this._sendToHost({ type: 'request_load_media', media });
    }
    return media;
  }

  broadcastPlaybackState(state) {
    if (!this.hasRemote()) return;
    const payload = { type: 'playback_state', ...state, senderId: this.selfId, sentAt: Date.now() };
    if (this.role === 'host') this._broadcast(payload);
    else if (this.role === 'guest') this._sendToHost({ type: 'controller_playback', ...state, sentAt: Date.now() });
  }

  broadcastSubtitle(subPayload) {
    if (!this.hasRemote()) return;
    if (this.role === 'host') this._broadcast({ type: 'subtitle_update', subtitle: subPayload });
    else if (this.role === 'guest') this._sendToHost({ type: 'request_subtitle_update', subtitle: subPayload });
  }

  // ---- ISOLATED BUILT-IN GOOGLE BROWSER P2P SYNC ----
  broadcastBrowserUrl(url) {
    if (!this.hasRemote() || !url) return;
    if (this.role === 'host') this._broadcast({ type: 'browser_url', url, senderId: this.selfId });
    else if (this.role === 'guest') this._sendToHost({ type: 'controller_browser_url', url });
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
    if (this.selfId && this.members.has(this.selfId)) this.members.get(this.selfId).buffering = isBuffering;
    if (this.role === 'host') this._broadcastMembers();
    else if (this.role === 'guest') this._sendToHost({ type: 'buffering', buffering: isBuffering });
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

  // ---- P2P 1080p SCREEN / TAB SHARE (Google / any website / live stream!) ----
  startScreenShare(stream) {
    this.stopScreenShare(true);
    this.localScreenStream = stream;
    const targets = this.getMembersArray().filter((m) => m.id && m.id !== this.selfId);
    targets.forEach((m) => this._callPeerWithScreen(m.id));
    const notice = { type: 'screen_share_state', active: true, sharerId: this.selfId, sharerName: this.nickname };
    if (this.role === 'host') this._broadcast(notice);
    else if (this.role === 'guest') this._sendToHost(notice);
  }

  stopScreenShare(silent = false) {
    this.mediaCalls.forEach((c) => { try { c.close(); } catch {} });
    this.mediaCalls.clear();
    if (this.localScreenStream) {
      this.localScreenStream.getTracks().forEach((t) => { try { t.stop(); } catch {} });
      this.localScreenStream = null;
      if (!silent) {
        const notice = { type: 'screen_share_state', active: false, sharerId: this.selfId };
        if (this.role === 'host') this._broadcast(notice);
        else if (this.role === 'guest') this._sendToHost(notice);
      }
    }
  }

  _callPeerWithScreen(peerId) {
    if (!this.peer || !this.localScreenStream || !peerId || peerId === this.selfId) return;
    try {
      const call = this.peer.call(peerId, this.localScreenStream);
      if (call) {
        this.mediaCalls.set(peerId, call);
        call.on('close', () => this.mediaCalls.delete(peerId));
      }
    } catch {}
  }

  _handleIncomingCall(call) {
    try {
      call.answer();
      call.on('stream', (remoteStream) => {
        this.cb.onRemoteScreenStream?.(remoteStream, call.peer);
      });
      call.on('close', () => {
        this.cb.onRemoteScreenEnded?.(call.peer);
      });
    } catch {}
  }

  requestFullSync() {
    if (this.role === 'guest') this._sendToHost({ type: 'request_sync' });
    else if (this.role === 'host') {
      const snap = this.cb.getHostSnapshot?.();
      if (snap) this._broadcast({ type: 'sync_pulse', ...snap, sentAt: Date.now() });
    }
  }

  // ---- UNIFIED HEARTBEAT (ONLY current Kumanda holder emits sync_pulse!) ----
  _startHeartbeatLoop() {
    if (this.heartbeatTimer) clearInterval(this.heartbeatTimer);
    this.heartbeatTimer = setInterval(() => {
      if (this.role === 'guest') {
        this._sendToHost({ type: 'ping', t0: Date.now() });
      }
      // ONLY whoever holds the Kumanda broadcasts playback time!
      if (!this.hasRemote()) return;
      const snap = this.cb.getHostSnapshot?.();
      if (!snap || !snap.hasMedia) return;
      if (this.role === 'host' && this.connections.size > 0) {
        this._broadcast({ type: 'sync_pulse', isPlaying: snap.isPlaying, currentTime: snap.currentTime, playbackRate: snap.playbackRate, sentAt: Date.now() });
      } else if (this.role === 'guest') {
        this._sendToHost({ type: 'controller_sync_pulse', isPlaying: snap.isPlaying, currentTime: snap.currentTime, playbackRate: snap.playbackRate, sentAt: Date.now() });
      }
    }, 2800);
  }

  // ---- HOST INTERNAL ----
  _handleIncomingGuest(conn) {
    conn.on('data', (msg) => this._handleMessageFromGuest(conn, msg));
    conn.on('close', () => {
      const member = this.members.get(conn.peer);
      this.connections.delete(conn.peer);
      this.members.delete(conn.peer);
      if (this.controllerId === conn.peer || !this.members.has(this.controllerId)) {
        this.controllerId = this.selfId;
        this._broadcastRemoteState(`Kumanda ${this.nickname} kullanıcısına geçti.`);
      }
      if (member) this.cb.onSystemMessage?.(`${member.name} ayrıldı.`);
      this._broadcastMembers();
    });
  }

  async _handleMessageFromGuest(conn, msg) {
    if (!msg || typeof msg !== 'object') return;
    switch (msg.type) {
      case 'hello': {
        this.connections.set(conn.peer, conn);
        const member = {
          id: conn.peer,
          name: (msg.name || 'Misafir').slice(0, 28),
          bio: (msg.bio || '').slice(0, 80),
          color: msg.color || AVATAR_COLORS[0],
          avatarDataUrl: msg.avatarDataUrl || '',
          role: 'guest',
          buffering: false,
          hasLocalEngine: !!msg.hasLocalEngine,
        };
        this.members.set(conn.peer, member);
        this.cb.onSystemMessage?.(`${member.name} katıldı.`);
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
          snapshot: snap,
          sentAt: Date.now(),
        });
        break;
      }
      case 'ping':
        conn.send({ type: 'pong', t0: msg.t0 });
        break;
      case 'take_remote': {
        if (this.remoteLocked) {
          conn.send({ type: 'remote_denied', reason: 'Kumanda şu an kilitli.' });
        } else {
          this.controllerId = conn.peer;
          const m = this.members.get(conn.peer);
          this._broadcastRemoteState(`${m?.name || 'Misafir'} kumandayı aldı.`);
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
        if (m) {
          m.buffering = !!msg.buffering;
          this._broadcastMembers();
          this.cb.onGuestBuffering?.(m, !!msg.buffering);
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
        const out = { type: 'prank_ad', adId: msg.adId, durationSec: msg.durationSec || 15 };
        this.cb.onPrankAd?.(out);
        this._broadcast(out);
        break;
      }
      case 'owner_prank_ad_stop':
        this.cb.onPrankAdStop?.();
        this._broadcast({ type: 'prank_ad_stop' });
        break;
      case 'screen_share_state':
        this._broadcast(msg, conn.peer);
        if (!msg.active) this.cb.onRemoteScreenEnded?.(msg.sharerId);
        break;
      case 'controller_playback':
      case 'controller_sync_pulse':
        if (this.controllerId === conn.peer) {
          const relayType = msg.type === 'controller_playback' ? 'playback_state' : 'sync_pulse';
          const out = { type: relayType, isPlaying: msg.isPlaying, currentTime: msg.currentTime, playbackRate: msg.playbackRate, action: msg.action, sentAt: msg.sentAt || Date.now() };
          this.cb.onRemotePlaybackState?.(out, 0);
          this._broadcast(out, conn.peer);
        }
        break;
      case 'request_load_media':
        if (this.controllerId === conn.peer && msg.media) {
          const m = this.members.get(conn.peer);
          this.cb.onSystemMessage?.(`${m?.name || 'Misafir'} açtı: ${msg.media.title || 'Yayın'}`);
          // Relay to all other guests AND load on Host (sender already loading or gets same loadId)
          this._broadcast({ type: 'load_media', media: msg.media, hostTunnelUrl: this.hostTunnelUrl, sentAt: Date.now() }, conn.peer);
          this.cb.onRemoteLoadMedia?.(msg.media, this.hostTunnelUrl, null);
        }
        break;
      case 'request_subtitle_update':
        if (this.controllerId === conn.peer) {
          this.cb.onRemoteSubtitle?.(msg.subtitle);
          this._broadcast({ type: 'subtitle_update', subtitle: msg.subtitle }, conn.peer);
        }
        break;
      case 'controller_browser_url':
        if (this.controllerId === conn.peer && msg.url) {
          this.cb.onRemoteBrowserUrl?.(msg.url);
          this._broadcast({ type: 'browser_url', url: msg.url, senderId: conn.peer }, conn.peer);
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

  _broadcastRemoteState(notice = '') {
    const payload = { type: 'remote_state', controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer, notice };
    this.cb.onRemoteChange?.(payload);
    if (notice) this.cb.onSystemMessage?.(notice);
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
      case 'pong':
        this.rttMs = Math.max(0, Date.now() - msg.t0);
        break;
      case 'welcome':
        this.hostTunnelUrl = msg.hostTunnelUrl || '';
        this.controllerId = msg.controllerId || null;
        this.remoteLocked = !!msg.remoteLocked;
        this.autoPauseBuffer = !!msg.autoPauseBuffer;
        this.members.clear();
        (msg.members || []).forEach((m) => this.members.set(m.id, m));
        this.cb.onMembersChange?.(this.getMembersArray());
        this.cb.onRemoteChange?.({ controllerId: this.controllerId, remoteLocked: this.remoteLocked, autoPauseBuffer: this.autoPauseBuffer });
        this.cb.onTunnelUpdate?.(this.hostTunnelUrl);
        if (msg.snapshot?.media) this.cb.onRemoteLoadMedia?.(msg.snapshot.media, this.hostTunnelUrl, msg.snapshot);
        if (msg.snapshot?.subtitle) this.cb.onRemoteSubtitle?.(msg.snapshot.subtitle);
        if (msg.snapshot?.browserUrl) this.cb.onRemoteBrowserUrl?.(msg.snapshot.browserUrl);
        break;
      case 'remote_state':
        this.controllerId = msg.controllerId;
        this.remoteLocked = !!msg.remoteLocked;
        this.autoPauseBuffer = !!msg.autoPauseBuffer;
        this.cb.onRemoteChange?.(msg);
        if (msg.notice) this.cb.onSystemMessage?.(msg.notice);
        break;
      case 'remote_denied':
        this.cb.onRemoteDenied?.(msg.reason || 'Kumanda alınamadı.');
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
        break;
      case 'load_media':
        if (msg.hostTunnelUrl !== undefined) { this.hostTunnelUrl = msg.hostTunnelUrl || ''; this.cb.onTunnelUpdate?.(this.hostTunnelUrl); }
        this.cb.onRemoteLoadMedia?.(msg.media, this.hostTunnelUrl, null);
        break;
      case 'playback_state':
      case 'sync_pulse':
        if (!this.hasRemote()) this.cb.onRemotePlaybackState?.(msg, this.rttMs / 2);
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
        if (!msg.active) this.cb.onRemoteScreenEnded?.(msg.sharerId);
        break;
      case 'browser_url':
        if (!this.hasRemote() && msg.url) this.cb.onRemoteBrowserUrl?.(msg.url);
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
