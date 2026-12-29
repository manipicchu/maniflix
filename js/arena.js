// Kurt Arena 2.0 — True 3D Three.js Arena FPS (Quake x Wolfteam)
// Large multi-level 72x72m arena with ramps, towers, bounce pads, articulated 3D Soldier & 3D Werewolf models,
// First-Person (Human) -> Third-Person (Werewolf) camera switch, Double-Space 360° mid-air somersault flip,
// Quake rockets + Wolfteam claw lunge + 5 AI bots + WebRTC P2P multiplayer.

import * as THREE from 'https://cdn.jsdelivr.net/npm/three@0.170.0/build/three.module.js';

const ARENA_HALF = 36; // 72m x 72m large arena
const BOT_NAMES = ['Kurt_Kamil', 'Alfa_Mert', 'Berk_35', 'Vahsi_Ege', 'Tufan_TR'];

// ---- PROCEDURAL CANVAS TEXTURES (zero external asset lag) ----
function makeGridTexture(bg, line, accent = null, repeat = 1) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 256;
  const g = c.getContext('2d');
  g.fillStyle = bg;
  g.fillRect(0, 0, 256, 256);
  g.strokeStyle = line;
  g.lineWidth = 3;
  for (let i = 0; i <= 256; i += 64) {
    g.beginPath(); g.moveTo(i, 0); g.lineTo(i, 256); g.stroke();
    g.beginPath(); g.moveTo(0, i); g.lineTo(256, i); g.stroke();
  }
  for (let i = 0; i < 400; i++) {
    g.fillStyle = i % 2 ? 'rgba(0,0,0,0.12)' : 'rgba(255,255,255,0.04)';
    g.fillRect((i * 73) % 256, (i * 137) % 256, 3, 3);
  }
  if (accent) {
    g.fillStyle = accent;
    g.fillRect(0, 224, 256, 12);
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  tex.repeat.set(repeat, repeat);
  return tex;
}

function makeCrateTexture(base, stripe) {
  const c = document.createElement('canvas');
  c.width = 128; c.height = 128;
  const g = c.getContext('2d');
  g.fillStyle = base;
  g.fillRect(0, 0, 128, 128);
  g.strokeStyle = 'rgba(0,0,0,0.45)';
  g.lineWidth = 8;
  g.strokeRect(4, 4, 120, 120);
  g.fillStyle = stripe;
  for (let x = -32; x < 160; x += 24) {
    g.beginPath();
    g.moveTo(x, 122); g.lineTo(x + 12, 122); g.lineTo(x + 22, 104); g.lineTo(x + 10, 104);
    g.fill();
  }
  const tex = new THREE.CanvasTexture(c);
  tex.wrapS = tex.wrapT = THREE.RepeatWrapping;
  return tex;
}

// ---- ARTICULATED 3D MODELS (SOLDIER & WEREWOLF) ----
function createHumanModel(colorHex = 0x3b5978) {
  const root = new THREE.Group();
  const armorMat = new THREE.MeshStandardMaterial({ color: colorHex, roughness: 0.55, metalness: 0.35 });
  const darkMat = new THREE.MeshStandardMaterial({ color: 0x1c1e24, roughness: 0.7 });
  const skinMat = new THREE.MeshStandardMaterial({ color: 0xd9b396, roughness: 0.8 });
  const visorMat = new THREE.MeshStandardMaterial({ color: 0xe5a93c, emissive: 0x7c5008, roughness: 0.2, metalness: 0.8 });

  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.68, 0.78, 0.4), armorMat);
  torso.position.y = 1.15;
  torso.castShadow = true;
  root.add(torso);

  const chestPlate = new THREE.Mesh(new THREE.BoxGeometry(0.56, 0.42, 0.46), darkMat);
  chestPlate.position.set(0, 1.24, 0.02);
  root.add(chestPlate);

  const head = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.42, 0.42), skinMat);
  head.position.y = 1.78;
  head.castShadow = true;
  root.add(head);

  const helmet = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.26, 0.48), darkMat);
  helmet.position.y = 1.92;
  root.add(helmet);

  const visor = new THREE.Mesh(new THREE.BoxGeometry(0.38, 0.12, 0.08), visorMat);
  visor.position.set(0, 1.81, -0.21);
  root.add(visor);

  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.78, 0.28), darkMat);
  leftLeg.position.set(-0.18, 0.39, 0);
  leftLeg.castShadow = true;
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.78, 0.28), darkMat);
  rightLeg.position.set(0.18, 0.39, 0);
  rightLeg.castShadow = true;
  root.add(rightLeg);

  const leftArm = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.68, 0.22), armorMat);
  leftArm.position.set(-0.46, 1.15, -0.08);
  root.add(leftArm);

  const rightArm = new THREE.Group();
  rightArm.position.set(0.46, 1.35, 0);
  const armMesh = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.62, 0.22), armorMat);
  armMesh.position.set(0, -0.22, -0.15);
  armMesh.rotation.x = 0.9;
  rightArm.add(armMesh);
  const gun = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.18, 0.78), darkMat);
  gun.position.set(0, -0.12, -0.58);
  rightArm.add(gun);
  root.add(rightArm);

  root.userData = { leftLeg, rightLeg, leftArm, rightArm, kind: 'human' };
  return root;
}

function createWerewolfModel() {
  const root = new THREE.Group();
  const furMat = new THREE.MeshStandardMaterial({ color: 0x3b1215, roughness: 0.85, metalness: 0.1 });
  const maneMat = new THREE.MeshStandardMaterial({ color: 0x5c181d, roughness: 0.75 });
  const clawMat = new THREE.MeshStandardMaterial({ color: 0xede6dc, roughness: 0.3, metalness: 0.4 });
  const eyeMat = new THREE.MeshStandardMaterial({ color: 0xff222a, emissive: 0xff1e27, emissiveIntensity: 2.2 });

  // Muscular hunched upper chest
  const chest = new THREE.Mesh(new THREE.BoxGeometry(0.96, 0.88, 0.62), furMat);
  chest.position.set(0, 1.38, -0.08);
  chest.rotation.x = 0.22;
  chest.castShadow = true;
  root.add(chest);

  // Lower waist
  const waist = new THREE.Mesh(new THREE.BoxGeometry(0.64, 0.48, 0.44), furMat);
  waist.position.set(0, 0.92, 0.04);
  root.add(waist);

  // Spiked back mane / shoulders (classic Wolfteam silhouette)
  for (let i = 0; i < 3; i++) {
    const spike = new THREE.Mesh(new THREE.ConeGeometry(0.16, 0.44, 5), maneMat);
    spike.position.set(0, 1.72 - i * 0.16, 0.22 + i * 0.08);
    spike.rotation.x = -0.75;
    root.add(spike);
  }
  const shoulderL = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), maneMat);
  shoulderL.position.set(-0.56, 1.62, -0.06);
  root.add(shoulderL);
  const shoulderR = new THREE.Mesh(new THREE.DodecahedronGeometry(0.32, 0), maneMat);
  shoulderR.position.set(0.56, 1.62, -0.06);
  root.add(shoulderR);

  // Wolf Head + Snout + Pointed Ears + Glowing Crimson Eyes
  const headGrp = new THREE.Group();
  headGrp.position.set(0, 1.92, -0.34);
  const skull = new THREE.Mesh(new THREE.BoxGeometry(0.46, 0.42, 0.48), furMat);
  headGrp.add(skull);
  const snout = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.22, 0.38), maneMat);
  snout.position.set(0, -0.06, -0.34);
  headGrp.add(snout);
  const earL = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), furMat);
  earL.position.set(-0.16, 0.28, 0.04);
  earL.rotation.z = 0.22;
  headGrp.add(earL);
  const earR = new THREE.Mesh(new THREE.ConeGeometry(0.09, 0.28, 4), furMat);
  earR.position.set(0.16, 0.28, 0.04);
  earR.rotation.z = -0.22;
  headGrp.add(earR);
  const eyeL = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.06), eyeMat);
  eyeL.position.set(-0.12, 0.06, -0.24);
  headGrp.add(eyeL);
  const eyeR = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.06, 0.06), eyeMat);
  eyeR.position.set(0.12, 0.06, -0.24);
  headGrp.add(eyeR);
  root.add(headGrp);

  // Long clawed arms
  const makeWolfArm = (side) => {
    const grp = new THREE.Group();
    grp.position.set(side * 0.62, 1.56, -0.08);
    const upper = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.82, 0.28), furMat);
    upper.position.set(0, -0.34, -0.16);
    upper.rotation.x = 0.45;
    upper.castShadow = true;
    grp.add(upper);
    for (let c = -1; c <= 1; c++) {
      const claw = new THREE.Mesh(new THREE.ConeGeometry(0.045, 0.34, 4), clawMat);
      claw.position.set(c * 0.08, -0.76, -0.44);
      claw.rotation.x = 1.9;
      grp.add(claw);
    }
    return grp;
  };
  const leftArm = makeWolfArm(-1);
  const rightArm = makeWolfArm(1);
  root.add(leftArm);
  root.add(rightArm);

  // Digitigrade legs + wolf tail
  const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.88, 0.32), furMat);
  leftLeg.position.set(-0.24, 0.44, 0.04);
  leftLeg.castShadow = true;
  root.add(leftLeg);

  const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.88, 0.32), furMat);
  rightLeg.position.set(0.24, 0.44, 0.04);
  rightLeg.castShadow = true;
  root.add(rightLeg);

  const tail = new THREE.Mesh(new THREE.ConeGeometry(0.11, 0.68, 5), maneMat);
  tail.position.set(0, 0.82, 0.42);
  tail.rotation.x = 1.15;
  root.add(tail);

  root.userData = { leftLeg, rightLeg, leftArm, rightArm, tail, kind: 'wolf' };
  return root;
}

function makeNameSprite(text, isWolf = false) {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 56;
  const g = c.getContext('2d');
  g.fillStyle = 'rgba(12, 12, 11, 0.72)';
  g.fillRect(16, 8, 224, 40);
  g.fillStyle = isWolf ? '#ff474e' : '#efece6';
  g.font = '700 24px "Plus Jakarta Sans", sans-serif';
  g.textAlign = 'center';
  g.textBaseline = 'middle';
  g.fillText(text, 128, 28);
  const tex = new THREE.CanvasTexture(c);
  const mat = new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: false });
  const spr = new THREE.Sprite(mat);
  spr.scale.set(2.2, 0.48, 1);
  return spr;
}

// ---- WEB AUDIO SFX ----
class ArenaAudio {
  constructor() { this.ctx = null; }
  _ctx() {
    if (!this.ctx) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (AC) this.ctx = new AC();
    }
    if (this.ctx?.state === 'suspended') this.ctx.resume().catch(() => {});
    return this.ctx;
  }
  _tone(type, f1, f2, dur, vol) {
    const ctx = this._ctx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(f1, now);
    osc.frequency.exponentialRampToValueAtTime(Math.max(20, f2), now + dur);
    g.gain.setValueAtTime(vol, now);
    g.gain.exponentialRampToValueAtTime(0.001, now + dur);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(now); osc.stop(now + dur + 0.01);
  }
  shoot() { this._tone('sawtooth', 240, 58, 0.08, 0.14); }
  rocket() { this._tone('triangle', 175, 45, 0.24, 0.22); }
  boom() { this._tone('sine', 100, 22, 0.38, 0.3); }
  claw() { this._tone('sawtooth', 520, 110, 0.13, 0.17); }
  flip() { this._tone('sine', 240, 620, 0.22, 0.13); }
  bounce() { this._tone('triangle', 180, 680, 0.26, 0.18); }
  hitmarker() { this._tone('square', 1400, 780, 0.045, 0.11); }
  howl() {
    const ctx = this._ctx();
    if (!ctx) return;
    const now = ctx.currentTime;
    const osc = ctx.createOscillator();
    const g = ctx.createGain();
    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(175, now);
    osc.frequency.exponentialRampToValueAtTime(430, now + 0.22);
    osc.frequency.exponentialRampToValueAtTime(235, now + 0.65);
    g.gain.setValueAtTime(0.01, now);
    g.gain.linearRampToValueAtTime(0.18, now + 0.12);
    g.gain.exponentialRampToValueAtTime(0.001, now + 0.68);
    osc.connect(g); g.connect(ctx.destination);
    osc.start(now); osc.stop(now + 0.7);
  }
}

export class KurtArenaGame {
  constructor(canvas, hudEls, callbacks = {}) {
    this.canvas = canvas;
    this.hud = hudEls;
    this.cb = callbacks;
    this.audio = new ArenaAudio();

    this.running = false;
    this.rafId = null;
    this.lastTs = 0;
    this.netSyncAccum = 0;
    this.keys = new Set();
    this.mouseDown = false;
    this.pointerLocked = false;

    this.colliders = []; // AABB boxes { minX, maxX, minY, maxY, minZ, maxZ }
    this.ramps = [];     // walkable inclined ramps { minX, maxX, minZ, maxZ, dir, hLow, hHigh }
    this.bouncePads = [];
    this.pickups = [];
    this.rockets = [];
    this.explosions = [];
    this.killFeed = [];
    this.bots = [];
    this.remotePlayers = new Map();

    this._initThree();
    this._buildArenaWorld();
    this._buildSelfModels();
    this._bindInputs();
  }

  _initThree() {
    this.renderer = new THREE.WebGLRenderer({ canvas: this.canvas, antialias: true, powerPreference: 'high-performance' });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.5));
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.15;

    this.scene = new THREE.Scene();
    this.scene.background = new THREE.Color(0x161419);
    this.scene.fog = new THREE.FogExp2(0x161419, 0.0145);

    this.camera = new THREE.PerspectiveCamera(78, 16 / 9, 0.12, 160);
    this.scene.add(this.camera);

    // Lighting — warm dramatic dusk arena lighting
    const hemi = new THREE.HemisphereLight(0xc2c8dc, 0x2b2422, 0.85);
    this.scene.add(hemi);

    const sun = new THREE.DirectionalLight(0xffdfb8, 1.45);
    sun.position.set(28, 44, 22);
    sun.castShadow = true;
    sun.shadow.mapSize.set(1024, 1024);
    sun.shadow.camera.near = 5;
    sun.shadow.camera.far = 120;
    const d = 42;
    sun.shadow.camera.left = -d; sun.shadow.camera.right = d;
    sun.shadow.camera.top = d; sun.shadow.camera.bottom = -d;
    this.scene.add(sun);

    const rimLight = new THREE.PointLight(0xd92027, 2.2, 42);
    rimLight.position.set(0, 10, 0);
    this.scene.add(rimLight);
  }

  _addBox(x, y, z, w, h, d, mat, solid = true) {
    const mesh = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    mesh.position.set(x, y + h / 2, z);
    mesh.castShadow = true;
    mesh.receiveShadow = true;
    this.scene.add(mesh);
    if (solid) {
      this.colliders.push({
        minX: x - w / 2, maxX: x + w / 2,
        minY: y, maxY: y + h,
        minZ: z - d / 2, maxZ: z + d / 2,
      });
    }
    return mesh;
  }

  _addRamp(cx, cz, width, length, hLow, hHigh, dir) {
    // dir: 'N' (-z high), 'S' (+z high), 'E' (+x high), 'W' (-x high)
    const rise = hHigh - hLow;
    const diag = Math.hypot(length, rise);
    const mat = new THREE.MeshStandardMaterial({ map: makeGridTexture('#363432', '#232120', '#d49a2a', 2), roughness: 0.78 });
    const geo = new THREE.BoxGeometry(dir === 'N' || dir === 'S' ? width : diag, 0.35, dir === 'N' || dir === 'S' ? diag : width);
    const mesh = new THREE.Mesh(geo, mat);
    const slope = Math.atan2(rise, length);
    mesh.position.set(cx, (hLow + hHigh) / 2 - 0.16, cz);
    if (dir === 'N') mesh.rotation.x = slope;
    else if (dir === 'S') mesh.rotation.x = -slope;
    else if (dir === 'E') mesh.rotation.z = slope;
    else if (dir === 'W') mesh.rotation.z = -slope;
    mesh.receiveShadow = true;
    mesh.castShadow = true;
    this.scene.add(mesh);

    const halfW = (dir === 'N' || dir === 'S' ? width : length) / 2;
    const halfD = (dir === 'N' || dir === 'S' ? length : width) / 2;
    this.ramps.push({ minX: cx - halfW, maxX: cx + halfW, minZ: cz - halfD, maxZ: cz + halfD, dir, hLow, hHigh });
  }

  _buildArenaWorld() {
    const floorMat = new THREE.MeshStandardMaterial({ map: makeGridTexture('#292725', '#1b1a18', null, 18), roughness: 0.88 });
    const wallMat = new THREE.MeshStandardMaterial({ map: makeGridTexture('#2f2c2a', '#1d1b1a', '#b51c22', 8), roughness: 0.8 });
    const platMat = new THREE.MeshStandardMaterial({ map: makeGridTexture('#3a3734', '#262422', '#c82329', 3), roughness: 0.75 });
    const crateMat = new THREE.MeshStandardMaterial({ map: makeCrateTexture('#4a4338', '#d49a2a'), roughness: 0.7 });
    const redCrateMat = new THREE.MeshStandardMaterial({ map: makeCrateTexture('#542527', '#d92027'), roughness: 0.65 });
    const pillarMat = new THREE.MeshStandardMaterial({ color: 0x262930, roughness: 0.5, metalness: 0.55 });

    // 72x72m floor
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(ARENA_HALF * 2, ARENA_HALF * 2), floorMat);
    floor.rotation.x = -Math.PI / 2;
    floor.receiveShadow = true;
    this.scene.add(floor);

    // Outer perimeter arena walls (height 12m)
    const S = ARENA_HALF;
    this._addBox(0, 0, -S - 1, S * 2 + 4, 12, 2, wallMat);
    this._addBox(0, 0,  S + 1, S * 2 + 4, 12, 2, wallMat);
    this._addBox(-S - 1, 0, 0, 2, 12, S * 2, wallMat);
    this._addBox( S + 1, 0, 0, 2, 12, S * 2, wallMat);

    // CENTRAL ELEVATED COMBAT PLATFORM (14x14m, height 3.2m) + 4 Walkable Ramps
    this._addBox(0, 0, 0, 14, 3.2, 14, platMat);
    this._addRamp(0,  11.5, 4.6, 9, 0, 3.2, 'N');
    this._addRamp(0, -11.5, 4.6, 9, 0, 3.2, 'S');
    this._addRamp( 11.5, 0, 4.6, 9, 0, 3.2, 'W');
    this._addRamp(-11.5, 0, 4.6, 9, 0, 3.2, 'E');

    // 4 Corner Elevated Sniper Platforms (height 5.2m) + Ramps
    const corners = [
      { x: -24, z: -24, rx: -24, rz: -14.5, rdir: 'N' },
      { x:  24, z: -24, rx:  24, rz: -14.5, rdir: 'N' },
      { x: -24, z:  24, rx: -24, rz:  14.5, rdir: 'S' },
      { x:  24, z:  24, rx:  24, rz:  14.5, rdir: 'S' },
    ];
    corners.forEach((c) => {
      this._addBox(c.x, 0, c.z, 11, 5.2, 11, platMat);
      this._addRamp(c.rx, c.rz, 4.2, 9.5, 0, 5.2, c.rdir);
      // Corner cover wall on tower
      this._addBox(c.x, 5.2, c.z + (c.z < 0 ? 4.8 : -4.8), 6, 1.35, 0.7, pillarMat);
    });

    // Mid-courtyard shipping containers & cover bunkers (Wolfteam Pain Lab / Giriş layout!)
    const covers = [
      [-14, 0, -14, 4.2, 3.2, 2.4, redCrateMat],
      [ 14, 0, -14, 4.2, 3.2, 2.4, crateMat],
      [-14, 0,  14, 4.2, 3.2, 2.4, crateMat],
      [ 14, 0,  14, 4.2, 3.2, 2.4, redCrateMat],
      [0, 0, -25, 10, 3.6, 2.6, crateMat],
      [0, 0,  25, 10, 3.6, 2.6, crateMat],
      [-25, 0, 0, 2.6, 3.6, 10, redCrateMat],
      [ 25, 0, 0, 2.6, 3.6, 10, redCrateMat],
      // Tall industrial pillars framing the central platform
      [-7.5, 0, -7.5, 1.6, 11, 1.6, pillarMat],
      [ 7.5, 0, -7.5, 1.6, 11, 1.6, pillarMat],
      [-7.5, 0,  7.5, 1.6, 11, 1.6, pillarMat],
      [ 7.5, 0,  7.5, 1.6, 11, 1.6, pillarMat],
    ];
    covers.forEach(([x, y, z, w, h, d, m]) => this._addBox(x, y, z, w, h, d, m));

    // 4 Quake Jump / Bounce Pads launching you high onto towers!
    const padCoords = [[-19, 0], [19, 0], [0, -19], [0, 19]];
    const padMat = new THREE.MeshStandardMaterial({ color: 0xd92027, emissive: 0x991117, emissiveIntensity: 1.4, roughness: 0.3 });
    padCoords.forEach(([px, pz]) => {
      const pad = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.9, 0.25, 16), padMat);
      pad.position.set(px, 0.13, pz);
      this.scene.add(pad);
      this.bouncePads.push({ x: px, z: pz, y: 0.25, boostY: 16.5 });
    });

    // Pickups (Center 2X Quad Damage on platform + 4 Health packs)
    const pkDefs = [
      { x: 0, y: 4.1, z: 0, kind: 'quad' },
      { x: -24, y: 6.1, z: -24, kind: 'hp' },
      { x:  24, y: 6.1, z:  24, kind: 'hp' },
      { x: -16, y: 1.0, z:  16, kind: 'hp' },
      { x:  16, y: 1.0, z: -16, kind: 'hp' },
    ];
    pkDefs.forEach((pd) => {
      const isQuad = pd.kind === 'quad';
      const mesh = new THREE.Mesh(
        isQuad ? new THREE.OctahedronGeometry(0.65) : new THREE.BoxGeometry(0.75, 0.75, 0.75),
        new THREE.MeshStandardMaterial({
          color: isQuad ? 0xff2a32 : 0x3ec472,
          emissive: isQuad ? 0xa31218 : 0x166335,
          emissiveIntensity: 1.2,
          roughness: 0.25,
        })
      );
      mesh.position.set(pd.x, pd.y, pd.z);
      this.scene.add(mesh);
      this.pickups.push({ ...pd, mesh, respawnAt: 0 });
    });
  }

  _buildSelfModels() {
    // Self 3rd-person avatar (shown in Wolf mode!)
    this.selfPivot = new THREE.Group();
    this.selfFlipGroup = new THREE.Group();
    this.selfFlipGroup.position.y = 1.05; // pivot around chest center for 360° somersault!
    this.selfWolfMesh = createWerewolfModel();
    this.selfWolfMesh.position.y = -1.05;
    this.selfFlipGroup.add(this.selfWolfMesh);
    this.selfPivot.add(this.selfFlipGroup);
    this.selfPivot.visible = false;
    this.scene.add(this.selfPivot);

    // First-person 3D weapon viewmodel attached to camera (Human mode)
    this.fpWeaponGrp = new THREE.Group();
    const gunBodyMat = new THREE.MeshStandardMaterial({ color: 0x222429, roughness: 0.4, metalness: 0.65 });
    const gunAccMat = new THREE.MeshStandardMaterial({ color: 0xd92027, roughness: 0.35, metalness: 0.5 });

    this.fpRifle = new THREE.Group();
    const rMain = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.14, 0.72), gunBodyMat);
    const rBarrel = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.025, 0.35, 8), gunBodyMat);
    rBarrel.rotation.x = Math.PI / 2;
    rBarrel.position.set(0, 0.02, -0.45);
    const rStripe = new THREE.Mesh(new THREE.BoxGeometry(0.116, 0.03, 0.25), gunAccMat);
    rStripe.position.set(0, 0.04, -0.1);
    this.fpRifle.add(rMain, rBarrel, rStripe);

    this.fpRocket = new THREE.Group();
    const rlTube = new THREE.Mesh(new THREE.CylinderGeometry(0.095, 0.095, 0.92, 12), gunBodyMat);
    rlTube.rotation.x = Math.PI / 2;
    const rlRing = new THREE.Mesh(new THREE.CylinderGeometry(0.105, 0.105, 0.12, 12), gunAccMat);
    rlRing.rotation.x = Math.PI / 2;
    rlRing.position.z = -0.35;
    this.fpRocket.add(rlTube, rlRing);
    this.fpRocket.visible = false;

    this.muzzleFlash = new THREE.Mesh(
      new THREE.SphereGeometry(0.14, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffcc44 })
    );
    this.muzzleFlash.position.set(0, 0.02, -0.68);
    this.muzzleFlash.visible = false;

    this.fpWeaponGrp.add(this.fpRifle, this.fpRocket, this.muzzleFlash);
    this.fpWeaponGrp.position.set(0.32, -0.28, -0.58);
    this.camera.add(this.fpWeaponGrp);
  }

  _randomSpawn() {
    const pts = [
      [-28, 0.1, -10], [28, 0.1, -10], [-28, 0.1, 10], [28, 0.1, 10],
      [-10, 0.1, -28], [10, 0.1, -28], [-10, 0.1, 28], [10, 0.1, 28],
      [0, 3.3, 4], [-24, 5.3, -24], [24, 5.3, 24],
    ];
    const p = pts[Math.floor(Math.random() * pts.length)];
    return { x: p[0], y: p[1], z: p[2] };
  }

  _resetPlayer() {
    const sp = this._randomSpawn();
    this.player = {
      x: sp.x, y: sp.y, z: sp.z,
      vx: 0, vy: 0, vz: 0,
      yaw: Math.atan2(-sp.x, -sp.z),
      pitch: 0,
      grounded: false,
      jumpsUsed: 0,
      flipProgress: 0, // >0 while executing 360° mid-air somersault!
      mode: 'human',   // 'human' (1st person) | 'wolf' (3rd person)
      weapon: 1,       // 1 rifle, 2 rocket
      hp: 100,
      maxHp: 100,
      kills: this.player?.kills || 0,
      deaths: this.player?.deaths || 0,
      streak: 0,
      fireCd: 0,
      lungeCd: 0,
      transformCd: 0,
      quadUntil: 0,
      recoil: 0,
      swingAnim: 0,
      runPhase: 0,
      damageFlash: 0,
      hitFlash: 0,
    };
    this._syncCameraModeVisuals();
  }

  _spawnBots() {
    this.bots.forEach((b) => this.scene.remove(b.group));
    this.bots = BOT_NAMES.map((name, idx) => {
      const sp = this._randomSpawn();
      const isWolf = idx % 2 === 0;
      const group = new THREE.Group();
      const mesh = isWolf ? createWerewolfModel() : createHumanModel(idx === 1 ? 0x3b5978 : 0x5c4738);
      const label = makeNameSprite(name, isWolf);
      label.position.y = isWolf ? 2.55 : 2.35;
      group.add(mesh, label);
      group.position.set(sp.x, sp.y, sp.z);
      this.scene.add(group);
      return {
        id: `bot_${idx}`,
        name,
        x: sp.x, y: sp.y, z: sp.z,
        vx: 0, vy: 0, vz: 0,
        yaw: 0,
        mode: isWolf ? 'wolf' : 'human',
        hp: isWolf ? 230 : 100,
        maxHp: isWolf ? 230 : 100,
        fireCd: 0.7 + idx * 0.25,
        strafeDir: idx % 2 === 0 ? 1 : -1,
        strafeTimer: 1.5,
        jumpTimer: 1.0 + idx * 0.6,
        runPhase: idx,
        group,
        mesh,
      };
    });
  }

  start() {
    if (this.running) return;
    this.running = true;
    this.player = { kills: 0, deaths: 0 };
    this._resetPlayer();
    this._spawnBots();
    this._clearProjectiles();
    this._resize();
    this.lastTs = performance.now();
    this._updateHud();
    this._loop(this.lastTs);
  }

  stop() {
    this.running = false;
    if (this.rafId) cancelAnimationFrame(this.rafId);
    this.rafId = null;
    this.keys.clear();
    this.mouseDown = false;
    if (document.pointerLockElement === this.canvas) document.exitPointerLock?.();
  }

  _clearProjectiles() {
    this.rockets.forEach((r) => this.scene.remove(r.mesh));
    this.rockets = [];
    this.explosions.forEach((e) => this.scene.remove(e.mesh));
    this.explosions = [];
  }

  _resize() {
    const rect = this.canvas.parentElement?.getBoundingClientRect();
    if (!rect || rect.width < 10) return;
    this.renderer.setSize(rect.width, rect.height, false);
    this.camera.aspect = rect.width / rect.height;
    this.camera.updateProjectionMatrix();
  }

  _bindInputs() {
    window.addEventListener('resize', () => { if (this.running) this._resize(); });

    this.canvas.addEventListener('click', () => {
      if (!this.running) return;
      if (document.pointerLockElement !== this.canvas) this.canvas.requestPointerLock?.();
    });

    document.addEventListener('pointerlockchange', () => {
      this.pointerLocked = document.pointerLockElement === this.canvas;
      this.hud.lockPrompt?.classList.toggle('hidden', this.pointerLocked);
    });

    document.addEventListener('mousemove', (e) => {
      if (!this.running || !this.pointerLocked) return;
      this.player.yaw -= e.movementX * 0.0024;
      this.player.pitch = Math.max(-1.18, Math.min(1.18, this.player.pitch - e.movementY * 0.0022));
    });

    this.canvas.addEventListener('mousedown', (e) => {
      if (!this.running || !this.pointerLocked) return;
      if (e.button === 0) {
        this.mouseDown = true;
        this._primaryAttack();
      } else if (e.button === 2) {
        this._secondaryAction();
      }
    });
    this.canvas.addEventListener('contextmenu', (e) => e.preventDefault());
    window.addEventListener('mouseup', () => { this.mouseDown = false; });

    document.addEventListener('keydown', (e) => {
      if (!this.running) return;
      if (['INPUT', 'TEXTAREA'].includes(document.activeElement?.tagName)) return;
      const isNewPress = !this.keys.has(e.code);
      this.keys.add(e.code);
      if (!isNewPress) return;

      if (e.code === 'Digit1') {
        if (this.player.mode === 'wolf') this._toggleWolfMode();
        this.player.weapon = 1;
        this._syncCameraModeVisuals();
        this._updateHud();
      } else if (e.code === 'Digit2') {
        if (this.player.mode === 'wolf') this._toggleWolfMode();
        this.player.weapon = 2;
        this._syncCameraModeVisuals();
        this._updateHud();
      } else if (e.code === 'Digit3' || e.code === 'KeyQ' || e.code === 'KeyE') {
        this._toggleWolfMode();
      } else if (e.code === 'Space') {
        e.preventDefault();
        this._handleJumpOrDoubleFlip();
      }
    });

    document.addEventListener('keyup', (e) => this.keys.delete(e.code));
  }

  _syncCameraModeVisuals() {
    const isWolf = this.player.mode === 'wolf';
    this.selfPivot.visible = isWolf;
    this.fpWeaponGrp.visible = !isWolf;
    this.fpRifle.visible = !isWolf && this.player.weapon === 1;
    this.fpRocket.visible = !isWolf && this.player.weapon === 2;
    this.camera.fov = isWolf ? 86 : 76;
    this.camera.updateProjectionMatrix();
    this.scene.fog.color.setHex(isWolf ? 0x220d10 : 0x161419);
    this.scene.background.setHex(isWolf ? 0x220d10 : 0x161419);
  }

  _toggleWolfMode() {
    if (this.player.transformCd > 0) return;
    this.player.transformCd = 0.55;
    if (this.player.mode === 'human') {
      const ratio = this.player.hp / this.player.maxHp;
      this.player.mode = 'wolf';
      this.player.maxHp = 260;
      this.player.hp = Math.min(260, Math.max(140, Math.round(ratio * 260 + 50)));
      this.audio.howl();
      this._announce('KURT MODU (3RD PERSON)');
    } else {
      const ratio = this.player.hp / this.player.maxHp;
      this.player.mode = 'human';
      this.player.maxHp = 100;
      this.player.hp = Math.max(25, Math.round(ratio * 100));
      this.player.flipProgress = 0;
      this._announce('İNSAN MODU');
    }
    this._syncCameraModeVisuals();
    this._updateHud();
  }

  // DOUBLE SPACE -> 360° MID-AIR SOMERSAULT FLIP!
  _handleJumpOrDoubleFlip() {
    const p = this.player;
    if (p.grounded) {
      p.vy = p.mode === 'wolf' ? 11.4 : 9.4;
      p.grounded = false;
      p.jumpsUsed = 1;
    } else if (p.jumpsUsed === 1) {
      // Second Space press in mid-air -> 360° frontflip somersault + forward air boost!
      p.jumpsUsed = 2;
      p.vy = p.mode === 'wolf' ? 11.2 : 8.6;
      p.flipProgress = 0.001;
      const boost = p.mode === 'wolf' ? 11.5 : 6.5;
      p.vx += -Math.sin(p.yaw) * boost;
      p.vz += -Math.cos(p.yaw) * boost;
      this.audio.flip();
      if (p.mode === 'wolf') this._announce('TAKLA!');
    }
  }

  _wolfLunge() {
    const p = this.player;
    if (p.lungeCd > 0) return;
    p.lungeCd = 1.4;
    const fx = -Math.sin(p.yaw) * Math.cos(p.pitch);
    const fy = Math.sin(p.pitch) * 0.6 + 0.35;
    const fz = -Math.cos(p.yaw) * Math.cos(p.pitch);
    p.vx += fx * 24;
    p.vy = Math.max(p.vy, fy * 13);
    p.vz += fz * 24;
    p.grounded = false;
    p.swingAnim = 0.4;
    p.flipProgress = 0.001;
    this.audio.claw();
    this._meleeCheck(4.2, 95 * this._dmgMult(), 'Kurt Atlayışı');
  }

  _secondaryAction() {
    if (this.player.mode === 'wolf') this._wolfLunge();
    else {
      this.player.weapon = this.player.weapon === 1 ? 2 : 1;
      this._syncCameraModeVisuals();
      this._updateHud();
    }
  }

  _dmgMult() { return performance.now() < this.player.quadUntil ? 2 : 1; }

  _getLookDirection() {
    const dir = new THREE.Vector3(0, 0, -1);
    dir.applyEuler(new THREE.Euler(this.player.pitch, this.player.yaw, 0, 'YXZ'));
    return dir.normalize();
  }

  _primaryAttack() {
    const p = this.player;
    if (p.fireCd > 0) return;
    const mult = this._dmgMult();

    if (p.mode === 'wolf') {
      p.fireCd = 0.32;
      p.swingAnim = 0.3;
      this.audio.claw();
      this._meleeCheck(3.4, 70 * mult, 'Kurt Pençesi');
      return;
    }

    if (p.weapon === 1) {
      p.fireCd = 0.11;
      p.recoil = 0.16;
      this.muzzleFlash.visible = true;
      setTimeout(() => { this.muzzleFlash.visible = false; }, 45);
      this.audio.shoot();
      this._hitscanShoot(22 * mult, 'Tüfek');
    } else {
      p.fireCd = 0.65;
      p.recoil = 0.3;
      this.muzzleFlash.visible = true;
      setTimeout(() => { this.muzzleFlash.visible = false; }, 75);
      this.audio.rocket();
      const dir = this._getLookDirection();
      const ox = p.x + dir.x * 1.1;
      const oy = p.y + 1.55 + dir.y * 1.1;
      const oz = p.z + dir.z * 1.1;
      this._spawnRocket('self', this.cb.getSelfName?.() || 'Sen', ox, oy, oz, dir.x, dir.y, dir.z, 95 * mult);
      this.cb.onSendArenaEvent?.({ kind: 'rocket', x: ox, y: oy, z: oz, dx: dir.x, dy: dir.y, dz: dir.z });
    }
  }

  _spawnRocket(ownerId, ownerName, x, y, z, dx, dy, dz, dmg) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.26, 8, 8),
      new THREE.MeshBasicMaterial({ color: 0xffaa22 })
    );
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.rockets.push({ ownerId, ownerName, x, y, z, dx, dy, dz, speed: 34, dmg, life: 3.0, mesh });
  }

  _spawnExplosionVisual(x, y, z) {
    const mesh = new THREE.Mesh(
      new THREE.SphereGeometry(0.6, 10, 10),
      new THREE.MeshBasicMaterial({ color: 0xff5511, transparent: true, opacity: 0.85 })
    );
    mesh.position.set(x, y, z);
    this.scene.add(mesh);
    this.explosions.push({ mesh, age: 0, maxAge: 0.32 });
  }

  _getAllTargets() {
    const list = this.bots.map((b) => ({ ...b, isBot: true, ref: b }));
    this.remotePlayers.forEach((rp, id) => {
      if (performance.now() - rp.lastSeen < 5000) {
        list.push({ ...rp, id, isBot: false, ref: rp });
      }
    });
    return list;
  }

  _meleeCheck(range, dmg, label) {
    const p = this.player;
    const fwdX = -Math.sin(p.yaw);
    const fwdZ = -Math.cos(p.yaw);
    let hit = false;
    for (const t of this._getAllTargets()) {
      const dx = t.x - p.x, dy = t.y - p.y, dz = t.z - p.z;
      const dist = Math.hypot(dx, dy, dz);
      if (dist > range) continue;
      const dot = (dx * fwdX + dz * fwdZ) / Math.max(0.01, Math.hypot(dx, dz));
      if (dot > 0.25) {
        this._damageTarget(t, dmg, label);
        hit = true;
      }
    }
    if (hit) {
      p.hitFlash = 0.18;
      this.audio.hitmarker();
    }
  }

  _hitscanShoot(dmg, label) {
    const origin = new THREE.Vector3(this.player.x, this.player.y + 1.62, this.player.z);
    const dir = this._getLookDirection();
    let best = null;
    let bestDist = 85;

    for (const t of this._getAllTargets()) {
      const center = new THREE.Vector3(t.x, t.y + 1.15, t.z);
      const toT = center.clone().sub(origin);
      const proj = toT.dot(dir);
      if (proj < 0.3 || proj > bestDist) continue;
      const closest = origin.clone().addScaledVector(dir, proj);
      const perpDist = closest.distanceTo(center);
      const hitRad = t.mode === 'wolf' ? 0.95 : 0.72;
      if (perpDist <= hitRad) {
        best = t;
        bestDist = proj;
      }
    }

    if (best) {
      this._damageTarget(best, dmg, label);
      this.player.hitFlash = 0.16;
      this.audio.hitmarker();
    }
  }

  _damageTarget(t, dmg, weaponLabel) {
    const killerName = this.cb.getSelfName?.() || 'Sen';
    if (t.isBot) {
      t.ref.hp -= dmg;
      if (t.ref.hp <= 0) {
        this.player.kills += 1;
        this.player.streak += 1;
        this._pushKillFeed(killerName, t.ref.name, weaponLabel);
        if (this.player.streak === 2) this._announce('DOUBLE KILL');
        else if (this.player.streak === 3) this._announce('TRIPLE KILL');
        else if (this.player.streak >= 5) this._announce('KURT KATLİAMI');
        // Respawn bot
        const sp = this._randomSpawn();
        t.ref.x = sp.x; t.ref.y = sp.y; t.ref.z = sp.z;
        t.ref.hp = t.ref.maxHp;
        this._updateHud();
      }
    } else {
      this.cb.onSendArenaEvent?.({
        kind: 'damage',
        targetId: t.id,
        dmg: Math.round(dmg),
        weapon: weaponLabel,
        attackerName: killerName,
      });
    }
  }

  _takeSelfDamage(dmg, attackerName, weaponLabel) {
    this.player.hp -= dmg;
    this.player.damageFlash = 0.3;
    if (this.player.hp <= 0) {
      this.player.deaths += 1;
      const myName = this.cb.getSelfName?.() || 'Sen';
      this._pushKillFeed(attackerName, myName, weaponLabel);
      this.cb.onSendArenaEvent?.({ kind: 'kill', killerName: attackerName, victimName: myName, weapon: weaponLabel });
      this._resetPlayer();
    }
    this._updateHud();
  }

  // ---- P2P MULTIPLAYER ----
  handleRemoteState(peerId, data) {
    if (!peerId || !data) return;
    let rp = this.remotePlayers.get(peerId);
    const mode = data.mode || 'human';
    if (!rp || rp.mode !== mode) {
      if (rp?.group) this.scene.remove(rp.group);
      const group = new THREE.Group();
      const flipGrp = new THREE.Group();
      flipGrp.position.y = 1.05;
      const mesh = mode === 'wolf' ? createWerewolfModel() : createHumanModel(0x4e9a75);
      mesh.position.y = -1.05;
      flipGrp.add(mesh);
      const label = makeNameSprite(data.name || 'Oyuncu', mode === 'wolf');
      label.position.y = mode === 'wolf' ? 2.55 : 2.35;
      group.add(flipGrp, label);
      this.scene.add(group);
      rp = { id: peerId, group, flipGrp, mesh, mode, name: data.name || 'Oyuncu' };
      this.remotePlayers.set(peerId, rp);
    }
    rp.x = data.x; rp.y = data.y ?? 0; rp.z = data.z ?? 0;
    rp.yaw = data.yaw ?? 0;
    rp.hp = data.hp ?? 100;
    rp.flip = data.flip ?? 0;
    rp.lastSeen = performance.now();
    rp.group.position.set(rp.x, rp.y, rp.z);
    rp.group.rotation.y = rp.yaw;
    rp.flipGrp.rotation.x = -rp.flip * Math.PI * 2;
  }

  handleRemoteEvent(peerId, selfPeerId, ev) {
    if (!ev || !this.running) return;
    if (ev.kind === 'damage' && ev.targetId === selfPeerId) {
      this._takeSelfDamage(ev.dmg || 20, ev.attackerName || 'Oyuncu', ev.weapon || 'Tüfek');
    } else if (ev.kind === 'rocket') {
      this._spawnRocket(peerId, ev.ownerName || 'Oyuncu', ev.x, ev.y, ev.z, ev.dx, ev.dy, ev.dz, 80);
    } else if (ev.kind === 'kill') {
      this._pushKillFeed(ev.killerName, ev.victimName, ev.weapon);
      if (ev.killerName === (this.cb.getSelfName?.() || '')) {
        this.player.kills += 1;
        this._updateHud();
      }
    }
  }

  _pushKillFeed(killer, victim, weapon) {
    this.killFeed.unshift(`${killer} [${weapon}] ${victim}`);
    this.killFeed = this.killFeed.slice(0, 5);
    if (this.hud.killFeed) {
      this.hud.killFeed.innerHTML = this.killFeed.map((t) => `<div class="arena-kf-row">${escapeHtml(t)}</div>`).join('');
    }
  }

  _announce(text) {
    if (!this.hud.banner) return;
    this.hud.banner.textContent = text;
    this.hud.banner.classList.remove('hidden');
    clearTimeout(this._bannerTimer);
    this._bannerTimer = setTimeout(() => this.hud.banner?.classList.add('hidden'), 1200);
  }

  _updateHud() {
    if (!this.hud.hpVal) return;
    this.hud.hpVal.textContent = String(Math.max(0, Math.round(this.player.hp)));
    this.hud.modeLabel.textContent = this.player.mode === 'wolf' ? 'KURT · 3RD' : (this.player.weapon === 2 ? 'ROKET' : 'TÜFEK');
    this.hud.modeLabel.className = `arena-mode-tag ${this.player.mode}`;
    this.hud.scoreVal.textContent = `${this.player.kills} / ${this.player.deaths}`;
  }

  // ---- 3D COLLISION & RAMP HEIGHT ----
  _getFloorHeightAt(x, z, curY) {
    let floorY = 0;
    // Check walkable ramps
    for (const r of this.ramps) {
      if (x >= r.minX - 0.3 && x <= r.maxX + 0.3 && z >= r.minZ - 0.3 && z <= r.maxZ + 0.3) {
        let t = 0;
        if (r.dir === 'N') t = (r.maxZ - z) / (r.maxZ - r.minZ);
        else if (r.dir === 'S') t = (z - r.minZ) / (r.maxZ - r.minZ);
        else if (r.dir === 'E') t = (x - r.minX) / (r.maxX - r.minX);
        else if (r.dir === 'W') t = (r.maxX - x) / (r.maxX - r.minX);
        t = Math.max(0, Math.min(1, t));
        const rh = r.hLow + t * (r.hHigh - r.hLow);
        if (rh <= curY + 1.15) floorY = Math.max(floorY, rh);
      }
    }
    // Check flat box tops
    const rad = 0.48;
    for (const b of this.colliders) {
      if (x + rad > b.minX && x - rad < b.maxX && z + rad > b.minZ && z - rad < b.maxZ) {
        if (b.maxY <= curY + 0.85) floorY = Math.max(floorY, b.maxY);
      }
    }
    return floorY;
  }

  _resolveHorizontalCollision(ent, rad = 0.52) {
    const bound = ARENA_HALF - 0.7;
    ent.x = Math.max(-bound, Math.min(bound, ent.x));
    ent.z = Math.max(-bound, Math.min(bound, ent.z));
    for (const b of this.colliders) {
      if (ent.y + 1.85 <= b.minY || ent.y >= b.maxY - 0.55) continue;
      if (ent.x + rad > b.minX && ent.x - rad < b.maxX && ent.z + rad > b.minZ && ent.z - rad < b.maxZ) {
        const penL = (ent.x + rad) - b.minX;
        const penR = b.maxX - (ent.x - rad);
        const penT = (ent.z + rad) - b.minZ;
        const penB = b.maxZ - (ent.z - rad);
        const m = Math.min(penL, penR, penT, penB);
        if (m === penL) ent.x -= penL;
        else if (m === penR) ent.x += penR;
        else if (m === penT) ent.z -= penT;
        else ent.z += penB;
      }
    }
  }

  // ---- MAIN LOOP ----
  _loop(ts) {
    if (!this.running) return;
    const dt = Math.min(0.05, (ts - this.lastTs) / 1000);
    this.lastTs = ts;

    this._updatePlayer(dt, ts);
    this._updateBots(dt);
    this._updateRocketsAndFx(dt);
    this._updatePickups(ts);
    this._updateCameraAndViewModel(dt);

    // Prune stale remote players
    this.remotePlayers.forEach((rp, id) => {
      if (ts - rp.lastSeen > 7000) {
        this.scene.remove(rp.group);
        this.remotePlayers.delete(id);
      }
    });

    this.renderer.render(this.scene, this.camera);

    // P2P 3D sync (~18 Hz)
    this.netSyncAccum += dt;
    if (this.netSyncAccum >= 0.055) {
      this.netSyncAccum = 0;
      this.cb.onSendArenaState?.({
        name: this.cb.getSelfName?.() || 'Oyuncu',
        x: Number(this.player.x.toFixed(2)),
        y: Number(this.player.y.toFixed(2)),
        z: Number(this.player.z.toFixed(2)),
        yaw: Number(this.player.yaw.toFixed(2)),
        mode: this.player.mode,
        hp: Math.round(this.player.hp),
        flip: Number(this.player.flipProgress.toFixed(2)),
      });
    }

    this.rafId = requestAnimationFrame((t) => this._loop(t));
  }

  _updatePlayer(dt) {
    const p = this.player;
    p.fireCd = Math.max(0, p.fireCd - dt);
    p.lungeCd = Math.max(0, p.lungeCd - dt);
    p.transformCd = Math.max(0, p.transformCd - dt);
    p.recoil = Math.max(0, p.recoil - dt * 1.6);
    p.swingAnim = Math.max(0, p.swingAnim - dt * 2.2);
    p.damageFlash = Math.max(0, p.damageFlash - dt * 1.8);
    p.hitFlash = Math.max(0, p.hitFlash - dt * 2.6);

    if (this.mouseDown && this.pointerLocked && p.fireCd <= 0) this._primaryAttack();

    let fwd = 0, strafe = 0;
    if (this.keys.has('KeyW') || this.keys.has('ArrowUp')) fwd += 1;
    if (this.keys.has('KeyS') || this.keys.has('ArrowDown')) fwd -= 1;
    if (this.keys.has('KeyD') || this.keys.has('ArrowRight')) strafe += 1;
    if (this.keys.has('KeyA') || this.keys.has('ArrowLeft')) strafe -= 1;

    const moveSpd = p.mode === 'wolf' ? 14.2 : 9.8;
    const len = Math.hypot(fwd, strafe) || 1;
    const fx = -Math.sin(p.yaw), fz = -Math.cos(p.yaw);
    const rx = Math.cos(p.yaw), rz = -Math.sin(p.yaw);

    const wishX = ((fx * fwd + rx * strafe) / len) * moveSpd;
    const wishZ = ((fz * fwd + rz * strafe) / len) * moveSpd;

    p.vx *= Math.pow(0.03, dt);
    p.vz *= Math.pow(0.03, dt);

    p.x += (wishX + p.vx) * dt;
    p.z += (wishZ + p.vz) * dt;
    this._resolveHorizontalCollision(p, 0.55);

    // Gravity + walkable floor/ramp landing
    p.vy -= 26.0 * dt;
    p.y += p.vy * dt;
    const floorY = this._getFloorHeightAt(p.x, p.z, p.y);
    if (p.y <= floorY) {
      p.y = floorY;
      p.vy = 0;
      p.grounded = true;
      p.jumpsUsed = 0;
    } else {
      p.grounded = false;
    }

    // Quake Bounce Pads!
    for (const bp of this.bouncePads) {
      if (Math.hypot(p.x - bp.x, p.z - bp.z) < 1.85 && p.y < 0.8) {
        p.vy = bp.boostY;
        p.grounded = false;
        p.jumpsUsed = 1;
        this.audio.bounce();
      }
    }

    // Mid-air 360° Somersault Flip animation
    if (p.flipProgress > 0) {
      p.flipProgress += dt * 2.3;
      if (p.flipProgress >= 1) p.flipProgress = 0;
    }

    if (Math.hypot(fwd, strafe) > 0.1) {
      p.runPhase += dt * (p.mode === 'wolf' ? 14 : 10);
    }

    // Animate own 3D werewolf body in Third-Person
    this.selfPivot.position.set(p.x, p.y, p.z);
    this.selfPivot.rotation.y = p.yaw;
    this.selfFlipGroup.rotation.x = -p.flipProgress * Math.PI * 2;
    this._animateCharacterLimbs(this.selfWolfMesh, p.runPhase, p.swingAnim);
  }

  _animateCharacterLimbs(mesh, phase, swing = 0) {
    const u = mesh?.userData;
    if (!u) return;
    const s = Math.sin(phase) * 0.65;
    if (u.leftLeg) u.leftLeg.rotation.x = s;
    if (u.rightLeg) u.rightLeg.rotation.x = -s;
    if (u.leftArm) u.leftArm.rotation.x = -s * 0.6 - swing * 2.8;
    if (u.rightArm) u.rightArm.rotation.x = s * 0.6 - swing * 2.8;
    if (u.tail) u.tail.rotation.z = Math.sin(phase * 1.3) * 0.35;
  }

  _updateCameraAndViewModel() {
    const p = this.player;
    if (p.mode === 'wolf') {
      // TRUE WOLFTEAM THIRD-PERSON OVER-THE-SHOULDER CAMERA!
      const camDist = 4.6;
      const shoulderOffset = 0.65;
      const dir = this._getLookDirection();
      const target = new THREE.Vector3(p.x, p.y + 1.85, p.z);
      const right = new THREE.Vector3(Math.cos(p.yaw), 0, -Math.sin(p.yaw));
      const idealPos = target.clone().addScaledVector(dir, -camDist).addScaledVector(right, shoulderOffset);
      // Keep camera inside arena walls & above floor
      idealPos.x = Math.max(-ARENA_HALF + 0.6, Math.min(ARENA_HALF - 0.6, idealPos.x));
      idealPos.z = Math.max(-ARENA_HALF + 0.6, Math.min(ARENA_HALF - 0.6, idealPos.z));
      idealPos.y = Math.max(0.55, idealPos.y);
      this.camera.position.copy(idealPos);
      this.camera.lookAt(target.clone().addScaledVector(dir, 14));
    } else {
      // First-Person camera
      const bob = p.grounded ? Math.sin(p.runPhase) * 0.05 : 0;
      this.camera.position.set(p.x, p.y + 1.65 + bob, p.z);
      this.camera.rotation.order = 'YXZ';
      this.camera.rotation.y = p.yaw;
      this.camera.rotation.x = p.pitch - (p.flipProgress > 0 ? p.flipProgress * Math.PI * 2 : 0);
      this.camera.rotation.z = 0;

      // Weapon recoil & bob
      this.fpWeaponGrp.position.set(0.32 + Math.cos(p.runPhase) * 0.015, -0.28 + Math.abs(bob) * 0.3, -0.58 + p.recoil * 0.35);
      this.fpWeaponGrp.rotation.x = p.recoil * 0.65;
    }

    // Crosshair hitmarker / damage CSS tint on canvas parent
    if (this.hud.crosshair) {
      this.hud.crosshair.classList.toggle('hit', p.hitFlash > 0);
      this.hud.crosshair.classList.toggle('wolf', p.mode === 'wolf');
    }
    if (this.hud.dmgVignette) {
      this.hud.dmgVignette.style.opacity = String(Math.min(0.8, p.damageFlash * 2.2));
    }
  }

  _updateBots(dt) {
    for (const b of this.bots) {
      b.fireCd = Math.max(0, b.fireCd - dt);
      b.strafeTimer -= dt;
      b.jumpTimer -= dt;
      if (b.strafeTimer <= 0) {
        b.strafeDir *= -1;
        b.strafeTimer = 1.4 + Math.random() * 1.8;
      }

      const dx = this.player.x - b.x;
      const dz = this.player.z - b.z;
      const dist = Math.hypot(dx, dz) || 0.01;
      b.yaw = Math.atan2(-dx, -dz);

      const spd = b.mode === 'wolf' ? 8.4 : 5.2;
      const chase = b.mode === 'wolf' ? (dist > 2.2 ? 1 : 0) : (dist > 11 ? 1 : dist < 5 ? -0.5 : 0.15);
      const fx = -Math.sin(b.yaw), fz = -Math.cos(b.yaw);
      const rx = Math.cos(b.yaw), rz = -Math.sin(b.yaw);

      b.x += (fx * chase + rx * b.strafeDir * 0.55) * spd * dt;
      b.z += (fz * chase + rz * b.strafeDir * 0.55) * spd * dt;
      this._resolveHorizontalCollision(b, 0.55);

      b.vy -= 26 * dt;
      b.y += b.vy * dt;
      const fy = this._getFloorHeightAt(b.x, b.z, b.y);
      if (b.y <= fy) {
        b.y = fy;
        b.vy = 0;
        if (b.jumpTimer <= 0) {
          b.vy = b.mode === 'wolf' ? 10.5 : 8.0;
          b.jumpTimer = 2.0 + Math.random() * 2.5;
        }
      }

      b.runPhase += dt * (b.mode === 'wolf' ? 11 : 7.5);
      b.group.position.set(b.x, b.y, b.z);
      b.group.rotation.y = b.yaw;
      this._animateCharacterLimbs(b.mesh, b.runPhase, 0);

      if (b.fireCd <= 0) {
        if (b.mode === 'wolf' && dist < 3.0 && Math.abs(this.player.y - b.y) < 2.2) {
          b.fireCd = 1.05;
          this._takeSelfDamage(22, b.name, 'Kurt Pençesi');
        } else if (b.mode === 'human' && dist < 24) {
          b.fireCd = 1.4 + Math.random() * 0.8;
          if (Math.random() < 0.38) this._takeSelfDamage(10, b.name, 'Tüfek');
        }
      }
    }
  }

  _updateRocketsAndFx(dt) {
    for (let i = this.rockets.length - 1; i >= 0; i--) {
      const r = this.rockets[i];
      r.life -= dt;
      r.x += r.dx * r.speed * dt;
      r.y += r.dy * r.speed * dt;
      r.z += r.dz * r.speed * dt;
      r.mesh.position.set(r.x, r.y, r.z);

      let hit = r.life <= 0 || r.y <= 0.1 || Math.abs(r.x) > ARENA_HALF || Math.abs(r.z) > ARENA_HALF;
      if (!hit) {
        for (const b of this.colliders) {
          if (r.x > b.minX && r.x < b.maxX && r.y > b.minY && r.y < b.maxY && r.z > b.minZ && r.z < b.maxZ) {
            hit = true; break;
          }
        }
      }
      if (!hit && r.ownerId === 'self') {
        for (const t of this._getAllTargets()) {
          if (Math.hypot(t.x - r.x, (t.y + 1.1) - r.y, t.z - r.z) < 1.25) { hit = true; break; }
        }
      }
      if (hit) {
        this._explodeRocket(r);
        this.scene.remove(r.mesh);
        this.rockets.splice(i, 1);
      }
    }

    for (let i = this.explosions.length - 1; i >= 0; i--) {
      const ex = this.explosions[i];
      ex.age += dt;
      const k = ex.age / ex.maxAge;
      const sc = 1 + k * 5.2;
      ex.mesh.scale.set(sc, sc, sc);
      ex.mesh.material.opacity = Math.max(0, 0.85 * (1 - k));
      if (ex.age >= ex.maxAge) {
        this.scene.remove(ex.mesh);
        this.explosions.splice(i, 1);
      }
    }
  }

  _explodeRocket(r) {
    this.audio.boom();
    this._spawnExplosionVisual(r.x, r.y, r.z);
    const rad = 5.2;
    if (r.ownerId === 'self') {
      let hitAny = false;
      for (const t of this._getAllTargets()) {
        const d = Math.hypot(t.x - r.x, (t.y + 1) - r.y, t.z - r.z);
        if (d < rad) {
          this._damageTarget(t, r.dmg * (1 - (d / rad) * 0.65), 'Roket');
          hitAny = true;
        }
      }
      if (hitAny) { this.player.hitFlash = 0.2; this.audio.hitmarker(); }
      // Quake Rocket Jump!
      const sd = Math.hypot(this.player.x - r.x, (this.player.y + 1) - r.y, this.player.z - r.z);
      if (sd < 4.5 && sd > 0.01) {
        const push = (1 - sd / 4.5) * 16;
        this.player.vx += ((this.player.x - r.x) / sd) * push;
        this.player.vz += ((this.player.z - r.z) / sd) * push;
        this.player.vy = Math.max(this.player.vy, 11.5);
        this.player.grounded = false;
      }
    } else {
      const sd = Math.hypot(this.player.x - r.x, (this.player.y + 1) - r.y, this.player.z - r.z);
      if (sd < rad) this._takeSelfDamage(Math.round(65 * (1 - (sd / rad) * 0.6)), r.ownerName, 'Roket');
    }
  }

  _updatePickups(ts) {
    for (const pk of this.pickups) {
      const active = ts >= pk.respawnAt;
      pk.mesh.visible = active;
      if (!active) continue;
      pk.mesh.rotation.y = ts * 0.0025;
      pk.mesh.position.y = pk.y + Math.sin(ts * 0.004) * 0.18;
      if (Math.hypot(this.player.x - pk.x, this.player.y + 1 - pk.y, this.player.z - pk.z) < 1.5) {
        if (pk.kind === 'hp' && this.player.hp < this.player.maxHp) {
          this.player.hp = Math.min(this.player.maxHp, this.player.hp + 60);
          pk.respawnAt = ts + 12000;
          this._announce('+60 CAN');
          this._updateHud();
        } else if (pk.kind === 'quad') {
          this.player.quadUntil = ts + 14000;
          pk.respawnAt = ts + 22000;
          this._announce('2X HASAR');
        }
      }
    }
  }
}

function escapeHtml(s) {
  return String(s || '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
}
