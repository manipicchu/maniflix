// Cinema Player Controller: hls.js + Native fallback + Custom WebVTT Subtitle Renderer + Drift-Free Sync

export class CinemaPlayer {
  constructor(videoEl, subtitleOverlayEl, callbacks = {}) {
    this.video = videoEl;
    this.subOverlay = subtitleOverlayEl;
    this.cb = callbacks;
    this.hls = null;
    this.currentMedia = null;
    this.currentPlayback = null;
    this.isApplyingRemote = false;
    this.remoteGuardTimer = null;

    // Subtitle state (parsed cues for crisp overlay & instant offset shifting)
    this.subCues = [];
    this.subOffsetMs = 0;
    this.subSizePct = 100;
    this.activeSubtitleMeta = null;

    this._bindVideoEvents();
  }

  _bindVideoEvents() {
    this.video.addEventListener('timeupdate', () => {
      this._renderSubtitleCue();
      this.cb.onTimeUpdate?.(this.video.currentTime, this.video.duration || 0);
    });
    this.video.addEventListener('play', () => {
      this.cb.onPlayStateChange?.(true);
      if (!this.isApplyingRemote) this.cb.onUserAction?.('play', this.getState());
    });
    this.video.addEventListener('pause', () => {
      this.cb.onPlayStateChange?.(false);
      if (!this.isApplyingRemote) this.cb.onUserAction?.('pause', this.getState());
    });
    this.video.addEventListener('seeked', () => {
      this._renderSubtitleCue();
      if (!this.isApplyingRemote) this.cb.onUserAction?.('seek', this.getState());
    });
    this.video.addEventListener('waiting', () => {
      this.cb.onBufferingChange?.(true);
    });
    this.video.addEventListener('playing', () => {
      this.cb.onBufferingChange?.(false);
    });
    this.video.addEventListener('canplay', () => {
      this.cb.onBufferingChange?.(false);
    });
    this.video.addEventListener('error', () => {
      const code = this.video.error?.code;
      this.cb.onError?.(`Video oynatma hatası (kod ${code || '?'})`);
    });
  }

  getState() {
    return {
      isPlaying: !this.video.paused && !this.video.ended,
      currentTime: Number.isFinite(this.video.currentTime) ? this.video.currentTime : 0,
      playbackRate: this.video.playbackRate || 1,
    };
  }

  destroyHls() {
    if (this.hls) {
      try { this.hls.destroy(); } catch {}
      this.hls = null;
    }
  }

  async loadPlayback(playbackInfo, media, startState = null) {
    this.destroyHls();
    this.currentPlayback = playbackInfo;
    this.currentMedia = media;
    this.cb.onAudioTracks?.([]);
    this.cb.onBufferingChange?.(true, 'Yayın hazırlanıyor...');

    const url = playbackInfo.playUrl;

    if (playbackInfo.isHls && window.Hls && window.Hls.isSupported()) {
      const hls = new window.Hls({
        enableWorker: true,
        lowLatencyMode: false,
        maxBufferLength: 45,
        maxMaxBufferLength: 120,
        fragLoadingTimeOut: 35000,
        manifestLoadingTimeOut: 35000,
        levelLoadingTimeOut: 35000,
      });
      this.hls = hls;

      hls.on(window.Hls.Events.MANIFEST_PARSED, () => {
        this._syncAudioTracks();
        this._applyInitialStart(startState);
      });

      hls.on(window.Hls.Events.AUDIO_TRACKS_UPDATED, () => {
        this._syncAudioTracks();
      });

      hls.on(window.Hls.Events.ERROR, (_ev, data) => {
        if (!data.fatal) return;
        if (data.type === window.Hls.ErrorTypes.NETWORK_ERROR) {
          hls.startLoad();
        } else if (data.type === window.Hls.ErrorTypes.MEDIA_ERROR) {
          hls.recoverMediaError();
        } else {
          this.cb.onError?.('HLS akışı başarısız oldu. "Direkt Akış" moduna geçmeyi deneyebilirsin.');
        }
      });

      hls.loadSource(url);
      hls.attachMedia(this.video);
    } else if (playbackInfo.isHls && this.video.canPlayType('application/vnd.apple.mpegurl')) {
      // Safari / iOS native HLS
      this.video.src = url;
      this.video.addEventListener('loadedmetadata', () => this._applyInitialStart(startState), { once: true });
    } else {
      this.video.src = playbackInfo.directUrl || url;
      this.video.addEventListener('loadedmetadata', () => this._applyInitialStart(startState), { once: true });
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
    if (this.hls) {
      this.hls.audioTrack = Number(index);
    }
  }

  _applyInitialStart(startState) {
    this.cb.onBufferingChange?.(false);
    if (startState) {
      this.applyRemoteState(startState, 0, true);
    } else {
      this._guardRemote(() => {
        this.video.play().catch(() => {});
      });
    }
  }

  // Latency-compensated smooth drift sync
  applyRemoteState(state, oneWayLatencyMs = 0, forceSeek = false) {
    if (!state || typeof state.currentTime !== 'number') return;

    const elapsedSec = state.isPlaying && state.sentAt
      ? Math.max(0, (Date.now() - state.sentAt + oneWayLatencyMs) / 1000)
      : 0;
    const targetRate = state.playbackRate || 1;
    const targetTime = state.currentTime + elapsedSec * targetRate;
    const drift = targetTime - (this.video.currentTime || 0);

    this._guardRemote(() => {
      if (forceSeek || Math.abs(drift) > 0.85) {
        if (Number.isFinite(targetTime) && targetTime >= 0) {
          this.video.currentTime = targetTime;
        }
        this.video.playbackRate = targetRate;
      } else if (state.isPlaying && Math.abs(drift) > 0.22) {
        // Gentle catch-up without jarring audio cut
        this.video.playbackRate = drift > 0 ? Math.min(1.06, targetRate + 0.04) : Math.max(0.94, targetRate - 0.04);
      } else {
        this.video.playbackRate = targetRate;
      }

      if (state.isPlaying && this.video.paused) {
        this.video.play().catch(() => {
          this.cb.onAutoplayBlocked?.();
        });
      } else if (!state.isPlaying && !this.video.paused) {
        this.video.pause();
      }
    });
  }

  _guardRemote(fn) {
    this.isApplyingRemote = true;
    clearTimeout(this.remoteGuardTimer);
    try { fn(); } finally {
      this.remoteGuardTimer = setTimeout(() => {
        this.isApplyingRemote = false;
      }, 450);
    }
  }

  togglePlay() {
    if (this.video.paused) {
      this.video.play().catch(() => {});
    } else {
      this.video.pause();
    }
  }

  seekTo(seconds) {
    if (!Number.isFinite(seconds)) return;
    this.video.currentTime = Math.max(0, Math.min(this.video.duration || seconds, seconds));
  }

  seekBy(delta) {
    this.seekTo((this.video.currentTime || 0) + delta);
  }

  setRate(rate) {
    const r = Number(rate) || 1;
    this.video.playbackRate = r;
    if (!this.isApplyingRemote) {
      this.cb.onUserAction?.('rate', this.getState());
    }
  }

  // ---- SUBTITLES (VTT & SRT Parser + Custom Overlay) ----

  async loadSubtitleFromVttUrl(vttUrl, meta = null) {
    const res = await fetch(vttUrl);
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
    if (!this.subCues.length) {
      if (this.subOverlay.innerHTML) this.subOverlay.innerHTML = '';
      return;
    }
    const t = (this.video.currentTime || 0) - this.subOffsetMs / 1000;
    const active = this.subCues.filter((c) => t >= c.start && t <= c.end);
    if (!active.length) {
      if (this.subOverlay.innerHTML) this.subOverlay.innerHTML = '';
      return;
    }
    const html = active
      .map((c) => `<span>${escapeHtml(c.text).replace(/\n/g, '<br>')}</span>`)
      .join('<br>');
    if (this.subOverlay.innerHTML !== html) {
      this.subOverlay.innerHTML = html;
    }
  }
}

function escapeHtml(str) {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function parseSubtitles(raw) {
  const clean = (raw || '')
    .replace(/^\uFEFF/, '')
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n');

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
    const text = lines
      .slice(timeIdx + 1)
      .join('\n')
      .replace(/<[^>]+>/g, '')
      .replace(/\{\\[^}]+\}/g, '')
      .trim();

    if (text) cues.push({ start, end, text });
  }
  return cues;
}

function toSeconds(hStr, mStr, sStr, msStr) {
  const h = hStr ? parseInt(hStr.replace(':', ''), 10) : 0;
  return h * 3600 + parseInt(mStr, 10) * 60 + parseInt(sStr, 10) + parseInt(msStr, 10) / 1000;
}
