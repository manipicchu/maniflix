// Host-Only Broadcast Ad Engine — Deadpan straight-faced absurd commercials (max 15s)

const PRANK_ADS = [
  {
    id: 'tung-slot-777',
    kind: 'slot',
    image: './assets/ads/tung-slot.jpg',
    bg: 'radial-gradient(circle at 50% 40%, #ff0066, #3b0066 55%, #090014)',
    badge: 'SAHUR DÖNEMİ ÖZEL KAMPANYA',
    title: 'TUNG TUNG SAHUR 777',
    tagline: 'Kaldır kolları, makaralar dönsün.',
    bullets: [
      'İlk çevirmede 8.400 adet sıcak pide',
      '03:00 – 04:15 arası canlı davulcu hattı',
      'Mersin ve çevre illere ertesi gün teslim',
    ],
    cta: 'Hemen çevir',
    ctaClicked: 'İşleminiz sıraya alındı (#48.219)',
    price: '₺14,90',
    sound: 'disco-slot',
  },
  {
    id: 'tung-sahur',
    image: './assets/ads/tung-slot.jpg',
    bg: 'linear-gradient(135deg, #b91c1c, #d97706 55%, #111827)',
    badge: '2026 YENİ SERİ',
    title: 'TUNG TUNG PRO 5G',
    tagline: 'Kapı zili bozuk apartmanlar için geliştirildi.',
    bullets: [
      'Dakikada 180 sabit ritim',
      'Gürgen gövde, USB-C hızlı şarj',
      '2 yıl resmi davul garantisi',
    ],
    cta: 'Sipariş oluştur',
    ctaClicked: 'Stok kontrol ediliyor...',
    price: '₺2.490',
    sound: 'tung',
  },
  {
    id: 'tralalero',
    image: './assets/ads/tralalero.jpg',
    bg: 'linear-gradient(135deg, #0284c7, #1d4ed8 55%, #0f172a)',
    badge: 'YENİ SEZON',
    title: 'TRALALERO AIR 3',
    tagline: 'Islak zeminde tam tutuş. Üç yüzgeç uyumlu taban.',
    bullets: [
      'Tuzlu suya dayanıklı file kumaş',
      '38 – 64 numara arası mevcut',
      'Kargo dahil kapıda ödeme',
    ],
    cta: 'Beden seç',
    ctaClicked: '64 numara sepete eklendi.',
    price: '₺1.850',
    sound: 'jingle',
  },
  {
    id: 'bombardiro',
    image: './assets/ads/bombardiro.jpg',
    bg: 'linear-gradient(135deg, #15803d, #b45309 55%, #1e1b4b)',
    badge: 'ERKEN REZERVASYON',
    title: 'BOMBARDİRO AIR',
    tagline: 'Doğrudan kalkış. Varış noktası uçuş esnasında belirlenir.',
    bullets: [
      'Kabin içi 1 adet haşlanmış patates dahildir',
      'Pencere kenarı açılabilir',
      'Check-in gerektirmez',
    ],
    cta: 'Koltuk ayır',
    ctaClicked: '14F kanat üstü ayrıldı.',
    price: '₺499',
    sound: 'horn',
  },
  {
    id: 'ballerina',
    bg: 'linear-gradient(135deg, #9d174d, #5b21b6 55%, #1e293b)',
    emoji: '☕',
    badge: 'RESMİ SATIŞ',
    title: 'BALLERİNA CAPPUCCİNA',
    tagline: 'Güne 360 derece dönerek başlayanlar için.',
    bullets: [
      'Köpük yoğunluğu %94',
      'Sade ve susamlı seçenekleriyle',
      'Sabah 06:00 öncesi teslimat',
    ],
    cta: 'Abone ol',
    ctaClicked: 'Sabah 05:45 teslimat planlandı.',
    price: '₺89',
    sound: 'jingle',
  },
];

export function pickRandomAdId(lastId = null) {
  if (!lastId) return 'tung-slot-777';
  const pool = PRANK_ADS.filter((a) => a.id !== lastId);
  return pool[Math.floor(Math.random() * pool.length)].id;
}

export class PrankAdPlayer {
  constructor(overlayEl, callbacks = {}) {
    this.el = overlayEl;
    this.cb = callbacks;
    this.timer = null;
    this.slotTimer = null;
    this.audioTimer = null;
    this.audioCtx = null;
    this.active = false;
    this.remaining = 0;
    this.lastAdId = null;
    this.skipDodges = 0;
  }

  play({ adId, durationSec = 15, isHost = false }) {
    this.stop(true);
    const ad = PRANK_ADS.find((a) => a.id === adId) || PRANK_ADS[0];
    const clampedSec = Math.min(15, Math.max(3, Number(durationSec) || 15));
    this.lastAdId = ad.id;
    this.active = true;
    this.remaining = clampedSec;
    this.skipDodges = 0;

    const stageBg = ad.image
      ? `background-image: linear-gradient(rgba(10,0,20,0.34), rgba(10,0,20,0.56)), url('${ad.image}'); background-size: cover; background-position: center;`
      : `background:${ad.bg};`;

    this.el.innerHTML = `
      <div class="slop-ad-stage" style="${stageBg}">
        <div class="slop-top">
          <span class="slop-pill">Reklam · 1/1 · <strong id="slopCountdown">${clampedSec}s</strong></span>
          <span class="slop-sponsor">Sponsorlu</span>
          ${isHost ? '<button type="button" id="hostStopAdBtn" class="slop-host-stop">Reklamı kapat</button>' : ''}
        </div>

        <div class="slop-marquee"><span>${ad.badge} &nbsp; • &nbsp; ${ad.badge} &nbsp; • &nbsp; ${ad.badge}</span></div>

        <div class="slop-center">
          ${ad.kind === 'slot' ? `
            <div class="slop-slot-machine">
              <div class="slop-slot-lights">TUNG TUNG SAHUR 777</div>
              <div class="slop-reels">
                <div class="slop-reel spinning" id="slotReel1">🪵</div>
                <div class="slop-reel spinning" id="slotReel2">🥁</div>
                <div class="slop-reel spinning" id="slotReel3">7️⃣</div>
              </div>
              <div class="slop-slot-banner" id="slotBanner">Makaralar dönüyor...</div>
            </div>
          ` : (ad.emoji ? `<div class="slop-emoji">${ad.emoji}</div>` : '')}
          <div class="slop-starburst">${ad.price}</div>
          <h2 class="slop-title">${ad.title}</h2>
          <div class="slop-tagline">${ad.tagline}</div>
          <ul class="slop-bullets">
            ${ad.bullets.map((b) => `<li>${b}</li>`).join('')}
          </ul>
          <button type="button" class="slop-cta" id="slopFakeCta">${ad.cta}</button>
        </div>

        <button type="button" class="slop-skip-btn" id="slopSkipBtn">Reklamı atla (${Math.min(5, clampedSec)})</button>
      </div>
    `;
    this.el.classList.remove('hidden');

    const skipBtn = this.el.querySelector('#slopSkipBtn');
    const countdownEl = this.el.querySelector('#slopCountdown');
    const hostStopBtn = this.el.querySelector('#hostStopAdBtn');
    const fakeCta = this.el.querySelector('#slopFakeCta');

    fakeCta?.addEventListener('click', () => {
      fakeCta.textContent = ad.ctaClicked || 'İşleminiz alındı.';
    });

    if (ad.kind === 'slot') {
      const syms = ['🪵', '🥁', '🦈', '🐊', '☕', '7️⃣', '🥟', '🪩'];
      const r1 = this.el.querySelector('#slotReel1');
      const r2 = this.el.querySelector('#slotReel2');
      const r3 = this.el.querySelector('#slotReel3');
      const sb = this.el.querySelector('#slotBanner');
      let ticks = 0;
      this.slotTimer = setInterval(() => {
        ticks += 1;
        if (ticks < 22 && r1) r1.textContent = syms[ticks % syms.length];
        else if (ticks === 22 && r1) { r1.textContent = '🪵'; r1.classList.remove('spinning'); }

        if (ticks < 34 && r2) r2.textContent = syms[(ticks + 3) % syms.length];
        else if (ticks === 34 && r2) { r2.textContent = '🪵'; r2.classList.remove('spinning'); }

        if (ticks < 46 && r3) r3.textContent = syms[(ticks + 5) % syms.length];
        else if (ticks === 46 && r3) {
          r3.textContent = '🪵';
          r3.classList.remove('spinning');
          if (sb) sb.textContent = '8.400 adet sıcak pide tanımlandı.';
        }
        if (ticks === 62) {
          ticks = 0;
          [r1, r2, r3].forEach((r) => r?.classList.add('spinning'));
          if (sb) sb.textContent = 'Yeni tur başlatıldı...';
        }
      }, 90);
    }

    hostStopBtn?.addEventListener('click', () => {
      this.cb.onHostCancelAd?.();
    });

    const dodgeSkip = () => {
      this.skipDodges += 1;
      const labels = ['Bekleyiniz', 'Doğrulanıyor...', 'Yükleniyor...', 'Reklamı atla'];
      skipBtn.textContent = labels[this.skipDodges % labels.length];
      const rx = Math.round(12 + Math.random() * 68);
      const ry = Math.round(16 + Math.random() * 64);
      skipBtn.style.right = 'auto';
      skipBtn.style.bottom = 'auto';
      skipBtn.style.left = `${rx}%`;
      skipBtn.style.top = `${ry}%`;
    };
    skipBtn?.addEventListener('mouseenter', dodgeSkip);
    skipBtn?.addEventListener('click', dodgeSkip);

    this._startAudio(ad.sound);

    this.timer = setInterval(() => {
      this.remaining -= 1;
      if (countdownEl) countdownEl.textContent = `${Math.max(0, this.remaining)}s`;
      if (this.skipDodges === 0 && skipBtn) {
        skipBtn.textContent = this.remaining > 10 ? `Reklamı atla (${this.remaining - 10})` : 'Reklamı atla';
      }
      if (this.remaining <= 0) {
        this.stop(false);
      }
    }, 1000);
  }

  stop(silent = false) {
    if (this.timer) { clearInterval(this.timer); this.timer = null; }
    if (this.slotTimer) { clearInterval(this.slotTimer); this.slotTimer = null; }
    if (this.audioTimer) { clearInterval(this.audioTimer); this.audioTimer = null; }
    if (this.audioCtx) {
      try { this.audioCtx.close(); } catch {}
      this.audioCtx = null;
    }
    const wasActive = this.active;
    this.active = false;
    this.el.classList.add('hidden');
    this.el.innerHTML = '';
    if (wasActive && !silent) {
      this.cb.onAdFinished?.();
    }
  }

  _startAudio(style) {
    try {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      const ctx = new AC();
      this.audioCtx = ctx;

      let step = 0;
      const playWoodHit = (freq, time, dur = 0.12) => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(freq, time);
        osc.frequency.exponentialRampToValueAtTime(freq * 0.45, time + dur);
        gain.gain.setValueAtTime(0.22, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(time);
        osc.stop(time + dur);
      };

      const playSynth = (freq, time, dur = 0.15, type = 'sawtooth') => {
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = type;
        osc.frequency.setValueAtTime(freq, time);
        gain.gain.setValueAtTime(0.085, time);
        gain.gain.exponentialRampToValueAtTime(0.001, time + dur);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start(time);
        osc.stop(time + dur);
      };

      const tick = () => {
        if (!this.audioCtx) return;
        const now = ctx.currentTime;
        if (style === 'disco-slot') {
          const bassSeq = [110, 220, 110, 220, 130.8, 261.6, 146.8, 293.7];
          const leadSeq = [440, 0, 523.25, 587.3, 659.25, 587.3, 523.25, 783.99];
          if (step % 2 === 0) playWoodHit(135, now, 0.11);
          playSynth(bassSeq[step % bassSeq.length], now, 0.12, 'sawtooth');
          const lead = leadSeq[step % leadSeq.length];
          if (lead > 0) playSynth(lead, now + 0.04, 0.11, 'square');
          if (step % 8 === 0 || step % 8 === 1 || step % 8 === 2) playWoodHit(260, now, 0.09);
          if (step % 16 === 15) playSynth(1318.5, now, 0.22, 'triangle');
        } else if (style === 'tung') {
          const pattern = [240, 240, 240, 0, 320, 240, 190, 0];
          const f = pattern[step % pattern.length];
          if (f > 0) playWoodHit(f, now, 0.14);
        } else if (style === 'horn') {
          const notes = [440, 440, 440, 587, 0, 523, 440, 0];
          const f = notes[step % notes.length];
          if (f > 0) playSynth(f, now, 0.18, 'sawtooth');
        } else {
          const notes = [523, 659, 784, 1046, 784, 659, 587, 784];
          playSynth(notes[step % notes.length], now, 0.14, 'square');
        }
        step += 1;
      };

      tick();
      this.audioTimer = setInterval(tick, style === 'disco-slot' ? 240 : 220);
    } catch {}
  }
}
