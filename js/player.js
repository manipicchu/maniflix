// ManiFlix Cinema Player: hls.js + Automatic Direct Fallback + YouTube Sync Player + Local File + Subtitles
// Fixed: NTP clock-skew compensation, nominalPlaybackRate separation (never leaks 1.04x drift rate!),
// monotonic loadSeq guard against orphan YouTube players, clean subtitle reset, and onMediaEnded for Watch Queue.

let ytApiPromise = null;
function loadYouTubeIframeApi() {
  if (window.YT && window.YT.Player) return Promise.resolve(window.YT);
  if (ytApiPromise) return ytApiPromise;
  ytApiPromise = new Promise((resolve) => {
    const prev = window.onYouTubeIframeAPIReady;
    window.onYouTubeIframeAPIReady = () => {
      prev?.();
      resolve(window.YT);
    };
    const tag = document.createElement('script');
    tag.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(tag);
  });
  return ytApiPromise;
}

export class CinemaPlayer {
  constructor(videoEl, ytContainerEl, subtitleOverlayEl, callbacks = {}) {
    this.video = videoEl;
    this.ytContainer = ytContainerEl;
    this.subOverlay = subtitleOverlayEl;
    this.cb = callbacks;
    this.hls = null;
    this.ytPlayer = null;
    this.ytTimer = null;
    this.activeEngine = 'video'; // 'video' | 'youtube'
    this.currentMedia = null;
    this.currentPlayback = null;
    this.nominalRate = 1; // User's true chosen speed (never polluted by 0.97x-1.03x drift catch-up!)
    this.isApplyingRemote = false;
    this.remoteGuardTimer = null;
    this.triedDirectFallback = false;
    this.mediaErrorRecoveries = 0;
    this.loadSeq = 0;
    this.lastDriftMs = 0;

    this.subCues = [];
    this.subOffsetMs = 0;
    this.subSizePct = 100;
    this.activeSubtitleMeta = null;

    this._bindVideoEvents();
  }

  _bindVideoEvents() {
    this.video.addEventListener('timeupdate', () => {
      if (this.activeEngine !== 'video') return;
      this._renderSubtitleCue();
      this.cb.onTimeUpdate?.(this.video.currentTime, this.video.duration || 0);
    });
    this.video.addEventListener('play', () => {
      if (this.activeEngine !== 'video') return;
      this.cb.onPlayStateChange?.(true);
      if (!this.isApplyingRemote) this.cb.onUserAction?.('play', this.getState());
    });
    this.video.addEventListener('pause', () => {
      if (this.activeEngine !== 'video') return;
      this.cb.onPlayStateChange?.(false);
      if (!this.isApplyingRemote) this.cb.onUserAction?.('pause', this.getState());
    });
    this.video.addEventListener('seeked', () => {
      if (this.activeEngine !== 'video') return;
      this._renderSubtitleCue();
      if (this.isApplyingRemote) return;
      this.cb.onUserAction?.('seek', this.getState());
    });
    this.video.addEventListener('ended', () => {
      if (this.activeEngine === 'video' && !this.isApplyingRemote) {
        this.cb.onMediaEnded?.();
      }
    });
    this.video.addEventListener('waiting', () => {
      if (this.activeEngine === 'video') this.cb.onBufferingChange?.(true, 'Yükleniyor...');
    });
    this.video.addEventListener('playing', () => {
      if (this.activeEngine === 'video') this.cb.onBufferingChange?.(false);
    });
    this.video.addEventListener('canplay', () => {
      if (this.activeEngine === 'video') this.cb.onBufferingChange?.(false);
    });
    this.video.addEventListener('error', () => {
      if (this.activeEngine !== 'video') return;
      if (!this.video.getAttribute('src') && !this.hls) return;
      this.cb.onError?.('Video oynatılamadı. Başka bir kaynak veya Direkt mod dene.');
    });
  }

  isPaused() {
    if (this.activeEngine === 'youtube' && this.ytPlayer?.getPlayerState) {
      return this.ytPlayer.getPlayerState() !== 1;
    }
    return this.video.paused || this.video.ended;
  }

  getState() {
    if (this.activeEngine === 'youtube' && this.ytPlayer?.getCurrentTime) {
      const st = this.ytPlayer.getPlayerState?.();
      return {
        isPlaying: st === 1 || st === 3,
        currentTime: Number(this.ytPlayer.getCurrentTime() || 0),
        playbackRate: this.nominalRate,
      };
    }
    return {
      isPlaying: !this.video.paused && !this.video.ended,
      currentTime: Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0,
      playbackRate: this.nominalRate,
    };
  }

  destroyHls() {
    if (this.hls) { try { this.hls.destroy(); } catch {} this.hls = null; }
  }

  destroyYouTube() {
    if (this.ytTimer) { clearInterval(this.ytTimer); this.ytTimer = null; }
    if (this.ytPlayer) { try { this.ytPlayer.destroy(); } catch {} this.ytPlayer = null; }
    this.ytContainer.innerHTML = '';
    this.ytContainer.classList.add('hidden');
  }

  async loadPlayback(playbackInfo, media, startState = null) {
    const seq = ++this.loadSeq;
    this.destroyHls();
    this.destroyYouTube();
    this.clearSubtitles();
    this.currentPlayback = playbackInfo;
    this.currentMedia = media;
    this.triedDirectFallback = false;
    this.mediaErrorRecoveries = 0;
    this.nominalRate = startState?.playbackRate || 1;
    this.cb.onAudioTracks?.([]);

    // ---- YOUTUBE ENGINE ----
    if (playbackInfo.isYouTube) {
      this.activeEngine = 'youtube';
      this.video.pause();
      this.video.removeAttribute('src');
      this.video.classList.add('hidden');
      this.ytContainer.classList.remove('hidden');
      this.cb.onBufferingChange?.(true, 'YouTube açılıyor...');

      const YT = await loadYouTubeIframeApi();
      if (seq !== this.loadSeq) return; // Guard against orphan YouTube player!

      const mount = document.createElement('div');
      mount.id = 'ytMountInner';
      this.ytContainer.innerHTML = '';
      this.ytContainer.appendChild(mount);

      this.ytPlayer = new YT.Player(mount, {
        videoId: playbackInfo.youtubeId,
        width: '100%',
        height: '100%',
        playerVars: { autoplay: 1, controls: 0, rel: 0, modestbranding: 1, playsinline: 1 },
        events: {
          onReady: () => {
            if (seq !== this.loadSeq) { this.destroyYouTube(); return; }
            this.cb.onBufferingChange?.(false);
            if (startState) this.applyRemoteState(startState, 0, 0, true);
            else this._guardRemote(() => this.ytPlayer.playVideo());

            this.ytTimer = setInterval(() => {
              if (!this.ytPlayer?.getCurrentTime) return;
              this.cb.onTimeUpdate?.(this.ytPlayer.getCurrentTime(), this.ytPlayer.getDuration() || 0);
            }, 300);
          },
          onStateChange: (ev) => {
            if (seq !== this.loadSeq) return;
            const playing = ev.data === 1;
            const buffering = ev.data === 3;
            this.cb.onBufferingChange?.(buffering, 'Yükleniyor...');
            if (ev.data === 0) {
              this.cb.onMediaEnded?.();
            } else if (ev.data === 1 || ev.data === 2) {
              this.cb.onPlayStateChange?.(playing);
              if (!this.isApplyingRemote) {
                this.cb.onUserAction?.(playing ? 'play' : 'pause', this.getState());
              }
            }
          },
          onError: (ev) => {
            if (seq !== this.loadSeq) return;
            this.cb.onBufferingChange?.(false);
            if (ev?.data === 101 || ev?.data === 150) {
              this.cb.onError?.('Bu YouTube videosu gömülü oynatmaya kapalı. "Google" tarayıcıdan açabilirsin.');
            } else {
              this.cb.onError?.('YouTube videosu oynatılamadı.');
            }
          },
        },
      });
      return;
    }

    // ---- HTML5 VIDEO / STREMIO HLS / LOCAL FILE ENGINE ----
    this.activeEngine = 'video';
    this.video.classList.remove('hidden');
    this.cb.onBufferingChange?.(true, playbackInfo.isLocalFile ? 'Yerel dosya açılıyor...' : 'Yayın hazırlanıyor...');

    const url = playbackInfo.playUrl;

    if (playbackInfo.isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 45,
        maxMaxBufferLength: 120,
        fragLoadingTimeOut: 45000,
        manifestLoadingTimeOut: 45000,
        levelLoadingTimeOut: 45000,
        manifestLoadingMaxRetry: 4,
      });
      this.hls = hls;

      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        if (seq !== this.loadSeq) return;
        this._syncAudioTracks();
        this._applyInitialStart(startState);
      });

      hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => this._syncAudioTracks());

      hls.on(window.Hls.Events.ERROR, (_ev, data) => {
        if (seq !== this.loadSeq || !data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR && !this.triedDirectFallback && playbackInfo.directUrl) {
          this.triedDirectFallback = true;
          this.destroyHls();
          this.video.src = playbackInfo.directUrl;
          this.video.addEventListener('loadedmetadata', () => this._applyInitialStart(startState), { once: true });
        } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR && this.mediaErrorRecoveries < 2) {
          this.mediaErrorRecoveries++;
          hls.recoverMediaError();
        } else if (!this.triedDirectFallback && playbackInfo.directUrl) {
          this.triedDirectFallback = true;
          this.destroyHls();
          this.video.src = playbackInfo.directUrl;
          this.video.addEventListener('loadedmetadata', () => this._applyInitialStart(startState), { once: true });
        } else {
          this.cb.onError?.('Akış başlatılamadı. Başka bir kaynak seç veya Direkt modu dene.');
        }
      });

      hls.loadSource(url);
      hls.attachMedia(this.video);
    } else if (playbackInfo.isHls && this.video.canPlayType('application/vnd.apple.mpegurl')) {
      this.video.src = url;
      this.video.addEventListener('loadedmetadata', () => {
        if (seq === this.loadSeq) this._applyInitialStart(startState);
      }, { once: true });
    } else {
      this.video.src = playbackInfo.directUrl || url;
      this.video.addEventListener('loadedmetadata', () => {
        if (seq === this.loadSeq) this._applyInitialStart(startState);
      }, { once: true });
    }
  }

  _syncAudioTracks() {
    if (!this.hls) return;
    const tracks = (this.hls.audioTracks || []).map((t, i) => ({
      index: i,
      label: t.name || t.lang || `Ses ${i + 1}`,
      active: i === this.hls.audioTrack,
    }));
    this.cb.onAudioTracks?.(tracks);
  }

  setAudioTrack(index) {
    if (this.hls) this.hls.audioTrack = Number(index);
  }

  _applyInitialStart(startState) {
    this.cb.onBufferingChange?.(false);
    if (startState) this.applyRemoteState(startState, 0, 0, true);
    else this._guardRemote(() => { this.video.play().catch(() => {}); });
  }

  // NTP clock-offset compensated frame-accurate sync (smooth 0.97x-1.03x catch-up!)
  applyRemoteState(state, oneWayLatencyMs = 0, clockOffsetMs = 0, forceSeek = false) {
    if (!state || typeof state.currentTime !== 'number') return;

    const hostNowEstimate = Date.now() + (Number(clockOffsetMs) || 0);
    const elapsedSec = state.isPlaying && state.sentAt
      ? Math.max(0, Math.min(10, (hostNowEstimate - state.sentAt + oneWayLatencyMs) / 1000))
      : 0;
    const targetRate = Number(state.playbackRate) || 1;
    this.nominalRate = targetRate;
    const targetTime = state.currentTime + elapsedSec * targetRate;

    if (this.activeEngine === 'youtube' && this.ytPlayer?.seekTo) {
      const cur = Number(this.ytPlayer.getCurrentTime?.() || 0);
      const drift = targetTime - cur;
      this.lastDriftMs = Math.round(drift * 1000);
      this.cb.onSyncDrift?.(this.lastDriftMs);
      this._guardRemote(() => {
        if (forceSeek || Math.abs(drift) > 1.1) this.ytPlayer.seekTo(targetTime, true);
        if (this.ytPlayer.setPlaybackRate) this.ytPlayer.setPlaybackRate(targetRate);
        if (state.isPlaying) this.ytPlayer.playVideo();
        else this.ytPlayer.pauseVideo();
      });
      return;
    }

    const drift = targetTime - (this.video.currentTime || 0);
    this.lastDriftMs = Math.round(drift * 1000);
    this.cb.onSyncDrift?.(this.lastDriftMs);

    this._guardRemote(() => {
      if (forceSeek || Math.abs(drift) > 1.2) {
        if (Number.isFinite(targetTime) && targetTime >= 0) this.video.currentTime = targetTime;
        this.video.playbackRate = targetRate;
      } else if (state.isPlaying && Math.abs(drift) > 0.22) {
        // Imperceptible 0.97x - 1.03x micro catch-up (never alters nominalRate!)
        this.video.playbackRate = drift > 0
          ? Math.min(1.03 * targetRate, targetRate + 0.03)
          : Math.max(0.97 * targetRate, targetRate - 0.03);
      } else {
        this.video.playbackRate = targetRate;
      }

      if (state.isPlaying && this.video.paused) {
        this.video.play().catch(() => this.cb.onAutoplayBlocked?.());
      } else if (!state.isPlaying && !this.video.paused) {
        this.video.pause();
      }
    }, forceSeek || Math.abs(drift) > 1.2 ? 1800 : 1000);
  }

  _guardRemote(fn, durationMs = 1000) {
    this.isApplyingRemote = true;
    clearTimeout(this.remoteGuardTimer);
    try { fn(); } finally {
      this.remoteGuardTimer = setTimeout(() => { this.isApplyingRemote = false; }, durationMs);
    }
  }

  pauseLocally() {
    this._guardRemote(() => {
      if (this.activeEngine === 'youtube') this.ytPlayer?.pauseVideo?.();
      else this.video.pause();
    });
  }

  playLocally() {
    this._guardRemote(() => {
      if (this.activeEngine === 'youtube') this.ytPlayer?.playVideo?.();
      else this.video.play().catch(() => {});
    });
  }

  togglePlay() {
    if (this.activeEngine === 'youtube' && this.ytPlayer) {
      if (this.isPaused()) this.ytPlayer.playVideo();
      else this.ytPlayer.pauseVideo();
      return;
    }
    if (this.video.paused) this.video.play().catch(() => {});
    else this.video.pause();
  }

  seekTo(seconds) {
    if (!Number.isFinite(seconds)) return;
    if (this.activeEngine === 'youtube' && this.ytPlayer?.seekTo) {
      this._guardRemote(() => this.ytPlayer.seekTo(Math.max(0, seconds), true), 600);
      this.cb.onUserAction?.('seek', { ...this.getState(), currentTime: seconds });
      return;
    }
    this.video.currentTime = Math.max(0, Math.min(this.video.duration || seconds, seconds));
  }

  seekBy(delta) {
    const cur = this.activeEngine === 'youtube' ? (this.ytPlayer?.getCurrentTime?.() || 0) : (this.video.currentTime || 0);
    this.seekTo(cur + delta);
  }

  setVolume(v) {
    const clamped = Math.max(0, Math.min(1, Number(v)));
    this.video.volume = clamped;
    this.video.muted = clamped === 0;
    if (this.ytPlayer?.setVolume) {
      this.ytPlayer.setVolume(Math.round(clamped * 100));
      if (clamped === 0) this.ytPlayer.mute?.();
      else this.ytPlayer.unMute?.();
    }
  }

  toggleMute() {
    this.video.muted = !this.video.muted;
    if (this.ytPlayer) {
      if (this.video.muted) this.ytPlayer.mute?.();
      else this.ytPlayer.unMute?.();
    }
  }

  setRate(rate) {
    const r = Number(rate) || 1;
    this.nominalRate = r;
    this.video.playbackRate = r;
    this.ytPlayer?.setPlaybackRate?.(r);
    if (!this.isApplyingRemote) this.cb.onUserAction?.('rate', this.getState());
  }

  // ---- SUBTITLES ----
  async loadSubtitleFromVttUrl(vttUrl, meta = null) {
    const ctrl = new AbortController();
    const t = setTimeout(() => ctrl.abort(), 8000);
    const res = await fetch(vttUrl, { signal: ctrl.signal });
    clearTimeout(t);
    if (!res.ok) throw new Error(`Altyazı yüklenemedi (HTTP ${res.status})`);
    const text = await res.text();
    this.loadSubtitleText(text, meta);
  }

  loadSubtitleText(rawText, meta = null) {
    this.subCues = parseSubtitles(rawText);
    this.activeSubtitleMeta = meta;
    this._renderSubtitleCue();
  }

  clearSubtitles() {
    this.subCues = [];
    this.activeSubtitleMeta = null;
    this.subOverlay.innerHTML = '';
  }

  setSubtitleOffset(offsetMs) {
    this.subOffsetMs = Number(offsetMs) || 0;
    this._renderSubtitleCue();
  }

  setSubtitleSize(pct) {
    this.subSizePct = Number(pct) || 100;
    this.subOverlay.style.fontSize = `${Math.round(24 * (this.subSizePct / 100))}px`;
  }

  _renderSubtitleCue() {
    if (!this.subCues.length || this.activeEngine !== 'video') {
      if (this.subOverlay.innerHTML) this.subOverlay.innerHTML = '';
      return;
    }
    const t = (this.video.currentTime || 0) - this.subOffsetMs / 1000;
    const active = this.subCues.filter((c) => t >= c.start && t <= c.end);
    if (!active.length) {
      if (this.subOverlay.innerHTML) this.subOverlay.innerHTML = '';
      return;
    }
    const html = active.map((c) => `<span>${escapeHtml(c.text).replace(/\n/g, '<br>')}</span>`).join('<br>');
    if (this.subOverlay.innerHTML !== html) this.subOverlay.innerHTML = html;
  }
}

function escapeHtml(str) {
  return str.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

export function parseSubtitles(raw) {
  const clean = (raw || '').replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\r/g, '\n');
  const blocks = clean.split(/\n{2,}/);
  const cues = [];
  const timeRe = /(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})\s*-->\s*(\d{1,2}:)?(\d{2}):(\d{2})[.,](\d{3})/;
  for (const block of blocks) {
    const lines = block.trim().split('\n');
    const timeIdx = lines.findIndex((l) => timeRe.test(l));
    if (timeIdx === -1) continue;
    const m = lines[timeIdx].match(timeRe);
    if (!m) continue;
    const start = toSeconds(m[1], m[2], m[3], m[4]);
    const end = toSeconds(m[5], m[6], m[7], m[8]);
    const text = lines.slice(timeIdx + 1).join('\n').replace(/<[^>]+>/g, '').replace(/\{\\[^}]+\}/g, '').trim();
    if (text) cues.push({ start, end, text });
  }
  return cues;
}

function toSeconds(hStr, mStr, sStr, msStr) {
  const h = hStr ? parseInt(hStr.replace(':', ''), 10) : 0;
  return h * 3600 + parseInt(mStr, 10) * 60 + parseInt(sStr, 10) + parseInt(msStr, 10) / 1000;
}
