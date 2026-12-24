// Office Siege 3D: a first-person shooter on the office floor plan.
// The simulation runs on the 2D map plane (x, y in floor-plan pixels); Three.js renders it
// with map x -> world x, map y -> world z, and height on world y.
import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import * as SkeletonUtils from 'three/addons/utils/SkeletonUtils.js';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const W = MAP.width, H = MAP.height;

const toRect = ([x, y, w, h]) => ({ x, y, w, h });
const WALLS = MAP.walls.map(toRect);
const DESKS = MAP.desks.map(toRect);
const UNITS = MAP.units.map(toRect);
const PROPS = (MAP.props || []).map(([x, y, w, h, kind]) => ({ x, y, w, h, kind }));
const PROP_H = { plant: 24, cooler: 27, printer: 19, cabinet: 26, pod: 55, coffeebar: 30 };  // bullets above this fly over
const SOLID = WALLS.concat(DESKS, UNITS, PROPS);
const FLOOR_RECT = toRect(MAP.floor);
const BOARD_ROOM = { x: 64, y: 413, w: 226, h: 189 };  // R.01
const KITCHEN = { x: 755, y: 394, w: 241, h: 208 };     // R.07

// ---------- Tuning ----------
const MELEE = { time: 0.42, impact: 0.1, reach: 24, arc: 0.95, dmg: 2, knock: 30, stun: 0.6, cd: 0.15 };
const SPRINT = { mul: 1.55, drain: 0.32, regen: 0.24, delay: 0.8 };
const PLAYER = { r: 10, speed: 170, hp: 100, mag: 12, reserve: 60, fireCd: 0.11, reload: 1.1, invuln: 0.7 };
const BULLET = { speed: 950, life: 0.9, dmg: 1 };
// Better guns unlock as the waves go up. `pickup` is how much an ammo box gives that gun.
const WEAPONS = [
  { id: 'pistol', name: 'PISTOL', unlock: 1, mag: 12, reserve: 60, fireCd: 0.11, reload: 1.1, spread: 0.025, pellets: 1, dmg: 1, range: 0.9, pickup: 24, sound: 'shoot', kick: 1, shake: 0.6, speedMul: 1 },
  { id: 'smg', name: 'SMG', unlock: 2, mag: 32, reserve: 128, fireCd: 0.065, reload: 1.4, spread: 0.05, pellets: 1, dmg: 1, range: 0.8, pickup: 64, sound: 'shootSmg', kick: 0.6, shake: 0.5, speedMul: 1 },
  { id: 'shotgun', name: 'SHOTGUN', unlock: 4, mag: 6, reserve: 30, fireCd: 0.7, reload: 1.8, spread: 0.13, pellets: 9, dmg: 1, range: 0.32, pickup: 12, sound: 'shootShotgun', kick: 2.2, shake: 3, speedMul: 1 },
  { id: 'mg', name: 'MACHINE GUN', unlock: 6, mag: 80, reserve: 240, fireCd: 0.05, reload: 2.4, spread: 0.06, pellets: 1, dmg: 2, range: 0.9, pickup: 80, sound: 'shootMg', kick: 0.8, shake: 1.2, speedMul: 0.85 },
];
const ENEMY_TYPES = {
  walker:  { r: 11, speed: 52,  hp: 3, dmg: 15, score: 10, body: '#6f9a4e', edge: '#3d5a28', height: 40 },
  runner:  { r: 9,  speed: 108, hp: 1, dmg: 10, score: 15, body: '#d3a72a', edge: '#7a5d0e', height: 34 },
  manager: { r: 14, speed: 40,  hp: 9, dmg: 25, score: 40, body: '#8d3d3d', edge: '#4a1a1a', height: 48, shoots: 'memo' },
  // Small and fast, arrive in swarms of five.
  intern:  { r: 7,  speed: 122, hp: 1, dmg: 6,  score: 8,  body: '#8fb8e0', edge: '#4a6a8a', height: 29 },
  // Keeps his distance and throws keyboards.
  itguy:   { r: 11, speed: 48,  hp: 4, dmg: 12, score: 30, body: '#34343e', edge: '#1c1c22', height: 41, shoots: 'keyboard', keepAway: 230 },
  // Clipboard shield blocks body shots from the front; she turns slowly, so flank her or aim for the head.
  hr:      { r: 13, speed: 36,  hp: 8, dmg: 20, score: 45, body: '#b56b8a', edge: '#5a2f44', height: 42, shield: true, turn: 1.3 },
  // Boss every 5 waves.
  ceo:     { r: 22, speed: 32,  hp: 70, dmg: 35, score: 500, body: '#22232b', edge: '#121218', height: 64, shoots: 'ceo', boss: true },
};
const SPAWN_TELEGRAPH = 0.9;
const MEMO_SPEED = 200;
const WALL_H = 60, DESK_H = 16, EYE_H = 34, GUN_H = 27;
const FLOOR_DROP = 75;  // the office is on the first floor; the street is one storey down
const MOUSE_SENS = 0.0022;

// ---------- Graphics quality ----------
// Low swaps most PBR shading for Lambert. It's the default on integrated graphics; Q on the title screen changes it.
const LOW = (() => {
  try {
    const q = localStorage.getItem('officeSiege3dQuality');
    if (q) return q === 'low';
  } catch (_) { /* storage unavailable */ }
  const gl = document.createElement('canvas').getContext('webgl2');
  const ext = gl && gl.getExtension('WEBGL_debug_renderer_info');
  const name = ext ? gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) : '';
  gl?.getExtension('WEBGL_lose_context')?.loseContext();
  return /Intel(?!.*Arc)|SwiftShader|llvmpipe|Mali|Adreno/i.test(name);
})();
function toggleQuality() {
  try { localStorage.setItem('officeSiege3dQuality', LOW ? 'high' : 'low'); } catch (_) { return; }
  location.reload();
}

// ---------- Helpers ----------
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const rand = (a, b) => a + Math.random() * (b - a);
const dist2 = (ax, ay, bx, by) => (ax - bx) ** 2 + (ay - by) ** 2;
const pointInRects = (x, y, rects) => {
  for (const r of rects) if (x >= r.x && x <= r.x + r.w && y >= r.y && y <= r.y + r.h) return true;
  return false;
};

const pick = (a) => a[(Math.random() * a.length) | 0];

// Shared geometry/materials for dynamic objects.
const GEO = {
  box: new THREE.BoxGeometry(1, 1, 1),
  particle: new THREE.BoxGeometry(1, 1, 1),
  decal: new THREE.CircleGeometry(1, 16),
  ring: new THREE.RingGeometry(0.8, 1, 32),
  memo: new THREE.PlaneGeometry(10, 12),
  tracer: new THREE.BoxGeometry(22, 0.8, 0.8),
  hpBar: new THREE.PlaneGeometry(24, 3),
};
const matCache = new Map();
// Everything indoors uses PBR materials, lit partly by a reflection map captured in the office (bakeLighting()).
const ENV_LIGHT = 0.6;  // how strongly that map lights and reflects in them
function standard(opts) {
  if (LOW && !(opts.metalness > 0.5)) {
    const { roughness, metalness, envMapIntensity, ...rest } = opts;
    return new THREE.MeshLambertMaterial(rest);
  }
  if (LOW) opts = { ...opts, metalness: 0.3 };  // there's no reflection map for bare metal to mirror
  return new THREE.MeshStandardMaterial({ roughness: 0.85, metalness: 0, envMapIntensity: ENV_LIGHT, ...opts });
}
// Shared plain-coloured material. Lower `rough` for a sheen, `metal` for bare metal.
function matte(color, rough = 0.85, metal = 0) {
  const key = `${color}/${rough}/${metal}`;
  if (!matCache.has(key)) matCache.set(key, standard({ color, roughness: rough, metalness: metal }));
  return matCache.get(key);
}
function basic(color) {
  const key = 'b' + color;
  if (!matCache.has(key)) matCache.set(key, new THREE.MeshBasicMaterial({ color }));
  return matCache.get(key);
}
const MAT = {
  tracer: new THREE.MeshBasicMaterial({ color: '#ffe28a', toneMapped: false }),
  memo: standard({ color: '#ffffff', side: THREE.DoubleSide }),
  eye: new THREE.MeshBasicMaterial({ color: '#ff4040', toneMapped: false }),
  hpBack: new THREE.MeshBasicMaterial({ color: '#000000', transparent: true, opacity: 0.5, depthTest: false }),
  hpFill: new THREE.MeshBasicMaterial({ color: '#e04848', toneMapped: false, depthTest: false }),
};

// Push a circle entity out of any overlapping rects (lets it slide along walls).
function resolveCircle(e, rects) {
  for (let iter = 0; iter < 3; iter++) {
    let moved = false;
    for (const r of rects) {
      const cx = clamp(e.x, r.x, r.x + r.w);
      const cy = clamp(e.y, r.y, r.y + r.h);
      const dx = e.x - cx, dy = e.y - cy;
      const d2 = dx * dx + dy * dy;
      if (d2 >= e.r * e.r) continue;
      moved = true;
      if (d2 > 1e-6) {
        const d = Math.sqrt(d2), push = e.r - d;
        e.x += (dx / d) * push;
        e.y += (dy / d) * push;
      } else {
        // Center is inside the rect: exit via the nearest edge.
        const left = e.x - r.x, right = r.x + r.w - e.x, top = e.y - r.y, bottom = r.y + r.h - e.y;
        const m = Math.min(left, right, top, bottom);
        if (m === left) e.x = r.x - e.r;
        else if (m === right) e.x = r.x + r.w + e.r;
        else if (m === top) e.y = r.y - e.r;
        else e.y = r.y + r.h + e.r;
      }
    }
    if (!moved) break;
  }
}

// ---------- Sound (Web Audio: recorded samples from audio/ where we have them, synthesised otherwise) ----------
const sfx = (() => {
  let ac = null, master = null, noiseBuf = null;
  let dest = null;  // where tone()/noise() connect: master, or a panner for positional sounds
  let musicOn = true;
  try { musicOn = localStorage.getItem('officeSiege3dMusic') !== '0'; } catch (_) { /* storage unavailable */ }
  let musicGain = null, musicNext = 0, musicStep = 0, intensity = 0, intensityTarget = 0;
  let busGain = null, busPan = null;
  let muted = false;
  try { muted = localStorage.getItem('officeSiege3dMuted') === '1'; } catch (_) { /* storage unavailable */ }

  // Browsers only allow audio after a user gesture, so this is called from input handlers.
  function unlock() {
    if (!ac) {
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC) return;
      ac = new AC();
      master = ac.createGain();
      master.gain.value = 0.5;
      master.connect(ac.destination);
      // Room reverb: a decaying-noise impulse response on a send from master.
      const len = (ac.sampleRate * 1.3) | 0, ir = ac.createBuffer(2, len, ac.sampleRate);
      for (let ch = 0; ch < 2; ch++) {
        const d = ir.getChannelData(ch);
        for (let i = 0; i < len; i++) d[i] = (Math.random() * 2 - 1) * Math.pow(1 - i / len, 3.2);
      }
      const verb = ac.createConvolver(), wet = ac.createGain();
      verb.buffer = ir;
      wet.gain.value = 0.22;
      master.connect(verb).connect(wet).connect(ac.destination);
      startAmbience();
      startMusic();
      loadSamples();
      ac.listener.positionY && (ac.listener.positionY.value = EYE_H);
      noiseBuf = ac.createBuffer(1, ac.sampleRate, ac.sampleRate);
      const d = noiseBuf.getChannelData(0);
      for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
    }
    if (ac.state === 'suspended') ac.resume();
  }

  function tone({ type = 'square', f0, f1 = f0, dur, vol = 0.2, delay = 0 }) {
    const t = ac.currentTime + delay;
    const o = ac.createOscillator(), g = ac.createGain();
    o.type = type;
    o.frequency.setValueAtTime(f0, t);
    o.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(g).connect(dest || master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  function noise({ dur, vol = 0.2, freq = 1000, f1 = freq, q = 1, delay = 0 }) {
    const t = ac.currentTime + delay;
    const src = ac.createBufferSource(), filt = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf;
    filt.type = 'bandpass';
    filt.Q.value = q;
    filt.frequency.setValueAtTime(freq, t);
    filt.frequency.exponentialRampToValueAtTime(Math.max(1, f1), t + dur);
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.001, t + dur);
    src.connect(filt).connect(g).connect(dest || master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  // Recorded samples in audio/: Kenney.nl packs (.ogg) and artisticdude's Zombies Sound Pack (.wav), all CC0.
  // Each set lists its variations; one is picked at random per play. Names without an extension are .ogg. Until a set has decoded (or if it fails to, e.g. no Ogg support), sounds fall back to the synth.
  const range = (base, n) => Array.from({ length: n }, (_, i) => `${base}_00${i}`);
  const zombie = (...n) => n.map((i) => `zombie_${i}.wav`);
  const SAMPLE_FILES = {
    step: range('footstep_carpet', 5),
    wall: range('impactGeneric_light', 5),
    desk: range('impactWood_light', 5),
    soft: range('impactSoft_medium', 5),
    punch: range('impactPunch_medium', 5),
    punchHeavy: range('impactPunch_heavy', 5),
    metal: range('impactMetal_light', 5),
    glass: range('impactGlass_medium', 5),
    click: ['metalClick'],
    latch: ['metalLatch'],
    paper: ['bookFlip1', 'bookFlip2', 'bookFlip3'],
    cloth: ['cloth1', 'cloth2', 'cloth3', 'cloth4'],
    belt: ['beltHandle1', 'beltHandle2'],
    confirm: ['confirmation_001'],
    vFight: ['voice_fight'],
    vPrepare: ['voice_prepare_yourself'],
    vGameOver: ['voice_game_over'],
    vCombo: ['voice_combo'],
    vMulti: ['voice_multi_kill'],
    // The zombie pack isn't labelled; grouped by length: short grunts, mid-length moans, long death cries.
    zHit: zombie(3, 5, 6, 7, 11, 13, 24),
    zGroan: zombie(1, 2, 4, 8, 9, 10, 12, 14, 15, 22, 23),
    zDie: zombie(16, 17, 18, 19, 20, 21),
  };
  const samples = {};
  function loadSamples() {
    for (const [name, files] of Object.entries(SAMPLE_FILES)) {
      samples[name] = [];
      for (const f of files) {
        fetch(`audio/${f.includes('.') ? f : f + '.ogg'}`)
          .then((r) => (r.ok ? r.arrayBuffer() : Promise.reject(new Error(r.status))))
          .then((b) => ac.decodeAudioData(b))
          .then((buf) => samples[name].push(buf))
          .catch(() => { /* keep the synth fallback */ });
      }
    }
  }
  // Play a random variation of a sample set, slightly detuned so repeats don't sound identical.
  // Returns false when nothing is loaded, so callers can write `smp(...) || synth()`.
  function smp(name, vol = 1, rate = 1, delay = 0, jitter = 0.07) {
    const list = samples[name];
    if (!list || !list.length) return false;
    const t = ac.currentTime + delay;
    const src = ac.createBufferSource(), g = ac.createGain();
    src.buffer = list[(Math.random() * list.length) | 0];
    src.playbackRate.value = rate * (1 + (Math.random() * 2 - 1) * jitter);
    g.gain.value = vol;
    src.connect(g).connect(dest || master);
    src.start(t);
    return true;
  }

  const SOUNDS = {
    shoot: () => { noise({ dur: 0.09, vol: 0.4, freq: 2000, f1: 300, q: 0.7 }); tone({ f0: 420, f1: 80, dur: 0.07, vol: 0.1 }); },
    shootSmg: () => { noise({ dur: 0.06, vol: 0.3, freq: 2600, f1: 600, q: 0.8 }); tone({ f0: 520, f1: 140, dur: 0.04, vol: 0.06 }); },
    shootShotgun: () => { noise({ dur: 0.35, vol: 0.6, freq: 900, f1: 90, q: 0.5 }); tone({ f0: 160, f1: 40, dur: 0.2, vol: 0.2 }); noise({ dur: 0.08, vol: 0.2, freq: 2500, q: 3, delay: 0.38 }); },
    shootMg: () => { noise({ dur: 0.08, vol: 0.45, freq: 1400, f1: 200, q: 0.6 }); tone({ f0: 220, f1: 50, dur: 0.07, vol: 0.14 }); },
    pickupGun: () => [330, 440, 554, 660].forEach((f, i) => tone({ type: 'sawtooth', f0: f, dur: 0.1, vol: 0.12, delay: i * 0.06 })),
    empty: () => smp('click', 0.35, 1.7) || tone({ f0: 900, dur: 0.03, vol: 0.08 }),
    reload: () => smp('click', 0.7) || (noise({ dur: 0.04, vol: 0.3, freq: 3000, q: 4 }), tone({ f0: 500, f1: 300, dur: 0.05, vol: 0.06 })),
    reloaded: () => smp('latch', 0.7) || (noise({ dur: 0.05, vol: 0.35, freq: 2200, q: 4 }), tone({ f0: 300, f1: 600, dur: 0.05, vol: 0.08, delay: 0.03 })),
    wall: () => smp('wall', 0.3) || noise({ dur: 0.05, vol: 0.12, freq: 2600, q: 3 }),
    hit: () => smp('punch', 0.55) || (tone({ type: 'sawtooth', f0: 220, f1: 110, dur: 0.08, vol: 0.1 }), noise({ dur: 0.06, vol: 0.14, freq: 600, q: 2 })),
    kill: () => {
      smp('punchHeavy', 0.6, 0.8);
      tone({ type: 'sawtooth', f0: 200, f1: 40, dur: 0.3, vol: 0.16 }); noise({ dur: 0.25, vol: 0.25, freq: 500, f1: 120, q: 1 });
    },
    hurt: () => { tone({ f0: 160, f1: 60, dur: 0.25, vol: 0.22 }); noise({ dur: 0.15, vol: 0.2, freq: 300, q: 1 }); },
    coffee: () => {
      noise({ dur: 0.25, vol: 0.2, freq: 500, f1: 1800, q: 6 });
      tone({ type: 'sine', f0: 660, dur: 0.08, vol: 0.15, delay: 0.2 });
      tone({ type: 'sine', f0: 990, dur: 0.14, vol: 0.15, delay: 0.28 });
    },
    ammo: () => {
      smp('belt', 0.8) || noise({ dur: 0.05, vol: 0.25, freq: 2500, q: 3 });
      tone({ type: 'triangle', f0: 520, dur: 0.06, vol: 0.18, delay: 0.03 });
      tone({ type: 'triangle', f0: 780, dur: 0.1, vol: 0.18, delay: 0.1 });
    },
    memo: () => smp('paper', 0.6) || noise({ dur: 0.2, vol: 0.14, freq: 1000, f1: 3500, q: 1.5 }),
    spawn: () => tone({ type: 'sine', f0: 110, f1: 260, dur: 0.5, vol: 0.07 }),
    wave: () => { [0, 0.18, 0.36].forEach((d) => tone({ f0: 440, f1: 880, dur: 0.15, vol: 0.1, delay: d })); smp('vFight', 0.9, 1, 0.6, 0); },
    clear: () => [523, 659, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.16, vol: 0.18, delay: i * 0.09 })),
    over: () => { [392, 330, 262, 196].forEach((f, i) => tone({ f0: f, f1: f * 0.97, dur: 0.3, vol: 0.13, delay: i * 0.25 })); smp('vGameOver', 0.9, 1, 0.3, 0); },
    start: () => [262, 392, 523].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.12, vol: 0.16, delay: i * 0.07 })),
    // Gore mode: wet impact and a voice-like scream (sawtooth through vowel formants, with vibrato).
    splat: () => { noise({ dur: 0.12, vol: 0.3, freq: 420, f1: 120, q: 1.5 }); noise({ dur: 0.05, vol: 0.12, freq: 1800, q: 6, delay: 0.02 }); },
    scream: (base = 380, len = 0.8) => voice({
      base, len, attack: 0.04, contour: [0.8, 1.5, 1.25, 0.55], formants: [[800, 6, 1], [1250, 8, 0.6], [2700, 10, 0.3]], rasp: 0.06,
    }),
    // Zombie moan: low, slow "uhhh" through closed-vowel formants. `rasp` adds breath noise (runners).
    groan: (base = 95, len = 1.4, rasp = 0.03) => voice({
      base, len, attack: 0.25, vol: 0.32, vib: 3, contour: [0.9, 1.15, 1.0, 0.75], formants: [[450, 5, 1], [900, 6, 0.5], [2400, 8, 0.15]], rasp,
    }),
    // Enemy voices. `rate` sets the pitch per enemy (see voiceRate); the synth groan covers until samples load.
    zhit: (rate = 1) => smp('zHit', 0.55, rate),
    zdie: (rate = 1) => smp('zDie', 0.7, rate),
    zgroan: (rate = 1, ...synth) => smp('zGroan', 0.4, rate) || SOUNDS.groan(...synth),
    headshot: () => { noise({ dur: 0.09, vol: 0.4, freq: 900, f1: 200, q: 2 }); tone({ type: 'triangle', f0: 1500, f1: 1100, dur: 0.12, vol: 0.08, delay: 0.02 }); },
    floorHit: () => smp('soft', 0.35) || noise({ dur: 0.06, vol: 0.12, freq: 700, q: 2 }),
    deskHit: () => smp('desk', 0.35) || noise({ dur: 0.06, vol: 0.12, freq: 900, q: 2 }),
    glass: () => {
      if (smp('glass', 0.45)) return;
      noise({ dur: 0.25, vol: 0.25, freq: 5000, f1: 2500, q: 1.5 });
      [0.03, 0.07, 0.12].forEach((d) => tone({ type: 'triangle', f0: 3000 + Math.random() * 2000, dur: 0.05, vol: 0.05, delay: d }));
    },
    swoosh: () => { noise({ dur: 0.18, vol: 0.22, freq: 600, f1: 2400, q: 1.2 }); smp('cloth', 0.35, 1.3); },
    thwack: () => smp('punchHeavy', 0.85) || (noise({ dur: 0.1, vol: 0.4, freq: 350, f1: 120, q: 1.2 }), tone({ f0: 140, f1: 60, dur: 0.1, vol: 0.18 })),
    clang: () => smp('metal', 0.5) || (tone({ type: 'triangle', f0: 900, f1: 700, dur: 0.12, vol: 0.12 }), noise({ dur: 0.05, vol: 0.15, freq: 3000, q: 4 })),
    boss: () => { [110, 104, 98, 82].forEach((f, i) => tone({ type: 'sawtooth', f0: f, f1: f * 0.98, dur: 0.45, vol: 0.12, delay: i * 0.35 })); smp('vPrepare', 0.9, 0.9, 1.4, 0); },
    step: (hard) => smp('step', hard ? 0.45 : 0.3) || noise({ dur: 0.07, vol: hard ? 0.09 : 0.055, freq: 160 + Math.random() * 60, q: 0.8 }),
    stomp: () => { tone({ type: 'sine', f0: 70, f1: 35, dur: 0.18, vol: 0.3 }); noise({ dur: 0.1, vol: 0.12, freq: 200, q: 1 }); },
    // An office desk phone's electronic trill: two bursts, twice.
    phone: () => {
      for (const base of [0, 2.4]) for (const burstAt of [0, 0.55]) {
        for (let i = 0; i < 14; i++) tone({ type: 'square', f0: i % 2 ? 1400 : 1720, dur: 0.028, vol: 0.022, delay: base + burstAt + i * 0.03 });
      }
    },
    perk: () => { smp('confirm', 0.5); [523, 784, 1047].forEach((f, i) => tone({ type: 'triangle', f0: f, dur: 0.18, vol: 0.14, delay: i * 0.08 })); },
    // `n` is the kill streak: the announcer calls the first callout and every big one after.
    streak: (n = 0) => {
      [392, 523, 659, 784].forEach((f, i) => tone({ type: 'sawtooth', f0: f, dur: 0.09, vol: 0.08, delay: i * 0.05 }));
      smp(n >= 10 ? 'vMulti' : 'vCombo', 0.9, 1, 0.2, 0);
    },
    tink: () => smp('metal', 0.1, 2.4) || tone({ type: 'triangle', f0: 2600 + Math.random() * 900, dur: 0.05, vol: 0.035 }),
  };

  // Voice-like sound: sawtooth with vibrato through vowel formants, pitch following `contour`.
  function voice({ base, len, attack, contour, formants, rasp, vol = 0.5, vib = 0 }) {
    const t = ac.currentTime, dur = len * (0.8 + Math.random() * 0.4);
    const o = ac.createOscillator(), env = ac.createGain(), mix = ac.createGain();
    o.type = 'sawtooth';
    const [c0, c1, c2, c3] = contour;
    o.frequency.setValueAtTime(base * c0, t);
    o.frequency.exponentialRampToValueAtTime(base * c1, t + Math.max(0.07, attack));
    o.frequency.exponentialRampToValueAtTime(base * c2, t + dur * 0.6);
    o.frequency.exponentialRampToValueAtTime(base * c3, t + dur);
    const lfo = ac.createOscillator(), depth = ac.createGain();
    lfo.frequency.value = vib || 6 + Math.random() * 5;
    depth.gain.value = base * 0.07;
    lfo.connect(depth).connect(o.frequency);
    env.gain.setValueAtTime(0.0001, t);
    env.gain.exponentialRampToValueAtTime(vol, t + attack);
    env.gain.setValueAtTime(vol, t + dur * 0.55);
    env.gain.exponentialRampToValueAtTime(0.001, t + dur);
    o.connect(env);
    for (const [f, q, v] of formants) {
      const bp = ac.createBiquadFilter(), g = ac.createGain();
      bp.type = 'bandpass'; bp.frequency.value = f * (0.9 + Math.random() * 0.2); bp.Q.value = q;
      g.gain.value = v;
      env.connect(bp).connect(g).connect(mix);
    }
    mix.gain.value = 0.55;
    mix.connect(dest || master);
    if (rasp) noise({ dur: dur * 0.7, vol: rasp, freq: 2600, q: 2 });  // breathy rasp
    o.start(t); lfo.start(t);
    o.stop(t + dur + 0.05); lfo.stop(t + dur + 0.05);
  }

  // Throttle each sound so a dozen simultaneous hits don't stack into a roar.
  const lastPlayed = {};
  function play(name, minGap = 0.03, ...args) {
    if (!ac || muted) return;
    const now = ac.currentTime;
    if (now - (lastPlayed[name] ?? -1) < minGap) return;
    lastPlayed[name] = now;
    SOUNDS[name](...args);
  }

  // Play a sound from a spot on the map, so you can hear where it came from.
  function at(x, y, name, minGap = 0.03, ...args) {
    if (!ac || muted) return;
    const now = ac.currentTime;
    if (now - (lastPlayed[name] ?? -1) < minGap) return;
    lastPlayed[name] = now;
    const p = ac.createPanner();
    p.panningModel = 'HRTF';
    p.distanceModel = 'inverse';
    p.refDistance = 110;
    p.rolloffFactor = 1.1;
    if (p.positionX) { p.positionX.value = x; p.positionY.value = GUN_H; p.positionZ.value = y; } else p.setPosition(x, GUN_H, y);
    p.connect(master);
    dest = p;
    try { SOUNDS[name](...args); } finally { dest = null; }
    setTimeout(() => p.disconnect(), 4000);
  }

  function listen(x, z, yaw) {
    if (!ac) return;
    const L = ac.listener;
    if (L.positionX) {
      L.positionX.value = x; L.positionZ.value = z;
      L.forwardX.value = Math.cos(yaw); L.forwardY.value = 0; L.forwardZ.value = Math.sin(yaw);
      L.upX.value = 0; L.upY.value = 1; L.upZ.value = 0;
    } else {
      L.setPosition(x, EYE_H, z);
      L.setOrientation(Math.cos(yaw), 0, Math.sin(yaw), 0, 1, 0);
    }
  }

  // Background: air-con hum in the office, and a rumble that follows the bus outside.
  function loopNoise(freq, gainV, out) {
    const src = ac.createBufferSource(), f = ac.createBiquadFilter(), g = ac.createGain();
    src.buffer = noiseBuf; src.loop = true;
    f.type = 'lowpass'; f.frequency.value = freq;
    g.gain.value = gainV;
    src.connect(f).connect(g).connect(out);
    src.start();
    return g;
  }
  function startAmbience() {
    const hvac = ac.createGain();
    hvac.gain.value = 1;
    hvac.connect(master);
    loopNoise(150, 0.05, hvac);
    const hum = ac.createOscillator(), hg = ac.createGain();
    hum.frequency.value = 50; hg.gain.value = 0.012;
    hum.connect(hg).connect(hvac); hum.start();
    busPan = ac.createPanner();
    busPan.distanceModel = 'inverse'; busPan.refDistance = 160; busPan.rolloffFactor = 1;
    busGain = ac.createGain(); busGain.gain.value = 0.35;
    busGain.connect(busPan).connect(master);
    loopNoise(110, 0.6, busGain);
    const eng = ac.createOscillator(), eg = ac.createGain();
    eng.type = 'sawtooth'; eng.frequency.value = 38; eg.gain.value = 0.05;
    const ef = ac.createBiquadFilter(); ef.type = 'lowpass'; ef.frequency.value = 120;
    eng.connect(ef).connect(eg).connect(busGain); eng.start();
  }
  function setBus(x, y, z) {
    if (!busPan) return;
    if (busPan.positionX) { busPan.positionX.value = x; busPan.positionY.value = y; busPan.positionZ.value = z; }
    else busPan.setPosition(x, y, z);
  }

  // Adaptive music: an A-minor bass/drum loop whose tempo, filter and layers follow how busy the fight is.
  const BASS_ROOTS = [55, 43.65, 36.71, 41.2];  // A, F, D, E
  function startMusic() {
    musicGain = ac.createGain();
    musicGain.gain.value = 0;
    musicGain.connect(ac.destination);
    musicNext = ac.currentTime + 0.1;
    setInterval(scheduleMusic, 50);
  }
  function scheduleMusic() {
    if (!ac || ac.state !== 'running') return;
    intensity += (intensityTarget - intensity) * 0.04;
    musicGain.gain.setTargetAtTime(muted || !musicOn ? 0 : 0.35 + 0.65 * intensity, ac.currentTime, 0.6);
    if (muted || !musicOn) { musicNext = ac.currentTime + 0.1; return; }
    if (musicNext < ac.currentTime - 0.2) musicNext = ac.currentTime + 0.05;  // tab was asleep
    const sixteenth = 60 / (88 + 56 * intensity) / 4;
    const prev = dest;
    dest = musicGain;
    try {
      while (musicNext < ac.currentTime + 0.15) {
        musicStep16(musicStep, musicNext - ac.currentTime);
        musicNext += sixteenth;
        musicStep = (musicStep + 1) % 64;
      }
    } finally { dest = prev; }
  }
  function musicStep16(st, d) {
    const root = BASS_ROOTS[(st / 16) | 0], I = intensity, beat = st % 4;
    if (st % 16 === 0) {
      // Pad: root, minor third, fifth, slow swell over the bar.
      for (const m of [4, 4.76, 6]) tone({ type: 'triangle', f0: root * m, dur: 2.2, vol: 0.022, delay: d });
    }
    if (I > 0.05 && st % 2 === 0) {
      const f = root * (beat === 2 ? 2 : 1);
      const o = ac.createOscillator(), flt = ac.createBiquadFilter(), g = ac.createGain(), t = ac.currentTime + d;
      o.type = 'sawtooth'; o.frequency.value = f;
      flt.type = 'lowpass'; flt.frequency.value = 220 + 1100 * I; flt.Q.value = 4;
      g.gain.setValueAtTime(0.12, t); g.gain.exponentialRampToValueAtTime(0.001, t + 0.16);
      o.connect(flt).connect(g).connect(musicGain);
      o.start(t); o.stop(t + 0.18);
    }
    if (I > 0.2 && beat === 0) tone({ type: 'sine', f0: 130, f1: 42, dur: 0.16, vol: 0.32, delay: d });       // kick
    if (I > 0.45 && beat === 2) noise({ dur: 0.03, vol: 0.06, freq: 8000, q: 1, delay: d });                // hat
    if (I > 0.6 && (st % 16 === 4 || st % 16 === 12)) noise({ dur: 0.12, vol: 0.12, freq: 1800, f1: 900, q: 0.8, delay: d });  // snare
    if (I > 0.78 && st % 32 === 0) for (const m of [8, 9.52, 12]) tone({ type: 'sawtooth', f0: root * m, dur: 0.5, vol: 0.02, delay: d });  // stabs
  }
  function setIntensity(v) { intensityTarget = clamp(v, 0, 1); }
  function toggleMusic() {
    musicOn = !musicOn;
    try { localStorage.setItem('officeSiege3dMusic', musicOn ? '1' : '0'); } catch (_) { /* ignore */ }
  }

  function toggleMute() {
    muted = !muted;
    try { localStorage.setItem('officeSiege3dMuted', muted ? '1' : '0'); } catch (_) { /* ignore */ }
  }

  return { unlock, play, at, listen, setBus, setIntensity, toggleMusic, musicOn: () => musicOn, toggleMute, isMuted: () => muted };
})();

// ---------- Navigation grid + flow field ----------
const CELL = 10, GW = Math.ceil(W / CELL), GH = Math.ceil(H / CELL);
const blocked = new Uint8Array(GW * GH);
const INFLATE = 8;
for (const r of SOLID) {
  const x0 = Math.max(0, Math.floor((r.x - INFLATE) / CELL));
  const x1 = Math.min(GW - 1, Math.floor((r.x + r.w + INFLATE) / CELL));
  const y0 = Math.max(0, Math.floor((r.y - INFLATE) / CELL));
  const y1 = Math.min(GH - 1, Math.floor((r.y + r.h + INFLATE) / CELL));
  for (let gy = y0; gy <= y1; gy++) for (let gx = x0; gx <= x1; gx++) {
    // Only block a cell if its center lies inside the inflated rect.
    const cx = gx * CELL + CELL / 2, cy = gy * CELL + CELL / 2;
    if (cx >= r.x - INFLATE && cx <= r.x + r.w + INFLATE && cy >= r.y - INFLATE && cy <= r.y + r.h + INFLATE) {
      blocked[gy * GW + gx] = 1;
    }
  }
}
const flow = new Int32Array(GW * GH);
const queue = new Int32Array(GW * GH);
const NB = [[1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [1, -1], [-1, 1], [-1, -1]];
const cellOf = (x, y) => clamp(Math.floor(y / CELL), 0, GH - 1) * GW + clamp(Math.floor(x / CELL), 0, GW - 1);
let flowCell = -1, flowAge = 0;

// Can we step diagonally from (gx,gy) by (dx,dy) without clipping a corner?
const canStep = (gx, gy, dx, dy) => {
  const nx = gx + dx, ny = gy + dy;
  if (nx < 0 || ny < 0 || nx >= GW || ny >= GH || blocked[ny * GW + nx]) return false;
  if (dx && dy && (blocked[gy * GW + nx] || blocked[ny * GW + gx])) return false;
  return true;
};

function buildFlow(x, y) {
  flow.fill(-1);
  const start = cellOf(x, y);
  let head = 0, tail = 0;
  if (!blocked[start]) {
    flow[start] = 0;
    queue[tail++] = start;
  } else {
    // The player is wider than the nav inflation, so they can stand in a blocked cell (tucked into a
    // corner or against furniture). Every neighbour may be blocked too, which would leave the field
    // empty and strand every enemy. Seed from the nearest walkable cells on our side of any wall instead.
    for (let rad = 1; rad <= 6 && !tail; rad++) {
      const sgx = start % GW, sgy = (start / GW) | 0;
      for (let gy = sgy - rad; gy <= sgy + rad; gy++) for (let gx = sgx - rad; gx <= sgx + rad; gx++) {
        if (Math.max(Math.abs(gx - sgx), Math.abs(gy - sgy)) !== rad) continue;
        if (gx < 0 || gy < 0 || gx >= GW || gy >= GH) continue;
        const n = gy * GW + gx;
        if (blocked[n] || !clearShot(x, y, gx * CELL + CELL / 2, gy * CELL + CELL / 2)) continue;
        flow[n] = 0;
        queue[tail++] = n;
      }
    }
  }
  while (head < tail) {
    const c = queue[head++];
    const gx = c % GW, gy = (c / GW) | 0;
    for (const [dx, dy] of NB) {
      if (!canStep(gx, gy, dx, dy)) continue;
      const n = (gy + dy) * GW + gx + dx;
      if (flow[n] !== -1) continue;
      flow[n] = flow[c] + 1;
      queue[tail++] = n;
    }
  }
  flowCell = start;
  flowAge = 0;
}

// Line of sight through walls only (bullets / manager memos).
function clearShot(ax, ay, bx, by) {
  const d = Math.hypot(bx - ax, by - ay), steps = Math.ceil(d / 6);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (pointInRects(ax + (bx - ax) * t, ay + (by - ay) * t, WALLS)) return false;
  }
  return true;
}
// Walkable straight line on the nav grid (for direct chasing).
function clearWalk(ax, ay, bx, by) {
  const d = Math.hypot(bx - ax, by - ay), steps = Math.ceil(d / 5);
  for (let i = 1; i < steps; i++) {
    const t = i / steps;
    if (blocked[cellOf(ax + (bx - ax) * t, ay + (by - ay) * t)]) return false;
  }
  return true;
}

// ---------- Scene ----------
const canvas = document.getElementById('game');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: true });
// Resolution drops a step at a time if frames are slow (see adaptResolution).
let resScale = 1;
const applyResolution = () => renderer.setPixelRatio(Math.min(devicePixelRatio, LOW ? 1 : 2) * resScale);
applyResolution();
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.0;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#b9cfe2');
// Street lamp heads light up as night falls (see updateMood).
const splash = document.getElementById('splash');
let progress = 0.1;  // three.js and this file are already in
function showProgress(f, text) {
  progress = Math.max(progress, f);  // never backwards, though the total grows as files are requested
  document.getElementById('splashFill').style.width = progress * 100 + '%';
  if (text) document.getElementById('splashText').textContent = text;
}
THREE.DefaultLoadingManager.onProgress = (url, done, total) => showProgress(0.1 + 0.75 * (done / total), 'Loading models…');
const LAMP_HEAD = new THREE.MeshLambertMaterial({ color: '#f3eed8', emissive: '#000000' });
scene.fog = new THREE.Fog('#b9cfe2', 500, 1900);
const camera = new THREE.PerspectiveCamera(75, 1, 0.5, 3000);
camera.rotation.order = 'YXZ';
scene.add(camera);

function fit() {
  renderer.setSize(innerWidth, innerHeight, false);
  camera.aspect = innerWidth / innerHeight;
  camera.updateProjectionMatrix();
}
addEventListener('resize', fit);
fit();

const [FX, FY, FW, FH] = MAP.floor;
const hemi = new THREE.HemisphereLight('#f4f1ea', '#b3aea5', 0.55);
const amb = new THREE.AmbientLight('#ffffff', 0.2);
scene.add(hemi, amb);
// Low sun through the north windows. Its shadows only cover the building and are drawn once, by bakeLighting(),
// so it lays window-shaped patches of light over the desks; moving things are lit by it but cast no sun shadow.
const sun = new THREE.DirectionalLight('#ffe9c8', 4);
sun.target.position.set(FX + FW / 2, WALL_H / 2, FY + FH / 2);
sun.position.copy(sun.target.position).add(new THREE.Vector3(-0.45, 0.5, -1).setLength(1100));
sun.castShadow = true;
sun.shadow.autoUpdate = false;
sun.shadow.mapSize.set(4096, 1024);
Object.assign(sun.shadow.camera, { left: -770, right: 770, top: 270, bottom: -270, near: 100, far: 2100 });
sun.shadow.normalBias = 0.5;
scene.add(sun, sun.target);
// The ceiling panels, as one light shining straight down. It starts just below the ceiling, so only the
// furniture and people under it cast shadows.
const panelLight = new THREE.DirectionalLight('#fff8ec', 1.25);
panelLight.position.set(FX + FW / 2, WALL_H - 2.5, FY + FH / 2);
panelLight.target.position.set(FX + FW / 2, 0, FY + FH / 2);
panelLight.castShadow = true;
panelLight.shadow.autoUpdate = false;  // render() asks for them: every frame, or every other one on low
panelLight.shadow.mapSize.set(2048, 740);
Object.assign(panelLight.shadow.camera, { left: -FW / 2, right: FW / 2, top: FH / 2, bottom: -FH / 2, near: 0.1, far: WALL_H });
panelLight.shadow.normalBias = 0.6;
scene.add(panelLight, panelLight.target);

// Photo textures cropped from pics/ (see textures/), tiled with repeat wrapping.
function loadTex(name) {
  const t = new THREE.TextureLoader().load(`textures/${name}`);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
}
// Material whose texture repeats every tileW x tileH map units across a face of faceW x faceH.
function tiledMat(name, tileW, tileH, faceW, faceH, color = '#ffffff', rough = 0.95) {
  const t = loadTex(name);
  t.repeat.set(faceW / tileW, faceH / tileH);
  return standard({ map: t, color, roughness: rough });
}

// The floor plan image is still used by the minimap.
const plan = new Image();
plan.src = 'floor-plan.png';
const PAVEMENT = '#a8a59e';

// Floor: grey flecked carpet everywhere, oak-look planks in the kitchen (as in the photos).
const floor = new THREE.Mesh(new THREE.PlaneGeometry(FW, FH), tiledMat('carpet.jpg', 30, 30, FW, FH, '#e4e4e4'));
floor.rotation.x = -Math.PI / 2;
floor.position.set(FX + FW / 2, 0, FY + FH / 2);
scene.add(floor);
{
  const k = { x: 767, y: 394, w: 229, h: 208 };
  const wood = new THREE.Mesh(new THREE.PlaneGeometry(k.w, k.h), tiledMat('wood-floor.jpg', 60, 60, k.w, k.h, '#f4ede4', 0.45));
  wood.rotation.x = -Math.PI / 2;
  wood.position.set(k.x + k.w / 2, 0.08, k.y + k.h / 2);
  scene.add(wood);
}

// ---------- Street outside ----------
// Seen through the windows, from the photos in pics/. North: the main road, a building site behind hoarding,
// brick and glass blocks beyond. South (the canteen): a car park, our brick wing, a white office block, a lane, houses.
// It all lives in one group sitting a storey below the office floor.
let bus = null;
const BUS_X0 = -1800, BUS_X1 = 3300;
const street = new THREE.Group();
{
  street.position.y = -FLOOR_DROP;
  scene.add(street);
  // Seeded random so the skyline is the same every load.
  let seed = 7;
  const srand = (a, b) => { seed = (seed * 16807) % 2147483647; return a + ((seed - 1) / 2147483646) * (b - a); };
  const solids = new Map();
  const solid = (color) => {
    if (!solids.has(color)) solids.set(color, new THREE.MeshLambertMaterial({ color }));
    return solids.get(color);
  };

  const ground = new THREE.Mesh(new THREE.PlaneGeometry(9000, 9000), new THREE.MeshLambertMaterial({ color: PAVEMENT }));
  ground.rotation.x = -Math.PI / 2;
  ground.position.set(W / 2, -0.5, H / 2);
  street.add(ground);

  const X0 = BUS_X0, X1 = BUS_X1;
  const flat = (x, z, w, d, y, mat) => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(x + w / 2, y, z + d / 2);
    street.add(m);
    return m;
  };
  const asphalt = new THREE.MeshLambertMaterial({ color: '#45484d' });
  const kerb = new THREE.MeshLambertMaterial({ color: '#c4c1ba' });
  const lineMat = new THREE.MeshBasicMaterial({ color: '#e8e4d6' });
  const dashGeo = new THREE.PlaneGeometry(22, 1.6);

  // Facade textures: one tile is a single window bay on a single storey.
  function facade(bg, win, frame) {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = bg; g.fillRect(0, 0, 64, 64);
    if (frame) { g.fillStyle = frame; g.fillRect(6, 10, 52, 42); }
    g.fillStyle = win; g.fillRect(9, 13, 46, 36);
    g.fillStyle = 'rgba(255, 255, 255, 0.12)'; g.fillRect(9, 13, 46, 8);
    return cv;
  }
  const STYLES = [
    { canvas: facade('#5f7c99', '#8fb1cc', '#3e4f61'), roof: '#4d535b' },  // blue glass
    { canvas: facade('#bdb7ab', '#3b4656'), roof: '#8c877d' },             // concrete
    { canvas: facade('#8a5a44', '#2f3a48', '#e6e1d6'), roof: '#5a4a42' },  // brick
    { canvas: facade('#3d4148', '#a9c0d3'), roof: '#2e3136' },             // dark cladding
    { canvas: facade('#d8d4cc', '#6f8aa3', '#9aa3ad'), roof: '#a29d94' },  // pale stone
  ];
  const BAY_W = 36, STOREY_H = 70;
  function facadeMat(style, faceW, h) {
    const t = new THREE.CanvasTexture(style.canvas);
    t.colorSpace = THREE.SRGBColorSpace;
    t.wrapS = t.wrapT = THREE.RepeatWrapping;
    t.repeat.set(Math.max(1, Math.round(faceW / BAY_W)), Math.max(1, Math.round(h / STOREY_H)));
    return new THREE.MeshLambertMaterial({ map: t });
  }
  function building(x, z, w, d, h, style = STYLES[(srand(0, STYLES.length)) | 0]) {
    const sideX = facadeMat(style, d, h), sideZ = facadeMat(style, w, h), roof = solid(style.roof);
    // BoxGeometry face order: +x, -x, +y, -y, +z, -z
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [sideX, sideX, roof, roof, sideZ, sideZ]);
    m.position.set(x + w / 2, h / 2, z + d / 2);
    street.add(m);
    // Ground-floor entrance band.
    const lobby = new THREE.Mesh(new THREE.BoxGeometry(w + 1, 24, d + 1), solid('#2c3036'));
    lobby.position.set(x + w / 2, 12, z + d / 2);
    street.add(lobby);
  }

  function lamp(x, z, facing) {
    const pole = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 1.6, 100, 8), solid('#3a3d42'));
    pole.position.set(x, 50, z);
    street.add(pole);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(2, 2, 22), solid('#3a3d42'));
    arm.position.set(x, 99, z + facing * 10);
    street.add(arm);
    const head = new THREE.Mesh(new THREE.BoxGeometry(6, 2.5, 10), LAMP_HEAD);
    head.position.set(x, 97.5, z + facing * 20);
    street.add(head);
  }

  const CAR_COLOURS = ['#b8322e', '#2f4f8a', '#d9d9d9', '#1e1f22', '#7d8288', '#2f6a4a', '#c9a227'];
  function car(x, z, rot = 0, colour = CAR_COLOURS[(srand(0, CAR_COLOURS.length)) | 0]) {
    const g = new THREE.Group();
    const paint = solid(colour);
    const body = new THREE.Mesh(new THREE.BoxGeometry(46, 11, 20), paint);
    body.position.y = 8;
    const cabin = new THREE.Mesh(new THREE.BoxGeometry(26, 9, 18), solid('#2a3340'));
    cabin.position.set(-2, 18, 0);
    g.add(body, cabin);
    for (const [wx, wz] of [[-14, -10], [14, -10], [-14, 10], [14, 10]]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4.5, 3, 12), solid('#141414'));
      wheel.rotation.x = Math.PI / 2;
      wheel.position.set(wx, 4.5, wz);
      g.add(wheel);
    }
    g.position.set(x, 0, z);
    g.rotation.y = rot;
    street.add(g);
  }

  // Bare winter trees. Every branch is one instance of a tapered cylinder, so all the trees are a single draw call.
  const twigs = [];
  const UP = new THREE.Vector3(0, 1, 0);
  function branch(p, d, len, r, depth) {
    const end = p.clone().addScaledVector(d, len);
    twigs.push(new THREE.Matrix4().compose(
      p.clone().addScaledVector(d, len / 2), new THREE.Quaternion().setFromUnitVectors(UP, d), new THREE.Vector3(r, len, r)));
    if (depth === 0) return;
    const n = depth > 2 ? 2 : 3;
    for (let i = 0; i < n; i++) {
      const nd = d.clone().add(new THREE.Vector3(srand(-0.85, 0.85), srand(0.15, 0.7), srand(-0.85, 0.85))).normalize();
      branch(end, nd, len * srand(0.62, 0.8), Math.max(0.35, r * 0.6), depth - 1);
    }
  }
  function bareTree(x, z, h) {
    const d = new THREE.Vector3(srand(-0.06, 0.06), 1, srand(-0.06, 0.06)).normalize();
    branch(new THREE.Vector3(x, 0, z), d, h * 0.34, h * 0.028, 4);
  }

  // Brick facade tile: coursing over a base colour, one window bay per tile.
  function brickFacade(brick, win, frame, balcony) {
    const cv = document.createElement('canvas');
    cv.width = 64; cv.height = 64;
    const g = cv.getContext('2d');
    g.fillStyle = brick; g.fillRect(0, 0, 64, 64);
    g.fillStyle = 'rgba(0, 0, 0, 0.1)';
    for (let y = 2; y < 64; y += 4) g.fillRect(0, y, 64, 1);
    if (balcony) {
      // Recessed balcony: dark void with a glass balustrade across the bottom.
      g.fillStyle = '#2a2624'; g.fillRect(6, 8, 52, 48);
      g.fillStyle = win; g.fillRect(12, 12, 40, 30);
      g.fillStyle = 'rgba(190, 210, 220, 0.55)'; g.fillRect(6, 40, 52, 16);
      g.fillStyle = '#d8d8d4'; g.fillRect(6, 39, 52, 2);
    } else {
      g.fillStyle = frame; g.fillRect(14, 10, 36, 40);
      g.fillStyle = win; g.fillRect(17, 13, 30, 34);
      g.fillStyle = frame; g.fillRect(31, 13, 2, 34);
      g.fillStyle = '#c9c4ba'; g.fillRect(12, 50, 40, 3);  // stone sill
    }
    return cv;
  }

  // Our own building is red brick with grey-framed windows (seen from the canteen).
  const OUR_BRICK = { canvas: brickFacade('#8d4a36', '#36404b', '#6d7277'), roof: '#4a4e55' };
  const BRICK_FLATS = { canvas: brickFacade('#94503a', '#2c3440', '#ece8df'), roof: '#5a4a42' };
  const BRICK_BALC = { canvas: brickFacade('#94503a', '#3a4350', '#ece8df', true), roof: '#5a4a42' };
  const CREAM_FLATS = { canvas: facade('#e2d9c6', '#4c5866', '#f4f1ea'), roof: '#9d978c' };
  const DARK_GLASS = { canvas: facade('#2c3138', '#56677a', '#1d2126'), roof: '#25292e' };
  const WHITE_OFFICE = { canvas: facade('#ebe9e3', '#46525f', '#c9ccce'), roof: '#b5b2aa' };

  // ---- North: the main road, then a building site behind blue hoarding (pics/PXL_20261117_1432*.jpg). ----
  {
    const nearKerb = -45, farKerb = -195, fence = -242;
    flat(X0, farKerb, X1 - X0, nearKerb - farKerb, 0.05, asphalt);
    flat(X0, nearKerb, X1 - X0, 3, 0.1, kerb);
    flat(X0, farKerb - 3, X1 - X0, 3, 0.1, kerb);
    // Solid white lines marking the cycle lanes on both sides, dashed centre line.
    flat(X0, nearKerb - 22, X1 - X0, 1.2, 0.12, lineMat);
    flat(X0, farKerb + 21, X1 - X0, 1.2, 0.12, lineMat);
    for (let x = X0; x < X1; x += 44) {
      const d = new THREE.Mesh(dashGeo, lineMat);
      d.rotation.x = -Math.PI / 2;
      d.position.set(x, 0.12, (nearKerb + farKerb) / 2);
      street.add(d);
    }
    for (let x = X0 + 80; x < X1; x += 190) lamp(x, nearKerb + 6, -1);
    // Street trees on the far pavement.
    for (let x = X0 + 60; x < X1; x += srand(200, 300)) bareTree(x, farKerb - 22, srand(150, 210));

    // Red-brick apartments across the road to the west: six storeys of windows and recessed balconies,
    // stepping down a storey at the east end, with shops on the ground floor.
    const HX0 = 330;
    building(-950, -480, 700, 225, 420, BRICK_FLATS);
    building(-250, -480, 380, 225, 420, BRICK_BALC);
    building(130, -480, 180, 225, 350, BRICK_FLATS);

    // Building site: navy hoarding with a black-and-white chevron band along the top and the odd sign.
    const hoardCv = document.createElement('canvas');
    hoardCv.width = 128; hoardCv.height = 64;
    {
      const g = hoardCv.getContext('2d');
      g.fillStyle = '#1d2a47'; g.fillRect(0, 0, 128, 64);
      g.fillStyle = '#16203a'; g.fillRect(63, 0, 2, 64); g.fillRect(0, 0, 1, 64);
      g.fillStyle = '#f1f1ee'; g.fillRect(0, 0, 128, 7);
      g.fillStyle = '#141414';
      for (let x = -8; x < 136; x += 8) { g.beginPath(); g.moveTo(x, 7); g.lineTo(x + 4, 7); g.lineTo(x + 8, 0); g.lineTo(x + 4, 0); g.fill(); }
    }
    const HOARD_H = 50, HOARD_TILE = 96;
    const hoarding = (x0, z0, x1, z1) => {
      const len = Math.hypot(x1 - x0, z1 - z0);
      const t = new THREE.CanvasTexture(hoardCv);
      t.colorSpace = THREE.SRGBColorSpace;
      t.wrapS = THREE.RepeatWrapping;
      t.repeat.set(len / HOARD_TILE, 1);
      const m = new THREE.Mesh(new THREE.BoxGeometry(len, HOARD_H, 2), new THREE.MeshLambertMaterial({ map: t }));
      m.position.set((x0 + x1) / 2, HOARD_H / 2, (z0 + z1) / 2);
      m.rotation.y = -Math.atan2(z1 - z0, x1 - x0);
      street.add(m);
    };
    hoarding(HX0, fence, X1, fence);
    hoarding(HX0, fence, HX0, -700);
    // Contractor signs: a white oval badge, and an orange safety notice now and then.
    const badgeCv = document.createElement('canvas');
    badgeCv.width = 64; badgeCv.height = 32;
    {
      const g = badgeCv.getContext('2d');
      g.fillStyle = '#f4f4f2'; g.beginPath(); g.ellipse(32, 16, 30, 14, 0, 0, 7); g.fill();
      g.strokeStyle = '#1d2a47'; g.lineWidth = 3; g.beginPath(); g.ellipse(32, 16, 24, 9, 0, 0, 7); g.stroke();
    }
    const badgeMat = new THREE.MeshLambertMaterial({ map: new THREE.CanvasTexture(badgeCv), transparent: true });
    badgeMat.map.colorSpace = THREE.SRGBColorSpace;
    for (let x = HX0 + 120, i = 0; x < X1 - 40; x += 260, i++) {
      const b = new THREE.Mesh(new THREE.PlaneGeometry(22, 11), badgeMat);
      b.position.set(x, 30, fence + 1.2);
      street.add(b);
      if (i % 3 === 1) {
        const s = new THREE.Mesh(new THREE.PlaneGeometry(9, 13), solid('#e2701f'));
        s.position.set(x + 120, 24, fence + 1.2);
        street.add(s);
      }
    }
    // The site behind it: bare earth, a stack of site cabins, a few trees left standing.
    flat(HX0, -720, X1 - HX0, 720 + fence, 0.06, solid('#7a6c5a'));
    for (const [x, z, lvl] of [[520, -330, 0], [520, -330, 1], [610, -330, 0], [1500, -560, 0]]) {
      const c = new THREE.Mesh(new THREE.BoxGeometry(80, 26, 26), solid(lvl ? '#d9dcdf' : '#c4c9cc'));
      c.position.set(x, 13 + lvl * 27, z);
      street.add(c);
    }
    for (let x = HX0 + 200; x < X1; x += srand(260, 420)) bareTree(x, srand(-420, -300), srand(170, 240));
    // A thick line of trees along the back of the site, low buildings peeping over them.
    for (let x = HX0 + 30; x < X1; x += srand(45, 90)) bareTree(x, srand(-700, -660), srand(170, 260));
    for (let x = 1180; x < X1;) {
      const w = srand(150, 300);
      building(x, -1000, w, srand(150, 230), srand(110, 230));
      x += w + srand(20, 60);
    }
    // Cream apartments and a dark glass office tower behind the brick block, the city beyond.
    building(330, -1020, 420, 220, 320, CREAM_FLATS);
    building(780, -1260, 380, 260, 500, DARK_GLASS);
    for (let x = X0; x < X1;) {
      const w = srand(150, 330), d = srand(160, 260);
      building(x, -1350 - d, w, d, srand(250, 520));
      x += w + srand(18, 50);
    }
    for (let x = X0; x < -1010;) {
      const w = Math.min(srand(150, 300), -960 - x);
      building(x, -480, w, 220, srand(160, 380));
      x += w + srand(18, 50);
    }
  }

  // ---- South, the canteen view (pics/PXL_20261117_093511939.jpg, _110739858.jpg): a car park below the
  // windows, our building's brick wing with bay windows to the west, a white office block across the car park,
  // a lane with a graffitied wall, and a terrace of houses beyond. ----
  const PARK = { x0: 757, x1: 1480, z0: 612, z1: 880 };
  const laneZ = PARK.z1, laneW = 64;
  {
    // Car park: two rows of bays off an east-west aisle, white and grey cars, a green-surfaced corner.
    flat(PARK.x0, PARK.z0, PARK.x1 - PARK.x0, PARK.z1 - PARK.z0, 0.05, solid('#55585c'));
    flat(1230, PARK.z0, PARK.x1 - 1230, 95, 0.08, solid('#3f7a52'));
    for (const [x0, x1, z] of [[1240, 1470, 650], [1240, 1470, 690]]) flat(x0, z, x1 - x0, 1.2, 0.12, lineMat);
    const BAY = 30;
    for (const [z0, depth] of [[PARK.z0, 95], [PARK.z1 - 95, 95]]) {
      for (let x = PARK.x0 + 10; x <= PARK.x1 - 10; x += BAY) {
        if (z0 === PARK.z0 && x > 1220) break;
        flat(x, z0, 1.2, depth, 0.12, lineMat);
        if (x + BAY <= PARK.x1 - 10 && !(z0 === PARK.z0 && x + BAY > 1220) && srand(0, 1) < 0.6) {
          car(x + BAY / 2, z0 + depth / 2, Math.PI / 2, ['#e4e4e2', '#d9d9d9', '#b9bcbf', '#7d8288', '#1e1f22'][(srand(0, 5)) | 0]);
        }
      }
    }
    // Black railing along the edge of the lane.
    const rail = solid('#1e1f22');
    const railBar = new THREE.Mesh(new THREE.BoxGeometry(PARK.x1 - PARK.x0, 1.2, 1.2), rail);
    railBar.position.set((PARK.x0 + PARK.x1) / 2, 22, PARK.z1 - 2);
    street.add(railBar);
    for (let x = PARK.x0; x <= PARK.x1; x += 30) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(1.2, 22, 1.2), rail);
      p.position.set(x, 11, PARK.z1 - 2);
      street.add(p);
    }

    // Our building's brick wing, wrapped round the stair/lift core and running south beside the car park,
    // a storey taller than the office. Grey-framed bay windows stick out over the car park.
    const wing = { x: 296, z: 612, w: 461, d: 240 };
    const wingH = FLOOR_DROP + 3 * STOREY_H;
    building(wing.x, wing.z, wing.w, wing.d, wingH, OUR_BRICK);
    const bayFrame = solid('#6d7277'), bayGlass = solid('#3a4652');
    for (let s = 0; s < 3; s++) {
      for (const z of [640, 720, 800]) {
        const y = [26, FLOOR_DROP + 14, FLOOR_DROP + STOREY_H + 14][s];
        const bay = new THREE.Mesh(new THREE.BoxGeometry(10, 42, 54), bayFrame);
        bay.position.set(wing.x + wing.w + 5, y + 21, z);
        street.add(bay);
        const glass = new THREE.Mesh(new THREE.BoxGeometry(10.4, 36, 48), bayGlass);
        glass.position.set(wing.x + wing.w + 5, y + 21, z);
        street.add(glass);
        const cill = new THREE.Mesh(new THREE.BoxGeometry(13, 2, 58), solid('#c9c4ba'));
        cill.position.set(wing.x + wing.w + 6, y - 1, z);
        street.add(cill);
      }
    }

    // Glass curtain-walled offices east of the car park.
    building(1520, 640, 380, 230, 360, DARK_GLASS);

    // The lane.
    flat(X0, laneZ, X1 - X0, laneW, 0.05, asphalt);
    flat(X0, laneZ - 3, X1 - X0, 3, 0.1, kerb);

    // White office block across the lane: five storeys with a glazed stair tower on its east end.
    building(950, laneZ + laneW + 10, 450, 230, 5 * STOREY_H, WHITE_OFFICE);
    const stair = new THREE.Mesh(new THREE.BoxGeometry(50, 5 * STOREY_H + 20, 80), solid('#7f97a8'));
    stair.position.set(1425, (5 * STOREY_H + 20) / 2, laneZ + laneW + 60);
    street.add(stair);
  }

  // Terrace of two-storey houses behind the lane, west and east of the white office block. Their back gardens
  // run down to a concrete wall along the lane; the houses face away from the office (fronts look south).
  {
    const BRICKS = ['#8a4b3a', '#e9e5da', '#7d4636', '#efece4', '#e6dfcf', '#8f5440', '#d9cdb4'];
    const DOORS = ['#1f3b6b', '#7a1f24', '#1e5a3a', '#222222', '#c9a227', '#5b3a6b'];
    const houseW = 84, houseD = 110, eaves = 120, roofH = 42;
    const WALL_T = 3, GARDEN_WALL_H = 40;              // ~2 m concrete garden walls
    const gardenZ = laneZ + laneW;                     // lane-side face of the garden wall
    const back = gardenZ + WALL_T + 52;                // rear wall of the houses
    const concrete = solid('#a9a69e');

    // Elevation texture. Front: door and window downstairs. Rear: back door and kitchen window.
    function elevation(brick, door, rear) {
      const cv = document.createElement('canvas');
      cv.width = 168; cv.height = 240;
      const g = cv.getContext('2d');
      g.fillStyle = brick; g.fillRect(0, 0, 168, 240);
      g.fillStyle = 'rgba(0, 0, 0, 0.08)';
      for (let y = 4; y < 240; y += 8) g.fillRect(0, y, 168, 1);
      const win = (x, y, w, h) => {
        g.fillStyle = '#f1ede4'; g.fillRect(x - 3, y - 3, w + 6, h + 6);
        g.fillStyle = '#34404d'; g.fillRect(x, y, w, h);
        g.fillStyle = '#f1ede4'; g.fillRect(x + w / 2 - 1.5, y, 3, h); g.fillRect(x, y + h / 2 - 1.5, w, 3);
      };
      if (rear) {
        win(26, 36, 36, 48); win(108, 36, 36, 40);
        win(20, 150, 60, 44);
        g.fillStyle = '#f1ede4'; g.fillRect(104, 132, 42, 108);
        g.fillStyle = '#e8e4da'; g.fillRect(110, 138, 30, 102);
        g.fillStyle = '#34404d'; g.fillRect(115, 146, 20, 34);
      } else {
        win(22, 30, 46, 58); win(100, 30, 46, 58);
        win(22, 140, 52, 62);
        g.fillStyle = '#f1ede4'; g.fillRect(102, 128, 46, 112);
        g.fillStyle = door; g.fillRect(108, 136, 34, 104);
        g.fillStyle = '#d4b04a'; g.fillRect(134, 190, 4, 4);
      }
      const t = new THREE.CanvasTexture(cv);
      t.colorSpace = THREE.SRGBColorSpace;
      return new THREE.MeshLambertMaterial({ map: t });
    }

    // Graffiti tag on the stretch of lane wall opposite the canteen.
    const tagCv = document.createElement('canvas');
    tagCv.width = 256; tagCv.height = 40;
    {
      const g = tagCv.getContext('2d');
      g.fillStyle = '#a9a69e'; g.fillRect(0, 0, 256, 40);
      g.lineCap = 'round'; g.lineJoin = 'round';
      for (const [col, w] of [['#1d6a4a', 4], ['#2a2a2a', 1.5]]) {
        g.strokeStyle = col; g.lineWidth = w;
        for (let k = 0; k < 3; k++) {
          const x0 = 20 + k * 80;
          g.beginPath();
          g.moveTo(x0, 30); g.bezierCurveTo(x0 + 10, 2, x0 + 22, 2, x0 + 18, 26);
          g.bezierCurveTo(x0 + 16, 36, x0 + 34, 34, x0 + 36, 12);
          g.lineTo(x0 + 46, 30); g.bezierCurveTo(x0 + 52, 6, x0 + 62, 8, x0 + 58, 24);
          g.stroke();
        }
      }
    }
    const tagTex = new THREE.CanvasTexture(tagCv);
    tagTex.colorSpace = THREE.SRGBColorSpace;

    function terrace(x0, x1) {
      const gardenD = back - gardenZ - WALL_T;
      // Long concrete wall along the lane, with a coping strip on top.
      const laneWall = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, GARDEN_WALL_H, WALL_T), concrete);
      laneWall.position.set((x0 + x1) / 2, GARDEN_WALL_H / 2, gardenZ + WALL_T / 2);
      street.add(laneWall);
      const coping = new THREE.Mesh(new THREE.BoxGeometry(x1 - x0, 1.5, WALL_T + 2), solid('#8f8c85'));
      coping.position.set((x0 + x1) / 2, GARDEN_WALL_H + 0.75, gardenZ + WALL_T / 2);
      street.add(coping);

      for (let x = x0, i = 0; x + houseW <= x1; x += houseW, i++) {
        const brick = BRICKS[(srand(0, BRICKS.length)) | 0];
        const side = solid(brick);
        // BoxGeometry face order: +x, -x, +y, -y, +z (front, facing south), -z (rear, facing the office).
        const m = new THREE.Mesh(new THREE.BoxGeometry(houseW, eaves, houseD), [
          side, side, side, side,
          elevation(brick, DOORS[(srand(0, DOORS.length)) | 0], false),
          elevation(brick, null, true),
        ]);
        m.position.set(x + houseW / 2, eaves / 2, back + houseD / 2);
        street.add(m);
        const step = new THREE.Mesh(new THREE.BoxGeometry(26, 3, 8), solid('#bdb8ae'));
        step.position.set(x + houseW * 0.26, 1.5, back + houseD + 4);
        street.add(step);

        // Back garden: lawn or paving, a dividing wall on the party line, a gate onto the lane.
        const lawn = srand(0, 1) < 0.6;
        flat(x, gardenZ + WALL_T, houseW, gardenD, 0.08, solid(lawn ? '#6f8a52' : '#b3aea4'));
        const divider = new THREE.Mesh(new THREE.BoxGeometry(WALL_T, GARDEN_WALL_H, gardenD), concrete);
        divider.position.set(x, GARDEN_WALL_H / 2, gardenZ + WALL_T + gardenD / 2);
        street.add(divider);
        const gate = new THREE.Mesh(new THREE.BoxGeometry(18, 34, 1), solid(i % 3 ? '#5a3e2b' : '#6f7378'));
        gate.position.set(x + houseW * 0.7, 17, gardenZ - 0.6);
        street.add(gate);
        if (i % 2 === 0) {
          const bin = new THREE.Mesh(new THREE.BoxGeometry(12, 22, 12), solid(i % 4 ? '#2f5d3a' : '#2b2e34'));
          bin.position.set(x + houseW * 0.7 + 18, 11, gardenZ - 8);
          street.add(bin);
        }
        if (srand(0, 1) < 0.3) {
          const shed = new THREE.Mesh(new THREE.BoxGeometry(26, 30, 20), solid('#6b5844'));
          shed.position.set(x + 18, 15, gardenZ + WALL_T + 12);
          street.add(shed);
        }
        // Chimney stack on each party wall, and a dormer in the odd roof.
        const chim = new THREE.Mesh(new THREE.BoxGeometry(10, 26, 18), solid('#7d4636'));
        chim.position.set(x, eaves + roofH - 4, back + houseD / 2);
        street.add(chim);
        if (srand(0, 1) < 0.35) {
          const dormer = new THREE.Mesh(new THREE.BoxGeometry(34, 26, 24), [side, side, solid('#4a4f57'), side, side, solid('#34404d')]);
          dormer.position.set(x + houseW / 2, eaves + 13, back + 16);
          street.add(dormer);
        }
      }
      const n = Math.floor((x1 - x0) / houseW);
      // One continuous slate roof along the terrace, ridge running east-west.
      const shape = new THREE.Shape([
        new THREE.Vector2(-houseD / 2 - 4, 0), new THREE.Vector2(houseD / 2 + 4, 0), new THREE.Vector2(0, roofH),
      ]);
      const roof = new THREE.Mesh(new THREE.ExtrudeGeometry(shape, { depth: n * houseW, bevelEnabled: false }), solid('#4a4f57'));
      roof.rotation.y = Math.PI / 2;
      roof.position.set(x0, eaves, back + houseD / 2);
      street.add(roof);
    }
    terrace(-700, 940);
    terrace(1480, 2300);
    // Steel gate into the lane beside the white office block, and the graffiti opposite the canteen.
    const steel = new THREE.Mesh(new THREE.BoxGeometry(30, 40, 1.5), solid('#7a7f84'));
    steel.position.set(925, 20, gardenZ - 1);
    street.add(steel);
    const tag = new THREE.Mesh(new THREE.PlaneGeometry(200, 30), new THREE.MeshLambertMaterial({ map: tagTex }));
    tag.rotation.y = Math.PI;
    tag.position.set(760, 18, gardenZ - 0.2);
    street.add(tag);
    // Rooftops and chimneys further south.
    for (let x = -700; x < 2300;) {
      const w = srand(140, 280);
      building(x, back + houseD + 160, w, srand(150, 220), srand(120, 260));
      x += w + srand(20, 70);
    }
  }

  // Ground floor of our own building, below the office: the same red brick.
  {
    const h = FLOOR_DROP - 0.5;
    const [x, z, w, d] = MAP.floor;
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), [
      facadeMat(OUR_BRICK, d, h), facadeMat(OUR_BRICK, d, h), solid('#8c877d'), solid('#8c877d'), facadeMat(OUR_BRICK, w, h), facadeMat(OUR_BRICK, w, h),
    ]);
    m.position.set(x + w / 2, h / 2, z + d / 2);
    street.add(m);
  }

  const trees = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.62, 1, 1, 5), solid('#4b433b'), twigs.length);
  twigs.forEach((m, i) => trees.setMatrixAt(i, m));
  trees.frustumCulled = false;
  street.add(trees);

  // Green double-decker bus driving along the north street (moved in render()).
  {
    bus = new THREE.Group();
    const green = solid('#1f7a3a'), glass = solid('#26303a'), cream = solid('#efe8d2'), dark = solid('#1b1d20');
    const L = 210, Wd = 46, Hh = 86;
    const box = (w, h, d, x, y, z, mat) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      bus.add(m);
    };
    box(L, Hh - 8, Wd, 0, 8 + (Hh - 8) / 2, 0, green);              // body
    box(L - 2, 4, Wd + 0.6, 0, 47, 0, cream);                         // band between decks
    box(L - 24, 14, Wd + 0.8, -6, 34, 0, glass);                      // lower deck windows
    box(L - 14, 15, Wd + 0.8, 0, 65, 0, glass);                       // upper deck windows
    box(1, 26, Wd - 8, L / 2 + 0.3, 30, 0, glass);                    // windscreen
    box(1, 15, Wd - 6, L / 2 + 0.3, 65, 0, glass);                    // upper front window
    box(1.2, 6, Wd - 14, L / 2 + 0.6, 78, 0, solid('#f2b632'));       // destination blind
    box(L - 4, 2, Wd - 4, 0, Hh + 1, 0, solid('#d8d3c4'));            // roof
    box(L + 2, 6, Wd + 1, 0, 9, 0, dark);                             // bumper strip
    for (const wx of [-L / 2 + 34, L / 2 - 40]) {
      for (const wz of [-Wd / 2, Wd / 2]) {
        const wheel = new THREE.Mesh(new THREE.CylinderGeometry(10, 10, 5, 16), dark);
        wheel.rotation.x = Math.PI / 2;
        wheel.position.set(wx, 10, wz);
        bus.add(wheel);
      }
    }
    // Near-side lane of the north road, clear of the parked cars.
    bus.position.set(BUS_X0, 0, -45 - 50);
    street.add(bus);
  }
}

// Ceiling only covers the building so the sky shows through the windows.
// Suspended ceiling: 600 mm off-white tiles in a thin grid (about 13 map units per tile).
const CEIL_TILE = 13;
const ceilTex = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.fillStyle = '#f3f2ee'; g.fillRect(0, 0, 64, 64);
  // Faint speckle, like mineral fibre tiles.
  for (let i = 0; i < 260; i++) { g.fillStyle = `rgba(120,118,110,${Math.random() * 0.12})`; g.fillRect(Math.random() * 64, Math.random() * 64, 1, 1); }
  g.fillStyle = '#d9d7cf'; g.fillRect(0, 0, 64, 2); g.fillRect(0, 0, 2, 64);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(MAP.floor[2] / CEIL_TILE, MAP.floor[3] / CEIL_TILE);
  t.anisotropy = renderer.capabilities.getMaxAnisotropy();
  return t;
})();
const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(MAP.floor[2], MAP.floor[3]), new THREE.MeshBasicMaterial({ color: '#d2d4d7', map: ceilTex }));
ceiling.rotation.x = Math.PI / 2;
ceiling.position.set(MAP.floor[0] + MAP.floor[2] / 2, WALL_H, MAP.floor[1] + MAP.floor[3] / 2);
scene.add(ceiling);
const PANEL_GLOW = 2.5;  // brighter than white, so tone mapping burns them out
const PANEL_MAT = {
  on: new THREE.MeshBasicMaterial({ color: new THREE.Color('#fffbe8').multiplyScalar(PANEL_GLOW) }),
  off: new THREE.MeshBasicMaterial({ color: '#7a786f' }),
  red: new THREE.MeshBasicMaterial({ color: '#ff2a2a' }),
};
const LIGHT_PANELS = [];
let lightPanels;  // all of them, as one instanced mesh
{
  // Ceiling light panels on a grid across the floor.
  const [fx, fy, fw, fh] = MAP.floor;
  // Square LED panels, each filling one ceiling tile, with a thin white frame.
  const geo = new THREE.PlaneGeometry(CEIL_TILE - 1.6, CEIL_TILE - 1.6);
  const frameGeo = new THREE.PlaneGeometry(CEIL_TILE, CEIL_TILE);
  const frameMat = new THREE.MeshBasicMaterial({ color: '#c9c8c2' });
  const snap = (v, o) => o + Math.round((v - o) / CEIL_TILE) * CEIL_TILE + CEIL_TILE / 2;
  // AC cassettes: square white units with a grey grille, between some of the lights.
  const acBody = standard({ color: '#f1f1ee' });
  const acGrille = new THREE.MeshBasicMaterial({ color: '#9a9b98' });
  let n = 0;
  for (let gx = fx + 40; gx < fx + fw; gx += 80) for (let gy = fy + 32; gy < fy + fh; gy += 64) {
    const x = snap(gx, fx), y = snap(gy, fy);
    if (pointInRects(x, y, WALLS)) continue;
    const fr = new THREE.Mesh(frameGeo, frameMat);
    fr.rotation.x = Math.PI / 2;
    fr.position.set(x, WALL_H - 0.3, y);
    scene.add(fr);
    if (((gx - fx) / 80 + (gy - fy) / 64) % 4 === 1 && !pointInRects(gx + 40, gy + 32, WALLS) && gy + 32 < fy + fh && gx + 40 < fx + fw) {
      const ax = snap(gx + 40, fx), ay = snap(gy + 32, fy);
      const body = new THREE.Mesh(GEO.box, acBody);
      body.scale.set(CEIL_TILE + 4, 1.4, CEIL_TILE + 4);
      body.position.set(ax, WALL_H - 0.7, ay);
      const gr = new THREE.Mesh(new THREE.PlaneGeometry(CEIL_TILE - 4, CEIL_TILE - 4), acGrille);
      gr.rotation.x = Math.PI / 2;
      gr.position.set(ax, WALL_H - 1.45, ay);
      scene.add(body, gr);
    }
    // Some panels are on dodgy ballasts (flicker later on); every fifth becomes an emergency light.
    LIGHT_PANELS.push({ x, y, mat: PANEL_MAT.on, flicky: Math.random() < 0.18, emergency: n++ % 5 === 2, phase: Math.random() * 100 });
  }
  geo.rotateX(Math.PI / 2);
  lightPanels = new THREE.InstancedMesh(geo, new THREE.MeshBasicMaterial(), LIGHT_PANELS.length);
  LIGHT_PANELS.forEach((p, i) => {
    lightPanels.setMatrixAt(i, new THREE.Matrix4().makeTranslation(p.x, WALL_H - 0.5, p.y));
    lightPanels.setColorAt(i, PANEL_MAT.on.color);
  });
  scene.add(lightPanels);
}

// Monitors: screens show a desktop until shot, then go black and cracked.
const MONITORS = [];
// Hands of the colleague still typing away at his desk by the window (animated in render()).
const TYPING = [];
// His screen: the machine name on a dark login-style screen.
const screenMaterial = (map) => standard({ color: '#050608', emissive: '#ffffff', emissiveMap: map, roughness: 0.15 });  // lit, under shiny glass
const WORKER_SCREEN = (() => {
  const c = document.createElement('canvas');
  c.width = 256; c.height = 144;
  const g = c.getContext('2d');
  g.fillStyle = '#0f2a4a'; g.fillRect(0, 0, 256, 144);
  g.fillStyle = '#163a63'; g.fillRect(0, 0, 256, 18);
  g.fillStyle = '#e9eef4';
  g.font = 'bold 40px monospace';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  g.fillText('AMSQAPY3', 128, 70);
  g.fillStyle = '#8fb3d9'; g.fillRect(64, 100, 128, 3);
  g.fillStyle = '#1b1e24'; g.fillRect(0, 132, 256, 12);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 8;
  return screenMaterial(t);
})();
function screenTexture(kind) {
  const c = document.createElement('canvas');
  c.width = 96; c.height = 64;
  const g = c.getContext('2d');
  if (kind === 'cracked') {
    g.fillStyle = '#07080a'; g.fillRect(0, 0, 96, 64);
    g.strokeStyle = 'rgba(230,235,240,0.85)'; g.lineWidth = 1.2;
    const cx = rand(30, 66), cy = rand(20, 44);
    for (let i = 0; i < 11; i++) {
      let x = cx, y = cy, a = Math.random() * Math.PI * 2;
      g.beginPath(); g.moveTo(x, y);
      for (let j = 0; j < 5; j++) { a += rand(-0.5, 0.5); x += Math.cos(a) * rand(6, 14); y += Math.sin(a) * rand(6, 14); g.lineTo(x, y); }
      g.stroke();
    }
    g.fillStyle = 'rgba(255,255,255,0.5)';
    g.beginPath(); g.arc(cx, cy, 3, 0, 7); g.fill();
  } else {
    const bg = ['#2f6fb5', '#1f7a6a', '#3d4f8f', '#2a5d9e'][kind];
    g.fillStyle = bg; g.fillRect(0, 0, 96, 64);
    g.fillStyle = '#f4f6f8'; g.fillRect(8, 7, 80, 50);       // a window
    g.fillStyle = '#c8ccd2'; g.fillRect(8, 7, 80, 6);
    g.fillStyle = kind % 2 ? '#1f8f4a' : '#7d8794';
    for (let y = 17; y < 54; y += 5) for (let x = 11; x < 85; x += 15) g.fillRect(x, y, kind % 2 ? 12 : rand(6, 13), 2);  // spreadsheet / email
    g.fillStyle = '#1b1e24'; g.fillRect(0, 58, 96, 6);        // taskbar
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const SCREEN_MATS = [0, 1, 2, 3].map((k) => screenMaterial(screenTexture(k)));
const CRACKED_MATS = [0, 1, 2].map(() => screenMaterial(screenTexture('cracked')));
const MONITOR_BACK = standard({ color: '#22252b' });
function repairMonitor(m) {
  const mats = [0, 1, 2, 3, 4, 5].map(() => MONITOR_BACK);
  for (const f of m.faces) mats[f] = (m.faceOn && m.faceOn[f]) || m.on;
  m.mesh.material = mats;
  m.broken = false;
}
function breakMonitor(m) {
  const mats = m.mesh.material.slice();
  for (const f of m.faces) mats[f] = pick(CRACKED_MATS);
  m.mesh.material = mats;
  m.broken = true;
}

// Box with its footprint given as a map rect.
let buildInto = scene;  // furnish() points this at a group while it builds a stand-in
function rectBox(r, y0, h, mat) {
  const m = new THREE.Mesh(new THREE.BoxGeometry(r.w, h, r.h), mat);
  m.position.set(r.x + r.w / 2, y0 + h / 2, r.y + r.h / 2);
  buildInto.add(m);
  return m;
}

// Furniture modelled in Blender (tools/make_furniture.py), one .glb per kind. furnish() notes where each piece goes
// and builds a stand-in out of boxes; when the model loads, every copy is drawn as instances and the stand-ins go.
const FURNITURE = {};
for (const k of ['task_chair', 'board_chair', 'canteen_chair', 'monitor', 'keyboard', 'bench_desk', 'office_desk', 'canteen_table', 'dracaena', 'palm']) {
  FURNITURE[k] = { spots: [], standIns: new THREE.Group() };
  scene.add(FURNITURE[k].standIns);
}
// `at` is { x, z } plus optional y, a (rotation about y) and sx/sy/sz (scale). build(g) makes the stand-in, either in
// local coordinates in g (which is placed for it) or in map coordinates with rectBox.
function furnish(kind, at, build) {
  const o = new THREE.Group(), f = FURNITURE[kind];
  o.position.set(at.x, at.y || 0, at.z);
  o.rotation.y = at.a || 0;
  o.scale.set(at.sx || 1, at.sy || 1, at.sz || 1);
  o.updateMatrix();
  f.spots.push(o.matrix.clone());
  o.scale.setScalar(1);
  f.standIns.add(o);
  buildInto = f.standIns;
  if (build) build(o);
  buildInto = scene;
}
function loadFurniture() {
  const loader = new GLTFLoader(), m4 = new THREE.Matrix4();
  return Promise.all(Object.entries(FURNITURE).map(async ([kind, f]) => {
    if (!f.spots.length) return;
    try {
      const gltf = await loader.loadAsync(`models/furniture/${kind}.glb`);
      gltf.scene.updateMatrixWorld(true);
      gltf.scene.traverse((o) => {
        if (!o.isMesh) return;
        if (LOW) {
          const { color, side, metalness } = o.material;
          o.material = new THREE.MeshLambertMaterial({ color, side });
          if (metalness > 0.9) o.material.color.multiplyScalar(0.8);
        } else o.material.envMapIntensity = ENV_LIGHT;
        const inst = new THREE.InstancedMesh(o.geometry, o.material, f.spots.length);
        f.spots.forEach((m, i) => inst.setMatrixAt(i, m4.multiplyMatrices(m, o.matrixWorld)));
        inst.castShadow = inst.receiveShadow = true;
        scene.add(inst);
      });
      scene.remove(f.standIns);
      // Inside the modelled frame only the screens show, so skip the other faces of their box.
      if (kind === 'monitor') for (const { mesh, faces } of MONITORS) {
        mesh.geometry.groups = mesh.geometry.groups.filter((g) => faces.includes(g.materialIndex));
        mesh.castShadow = false;
      }
    } catch (err) {
      console.warn(`Furniture model ${kind} failed to load; keeping the box version.`, err);
    }
  }));
}
// Window runs along horizontal walls: index into MAP.walls plus the x span that is glazed.
// `inside` is which side of the wall the room is on (+1 = larger y), for the roller blinds.
const WINDOWS = [
  { wall: 0, x0: 64, x1: 1471, inside: 1 },   // north face, full length
  { wall: 3, x0: 64, x1: 290, inside: -1 },   // R.01 board room, south
  { wall: 4, x0: 755, x1: 996, inside: -1 },  // R.07 kitchen, south
];
const SILL_H = 16, HEAD_H = 50;
// Door openings, from the floor plan. `h`: in a horizontal wall. a0..a1 is the gap along the wall, c/t the
// wall's position and thickness across it. The open leaf hangs from `hinge` (0 = a0 end, 1 = a1 end) and
// swings into side `into` (+1 = larger coordinate). No hinge means an open doorway.
const DOORS = [
  { h: true, a0: 215, a1: 250, c: 241, t: 8, hinge: 0, into: -1 },   // D04 meeting room R.02
  { h: true, a0: 262, a1: 297, c: 241, t: 8, hinge: 1, into: -1 },   // D05 office R.03
  { h: true, a0: 515, a1: 550, c: 241, t: 8, hinge: 0, into: -1 },   // D06 office R.04
  { h: false, a0: 362, a1: 397, c: 186, t: 8, hinge: 0, into: -1 },  // D03 store room
  { h: true, a0: 240, a1: 290, c: 405, t: 8, hinge: 0, into: 1 },    // D02 board room R.01
  { h: true, a0: 925, a1: 962, c: 386, t: 8, hinge: 1, into: 1 },    // D08 kitchen R.07
  { h: true, a0: 110, a1: 150, c: 352, t: 8 },                       // comms room / store room opening
];
const DOOR_H = 44;
const MEETING_ROOM = { x: 64, y: 105, w: 187, h: 136 };  // R.02
{
  // Colours sampled from the photos in pics/.
  const wallMat = matte('#f1f2f3');
  const black = matte('#1d1e21', 0.45, 0.2);
  const glassMat = standard({ color: '#cfe6f5', transparent: true, opacity: 0.2, depthWrite: false, roughness: 0.04, envMapIntensity: 2 });
  const frostMat = new THREE.MeshBasicMaterial({ color: '#eef3f3', transparent: true, opacity: 0.6, depthWrite: false });
  const blindMat = matte('#eceae4');
  const oakMat = standard({ map: loadTex('oak.jpg'), roughness: 0.55 });
  // Oak with the grain running along x (for table tops whose long side is east-west).
  const oakAcross = (() => {
    const t = loadTex('oak.jpg');
    t.center.set(0.5, 0.5);
    t.rotation = Math.PI / 2;
    return standard({ map: t });
  })();

  WALLS.forEach((r, i) => {
    // Glass fronts on R.02-R.04: full-height glazing in black frames, frosted band, bulkhead above.
    if (r.y === 241 && r.w >= 60) {
      const GH = 52, mid = { ...r, y: r.y + r.h / 2 - 1, h: 2 };
      rectBox(r, GH, WALL_H - GH, wallMat);
      rectBox({ ...r, y: r.y + r.h / 2 - 0.25, h: 0.5 }, 0, GH, glassMat);
      rectBox({ ...r, y: r.y + r.h / 2 - 0.5, h: 1 }, 20, 12, frostMat);
      rectBox(mid, 0, 1.5, black);
      rectBox(mid, GH - 1.5, 1.5, black);
      const n = Math.max(1, Math.round(r.w / 40));
      for (let k = 0; k <= n; k++) {
        const x = clamp(r.x + (r.w * k) / n - 0.75, r.x, r.x + r.w - 1.5);
        rectBox({ ...mid, x, w: 1.5 }, 0, GH, black);
      }
      return;
    }
    const win = WINDOWS.find((w) => w.wall === i);
    if (!win) { rectBox(r, 0, WALL_H, wallMat); return; }
    // Solid wall either side of the glazing, then sill + header + glass + mullions across it.
    if (win.x0 > r.x) rectBox({ ...r, w: win.x0 - r.x }, 0, WALL_H, wallMat);
    if (win.x1 < r.x + r.w) rectBox({ ...r, x: win.x1, w: r.x + r.w - win.x1 }, 0, WALL_H, wallMat);
    const span = { ...r, x: win.x0, w: win.x1 - win.x0 };
    rectBox(span, 0, SILL_H, wallMat);
    rectBox(span, HEAD_H, WALL_H - HEAD_H, wallMat);
    rectBox({ ...span, y: r.y + r.h / 2 - 0.25, h: 0.5 }, SILL_H, HEAD_H - SILL_H, glassMat);
    rectBox({ ...span, y: r.y - 0.5, h: r.h + 1 }, SILL_H - 1, 1.5, black);
    rectBox({ ...span, y: r.y - 0.5, h: r.h + 1 }, HEAD_H - 0.5, 1.5, black);
    const n = Math.max(1, Math.round(span.w / 55));
    for (let k = 0; k <= n; k++) {
      const x = span.x + (span.w * k) / n;
      rectBox({ x: x - 1, y: r.y + 1, w: 2, h: r.h - 2 }, SILL_H, HEAD_H - SILL_H, black);
    }
    // White roller blinds, each bay pulled down a different amount.
    const by = win.inside > 0 ? r.y + r.h + 0.3 : r.y - 1.3;
    for (let k = 0; k < n; k++) {
      const bx0 = span.x + (span.w * k) / n + 1.2, bx1 = span.x + (span.w * (k + 1)) / n - 1.2;
      // North-side blinds are all rolled up; the others hang part-way down.
      const drop = win.wall === 0 ? 1.5 : (HEAD_H - SILL_H) * rand(0.25, 0.6);
      rectBox({ x: bx0, y: by, w: bx1 - bx0, h: 0.4 }, HEAD_H - drop, drop, blindMat);
      rectBox({ x: bx0, y: by - 0.3, w: bx1 - bx0, h: 1.4 }, HEAD_H - 1.5, 1.5, blindMat);  // roller cassette
      rectBox({ x: bx0, y: by - 0.2, w: bx1 - bx0, h: 0.8 }, HEAD_H - drop - 0.8, 0.8, matte('#c9c7c0'));  // bottom bar
    }
  });
  // White skirting, as in every photo (not on the glass fronts).
  const skirt = matte('#f7f7f5');
  for (const r of WALLS) if (!(r.y === 241 && r.w >= 60)) rectBox({ x: r.x - 0.5, y: r.y - 0.5, w: r.w + 1, h: r.h + 1 }, 0, 3, skirt);

  // Doors: black frames, a white lintel over the opening, and an oak leaf standing open.
  for (const d of DOORS) {
    const R = (a0, a1, b0, b1) => (d.h ? { x: a0, y: b0, w: a1 - a0, h: b1 - b0 } : { x: b0, y: a0, w: b1 - b0, h: a1 - a0 });
    const b0 = d.c - 0.5, b1 = d.c + d.t + 0.5;
    rectBox(R(d.a0, d.a1, d.c, d.c + d.t), DOOR_H + 1.5, WALL_H - DOOR_H - 1.5, wallMat);
    rectBox(R(d.a0, d.a1, b0, b1), DOOR_H, 1.5, black);
    rectBox(R(d.a0, d.a0 + 1.5, b0, b1), 0, DOOR_H, black);
    rectBox(R(d.a1 - 1.5, d.a1, b0, b1), 0, DOOR_H, black);
    if (d.hinge === undefined) continue;
    const ha = d.hinge ? d.a1 - 2.7 : d.a0 + 1.5, len = d.a1 - d.a0 - 3;
    const edge = d.into > 0 ? d.c + d.t : d.c;
    const lb0 = d.into > 0 ? edge : edge - len, lb1 = d.into > 0 ? edge + len : edge;
    rectBox(R(ha, ha + 1.2, lb0, lb1), 0.3, DOOR_H - 0.6, oakMat);
    // Lever handle near the leading edge, both faces.
    const hb = d.into > 0 ? lb1 - 4 : lb0 + 1;
    rectBox(R(ha - 0.8, ha + 2, hb, hb + 3), 21, 0.7, matte('#b9bcc0', 0.3, 0.8));
  }

  const deskTop = matte('#eef0f1');
  const legMat = matte('#232427');
  const screenMat = matte('#1b1c20', 0.4, 0);
  const fabric = matte('#d3d5d7');
  const greyFrame = matte('#a2a5a9');
  for (const r of DESKS) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    const board = pointInRects(cx, cy, [BOARD_ROOM, MEETING_ROOM]);
    const kitchen = pointInRects(cx, cy, [KITCHEN]);
    const cluster = !board && !kitchen && Math.max(r.w, r.h) >= 60;
    const alongY = r.h > r.w, len = alongY ? r.h : r.w, wid = alongY ? r.w : r.h;
    // Rect from coordinates along / across the desk's long axis.
    const L = (a0, a1, b0, b1) => (alongY
      ? { x: r.x + b0, y: r.y + a0, w: b1 - b0, h: a1 - a0 }
      : { x: r.x + a0, y: r.y + b0, w: a1 - a0, h: b1 - b0 });

    if (board) {
      // Light oak meeting table with a black cable tray down the middle and oak legs.
      rectBox(r, DESK_H - 2, 2, alongY ? oakMat : oakAcross);
      rectBox(L(4, len - 4, wid / 2 - 1.5, wid / 2 + 1.5), DESK_H, 0.2, black);
      for (const a of [6, len - 8]) for (const b of [4, wid - 6]) rectBox(L(a, a + 2, b, b + 2), 0, DESK_H - 2, oakMat);
      continue;
    }
    // Where the desk's model goes: modelled wid x len, with its long side along x (tables) or z (benches).
    const place = (mw, ml, longX) => ({ x: cx, z: cy, a: alongY === longX ? Math.PI / 2 : 0, sx: (longX ? len : wid) / mw, sz: (longX ? wid : len) / ml });
    if (kitchen) furnish('canteen_table', place(120, 30, true), () => {
      // Long white canteen tables on grey A-frame legs.
      rectBox(r, DESK_H - 1.5, 1.5, deskTop);
      for (const a of [2, len / 2 - 0.75, len - 3.5]) {
        for (const b of [1, wid - 2.5]) rectBox(L(a, a + 1.5, b, b + 1.5), 0, DESK_H - 1.5, greyFrame);
        rectBox(L(a, a + 1.5, 1, wid - 1), DESK_H - 3, 1.5, greyFrame);
      }
    });
    if (kitchen) continue;
    if (!cluster || len < 100) {
      // Single office desk: white top on black legs.
      furnish('office_desk', place(60, 32, true), () => {
        rectBox(r, DESK_H - 1.5, 1.5, deskTop);
        for (const a of [1, len - 2.5]) for (const b of [1, wid - 2.5]) rectBox(L(a, a + 1.5, b, b + 1.5), 0, DESK_H - 1.5, legMat);
      });
      if (!cluster) continue;
    } else {
      // Back-to-back bench desks: grey fabric screen down the spine, black leg frames, black pedestals.
      furnish('bench_desk', place(65, 165, false), () => {
        rectBox(r, DESK_H - 1.5, 1.5, deskTop);
        rectBox(L(1, len - 1, wid / 2 - 0.6, wid / 2 + 0.6), DESK_H, 8, fabric);
        const nLeg = Math.max(1, Math.round((len - 6) / 40));
        for (let k = 0; k <= nLeg; k++) {
          const a = 3 + ((len - 6) * k) / nLeg;
          for (const b of [2, wid - 3.5]) rectBox(L(a - 0.75, a + 0.75, b, b + 1.5), 0, DESK_H - 1.5, legMat);
          rectBox(L(a - 0.75, a + 0.75, 2, wid - 2), DESK_H - 3, 1.5, legMat);
          rectBox(L(a - 0.75, a + 0.75, 1, 4.5), 0, 1, legMat);
          rectBox(L(a - 0.75, a + 0.75, wid - 4.5, wid - 1), 0, 1, legMat);
        }
        for (let t = 25; t < len - 10; t += 40) {
          rectBox(L(t + 6, t + 14, wid / 2 - 11, wid / 2 - 2), 0, 12, legMat);
          rectBox(L(t + 6, t + 14, wid / 2 + 2, wid / 2 + 11), 0, 12, legMat);
        }
      });
    }
    // Monitors along the spine; back-to-back screens, one on each broad face.
    for (let t = 25; t < len - 10; t += 40) {
      const mx = alongY ? cx : r.x + t, my = alongY ? r.y + t : cy;
      const mr = alongY ? { x: mx - 1, y: my - 8, w: 2, h: 16 } : { x: mx - 8, y: my - 1, w: 16, h: 2 };
      // The lit panels are a box of our own, so they can be broken; the model is the frame round it and the stand.
      const pr = alongY ? { x: mx - 1.15, y: my - 7.6, w: 2.3, h: 15.2 } : { x: mx - 7.6, y: my - 1.15, w: 15.2, h: 2.3 };
      const mesh = rectBox(pr, DESK_H + 1.6, 8.2, screenMat);
      furnish('monitor', { x: mx, y: DESK_H, z: my, a: alongY ? 0 : Math.PI / 2 }, () => {
        rectBox(alongY ? { x: mx - 2, y: my - 3, w: 4, h: 6 } : { x: mx - 3, y: my - 2, w: 6, h: 4 }, DESK_H, 1.6, legMat);
      });
      // A keyboard and mouse in front of each side (modelled for someone on the +x side).
      for (const s of [0, 1]) {
        const a = (alongY ? 0 : Math.PI / 2) + s * Math.PI + rand(-0.12, 0.12), off = wid / 2 - 9;
        furnish('keyboard', { x: mx + (alongY ? (s ? -off : off) : 0), y: DESK_H, z: my + (alongY ? 0 : (s ? off : -off)), a });
      }
      const on = SCREEN_MATS[MONITORS.length % SCREEN_MATS.length];
      const faces = alongY ? [0, 1] : [4, 5];
      MONITORS.push({ r: { x: mr.x - 1, y: mr.y - 1, w: mr.w + 2, h: mr.h + 2 }, mesh, faces, on, broken: false });
    }
  }
  // The colleague by the window sits at the third bench from the east wall, on its north (window) end.
  const workerDesk = DESKS.filter((r) => r.y === 135 && r.h >= 60).sort((a, b) => b.x - a.x)[2];
  const workerSeat = { x: workerDesk.x + workerDesk.w + 7, y: workerDesk.y + 25 };
  for (const m of MONITORS) {
    const p = m.mesh.position;
    if (Math.abs(p.x - (workerDesk.x + workerDesk.w / 2)) < 1 && Math.abs(p.z - workerSeat.y) < 1) m.faceOn = { 0: WORKER_SCREEN };  // +x face, toward him
  }
  for (const m of MONITORS) repairMonitor(m);

  // Chairs (decoration only). Each faces local +x; `a` is the direction it faces in map space.
  const MAT_CHAIR = {
    task: { seat: matte('#d9dbdd'), back: matte('#c4c7ca'), base: matte('#efefed') },     // open plan
    board: { seat: matte('#e6e3dc'), back: matte('#1f2023'), base: matte('#c3c6ca', 0.25, 0.9) },    // board room
    canteen: { seat: matte('#b5b8bb'), back: matte('#b5b8bb'), base: matte('#9fa2a6') },  // kitchen
  };
  const star = (g, mat, n, len) => {
    for (let i = 0; i < n; i++) {
      const a = (i / n) * Math.PI * 2;
      const s = part(GEO.box, mat, len, 0.8, 1.2, Math.cos(a) * len / 2, 0.6, Math.sin(a) * len / 2, g);
      s.rotation.y = -a;
    }
  };
  const chair = (kind, x, z, a) => furnish(`${kind}_chair`, { x, z, a: -a + rand(-0.25, 0.25) }, (g) => {
    const m = MAT_CHAIR[kind];
    if (kind === 'canteen') {
      // Moulded shell on four thin legs.
      part(GEO.box, m.seat, 9, 1.4, 9, 0, 10, 0, g);
      part(GEO.box, m.back, 1.4, 10, 9, -4.5, 16, 0, g).rotation.z = 0.12;
      for (const lx of [-3.8, 3.8]) for (const lz of [-3.8, 3.8]) part(GEO.box, m.base, 0.6, 10, 0.6, lx, 5, lz, g);
    } else {
      part(GEO.box, m.seat, 10, 2.2, 10, 0, 10.5, 0, g);
      part(GEO.box, m.back, 1.4, kind === 'task' ? 13 : 10, 9.5, -5, kind === 'task' ? 19 : 17.5, 0, g).rotation.z = 0.1;
      if (kind === 'board') for (const s of [-1, 1]) part(GEO.box, m.back, 7, 0.8, 0.8, -1, 15, s * 5, g);
      part(GEO.box, m.base, 1.2, 9, 1.2, 0, 5, 0, g);
      star(g, m.base, kind === 'task' ? 5 : 4, kind === 'task' ? 9 : 10);
    }
  });
  for (const r of DESKS) {
    const cx = r.x + r.w / 2, cy = r.y + r.h / 2;
    if (pointInRects(cx, cy, [BOARD_ROOM, MEETING_ROOM])) {
      const n = Math.max(2, Math.floor(r.w / 22));
      for (let i = 0; i < n; i++) {
        const x = r.x + (r.w * (i + 0.5)) / n;
        chair('board', x, r.y - 8, Math.PI / 2);
        chair('board', x, r.y + r.h + 8, -Math.PI / 2);
      }
      chair('board', r.x - 8, cy, 0);
      chair('board', r.x + r.w + 8, cy, Math.PI);
    } else if (pointInRects(cx, cy, [KITCHEN])) {
      const n = Math.floor(r.w / 20);
      for (let i = 0; i < n; i++) {
        const x = r.x + (r.w * (i + 0.5)) / n;
        if (Math.random() < 0.9) chair('canteen', x, r.y - 7, Math.PI / 2);
        if (Math.random() < 0.9) chair('canteen', x, r.y + r.h + 7, -Math.PI / 2);
      }
    } else if (Math.max(r.w, r.h) >= 60) {
      for (let t = 25; t < r.h - 10; t += 40) {
        if (Math.random() < 0.85) chair('task', r.x - 7, r.y + t, 0);
        if (r === workerDesk && t === 25) continue;  // his seat, placed below
        if (Math.random() < 0.85) chair('task', r.x + r.w + 7, r.y + t, Math.PI);
      }
    }
  }

  // The colleague: grey hair, blue t-shirt, sitting facing west at his screen and typing. Built facing local +x.
  {
    chair('task', workerSeat.x, workerSeat.y, Math.PI);
    const g = new THREE.Group();
    const shirt = matte('#2f62b0'), pants = matte('#2b2f3a'), skin = matte('#e2b79c'), grey = matte('#b4b5b2');
    for (const s of [-1, 1]) {
      part(GEO.box, pants, 11, 5, 4.6, 3.5, 13, s * 2.8, g);         // thigh
      part(GEO.box, pants, 4.6, 12, 4.6, 8.5, 6.5, s * 2.8, g);      // shin
      part(GEO.box, matte('#1b1b1b'), 7, 2, 5, 10, 1, s * 2.8, g);  // shoe
      part(GEO.box, shirt, 4.2, 6, 4.2, -0.5, 26, s * 9.6, g);       // short sleeve
      part(GEO.box, skin, 3.6, 7, 3.6, -0.5, 20, s * 9.6, g);        // upper arm
      part(GEO.box, skin, 13, 3, 3.6, 5.5, 17.4, s * 7.6, g).rotation.y = s * 0.18;  // forearm to the keyboard
      const hand = part(GEO.box, skin, 3.4, 1.8, 3.4, 12.6, 17.2, s * 5.2, g);
      TYPING.push({ m: hand, y: 17.2, phase: s > 0 ? 0 : 1.7 });
    }
    part(GEO.box, shirt, 8, 15, 15, -1, 22.5, 0, g).rotation.z = -0.06;  // torso, leaning in a touch
    const head = new THREE.Group();
    head.position.set(0, 30, 0);
    head.rotation.z = -0.12;  // looking down at the screen
    g.add(head);
    part(GEO.box, skin, 3, 2.5, 3, -0.5, 0, 0, head);  // neck
    part(GEO.box, skin, 10, 10, 9, 0.5, 6, 0, head);
    part(GEO.box, matte('#2a2420'), 0.6, 1.4, 1.6, 5.6, 7, -2.2, head);
    part(GEO.box, matte('#2a2420'), 0.6, 1.4, 1.6, 5.6, 7, 2.2, head);
    part(GEO.box, grey, 10.6, 2, 9.6, 0.2, 11.6, 0, head);  // grey hair: top, back and sides
    part(GEO.box, grey, 2, 7, 9.6, -4.8, 8, 0, head);
    for (const s of [-1, 1]) part(GEO.box, grey, 5, 4, 0.8, -1.5, 9, s * 4.8, head);
    g.position.set(workerSeat.x, 0, workerSeat.y);
    g.rotation.y = Math.PI;  // facing west, at the screen
    scene.add(g);
  }

  // Tall plants: dracaena in a blue pot (open plan) or a palm in a black pot (board room).
  const leafMats = ['#3f7a35', '#4f8f3c', '#356b2c', '#5d9a45'].map((c) => matte(c, 0.6));
  const LEAF_GEO = new THREE.BoxGeometry(1.4, 0.25, 1);
  LEAF_GEO.translate(0, 0, 0.5);
  const tuft = (g, x, y, z, n, len) => {
    for (let i = 0; i < n; i++) {
      const leaf = new THREE.Mesh(LEAF_GEO, pick(leafMats));
      leaf.scale.set(1, 1, len * rand(0.7, 1.1));
      leaf.position.set(x, y, z);
      leaf.rotation.set(-rand(0.1, 1.1), (i / n) * Math.PI * 2 + rand(-0.3, 0.3), 0, 'YXZ');
      g.add(leaf);
    }
  };
  const plant = (cx, cz, size, potColor, palm) => furnish(palm ? 'palm' : 'dracaena', { x: cx, z: cz, a: rand(0, 6.28) }, (g) => {
    const pot = new THREE.Mesh(new THREE.CylinderGeometry(size * 0.5, size * 0.36, 11, 16), matte(potColor));
    pot.position.y = 5.5;
    g.add(pot);
    part(new THREE.CircleGeometry(size * 0.46, 16), matte('#2e241b'), 1, 1, 1, 0, 10.6, 0, g).rotation.x = -Math.PI / 2;
    const trunk = matte('#6b5a45');
    for (const [dx, dz, h] of palm ? [[0, 0, 14], [1.5, 1, 20], [-1.5, 0.5, 26]] : [[0, 0, 30], [1.2, 0.8, 22]]) {
      part(GEO.box, trunk, 0.9, h, 0.9, dx, 11 + h / 2, dz, g);
      tuft(g, dx, 11 + h, dz, palm ? 9 : 14, palm ? 16 : 10);
    }
  });
  const beige = matte('#ddd6c8');
  const red = matte('#c4231c', 0.3, 0);
  const chrome = matte('#c3c6ca', 0.25, 0.9);
  const white = matte('#f2f2ef', 0.4, 0);

  // Props: plants, water cooler, printer + shredder, metal cupboards, phone pods.
  for (const p of PROPS) {
    const cx = p.x + p.w / 2, cz = p.y + p.h / 2;
    if (p.kind === 'plant') {
      plant(cx, cz, p.w, '#1f3d6e', false);
    } else if (p.kind === 'cooler') {
      rectBox(p, 0, 16, matte('#e8e8e6'));
      const bottle = new THREE.Mesh(new THREE.CylinderGeometry(4, 4, 11, 12), standard({ color: '#7fb8e6', transparent: true, opacity: 0.7 }));
      bottle.position.set(cx, 21.5, cz);
      scene.add(bottle);
      part(GEO.box, matte('#3a6fb0'), 1, 1.5, 1.5, p.x + p.w + 0.3, 12, cz - 2, scene);
      part(GEO.box, matte('#c43a3a'), 1, 1.5, 1.5, p.x + p.w + 0.3, 12, cz + 2, scene);
    } else if (p.kind === 'printer') {
      // White lockable cupboard with an HP colour laser on top and paper beside it; shredder to the left.
      rectBox(p, 0, 12, white);
      rectBox({ x: cx - 0.3, y: p.y - 0.3, w: 0.6, h: 0.4 }, 1, 10, matte('#c9c9c6'));
      rectBox({ x: p.x + 3, y: p.y + 1.5, w: 17, h: p.h - 3 }, 12, 6, white);
      rectBox({ x: p.x + 3.5, y: p.y + 2, w: 16, h: p.h - 4 }, 18, 1, matte('#3b3d42'));
      rectBox({ x: p.x + 5, y: p.y + 1, w: 5, h: 2 }, 17, 1.5, matte('#2a2c30'));          // touch panel
      rectBox({ x: p.x + 22, y: p.y + 3, w: 8, h: 10 }, 12, 3, matte('#e9eef4'));         // ream of paper
      rectBox({ x: p.x + 22, y: p.y + 3, w: 8, h: 10 }, 13.5, 0.6, matte('#3d8fd0'));
      part(GEO.box, matte('#3fd36b'), 1.5, 0.5, 1, p.x + 18, 17.2, p.y + 1, scene);
      rectBox({ x: p.x - 12, y: p.y + 1, w: 11, h: 12 }, 0, 15, black);                    // shredder
      rectBox({ x: p.x - 9, y: p.y + 0.6, w: 5, h: 0.4 }, 2, 9, matte('#3a3c40'));
    } else if (p.kind === 'cabinet') {
      // Grey steel two-door cupboard.
      const h = PROP_H.cabinet, alongX = p.w > p.h;
      rectBox(p, 0, h, matte('#a9aaa6', 0.5, 0.3));
      const seam = alongX ? { x: cx - 0.2, y: p.y - 0.2, w: 0.4, h: 0.3 } : { x: p.x - 0.2, y: cz - 0.2, w: 0.3, h: 0.4 };
      rectBox(seam, 1, h - 2, matte('#6e706d'));
      const lock = alongX ? { x: cx + 1, y: p.y - 0.6, w: 1.4, h: 0.6 } : { x: p.x - 0.6, y: cz + 1, w: 0.6, h: 1.4 };
      rectBox(lock, h * 0.6, 2, black);
    } else if (p.kind === 'coffeebar') {
      // White side table on thin grey legs, two black bean-to-cup machines, round grey bin underneath,
      // and a yellow wet-floor sign folded beside it.
      const grey = matte('#8f9296');
      rectBox(p, 15.5, 1.2, white);
      for (const x of [p.x + 0.5, p.x + p.w - 1.5]) for (const y of [p.y + 0.5, p.y + p.h - 1.5]) rectBox({ x, y, w: 1, h: 1 }, 0, 15.5, grey);
      rectBox({ x: p.x + 1, y: p.y + 1, w: 11, h: 9 }, 16.7, 13, black);
      rectBox({ x: p.x + 2.5, y: p.y + 10, w: 4, h: 0.15 }, 25, 3, new THREE.MeshBasicMaterial({ color: '#7fc4e8' }));  // touch screen
      rectBox({ x: p.x + 3, y: p.y + 7, w: 6, h: 4 }, 16.7, 0.8, matte('#3a3c40'));     // drip tray
      rectBox({ x: p.x + 5, y: p.y + 8, w: 2, h: 2 }, 18, 1.8, matte('#f4f4f2', 0.4, 0));       // cup
      rectBox({ x: p.x + 13.5, y: p.y + 1.5, w: 9, h: 8.5 }, 16.7, 12, black);
      rectBox({ x: p.x + 17.5, y: p.y + 10, w: 1, h: 0.15 }, 25.5, 1, new THREE.MeshBasicMaterial({ color: '#3f8cff' }));
      const bin = new THREE.Mesh(new THREE.CylinderGeometry(4, 3.6, 10, 18), grey);
      bin.position.set(p.x + 8, 5, cz + 0.5);
      const lid = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 0.6, 18), matte('#a6a9ad'));
      lid.position.set(p.x + 8, 10.3, cz + 0.5);
      scene.add(bin, lid);
      const sign = new THREE.Group();
      const yellow = matte('#e8c21e');
      part(GEO.box, yellow, 4, 12, 0.3, 0, 6, -1.2, sign).rotation.x = 0.18;
      part(GEO.box, yellow, 4, 12, 0.3, 0, 6, 1.2, sign).rotation.x = -0.18;
      sign.position.set(p.x + 23, 0, cz + 1);
      scene.add(sign);
    } else if (p.kind === 'pod') {
      // Two black-framed glass phone pods against the core: oak lining, beige sofa, small black table.
      const H = PROP_H.pod, n = 2, pw = p.w / n;
      for (let i = 0; i < n; i++) {
        const x0 = p.x + i * pw, x1 = x0 + pw;
        for (const x of [x0, x1 - 1.5]) for (const y of [p.y, p.y + p.h - 1.5]) rectBox({ x, y, w: 1.5, h: 1.5 }, 0, H, black);
        rectBox({ x: x0, y: p.y, w: pw, h: p.h }, H - 3, 3, black);
        rectBox({ x: x0, y: p.y, w: pw, h: p.h }, 0, 1.2, black);
        rectBox({ x: x0 + 1.5, y: p.y + 1.5, w: pw - 3, h: p.h - 3 }, H - 3.6, 0.6, oakMat);  // oak ceiling
        rectBox({ x: x0 + 1.5, y: p.y + p.h - 2.5, w: pw - 3, h: 1 }, 1.2, H - 4.2, oakMat); // oak back
        for (const x of [x0 + 0.5, x1 - 1]) rectBox({ x, y: p.y + 1.5, w: 0.5, h: p.h - 3 }, 1.2, H - 4.2, glassMat);
        rectBox({ x: x0 + 1.5, y: p.y + 0.5, w: pw - 3, h: 0.5 }, 1.2, H - 4.2, glassMat);
        rectBox({ x: (x0 + x1) / 2 - 0.6, y: p.y, w: 1.2, h: 1.5 }, 0, H, black);           // door stile
        rectBox({ x: (x0 + x1) / 2 + 1, y: p.y - 1, w: 4, h: 0.8 }, 25, 0.8, black);         // handle
        rectBox({ x: x0 + 3, y: p.y + p.h - 13, w: pw - 6, h: 10 }, 0, 9, beige);             // sofa seat
        rectBox({ x: x0 + 3, y: p.y + p.h - 6, w: pw - 6, h: 3.5 }, 9, 10, beige);            // sofa back
        rectBox({ x: x0 + 8, y: p.y + 5, w: 14, h: 7 }, 15, 0.8, black);                       // table
        rectBox({ x: x0 + 14, y: p.y + 8, w: 1.4, h: 1.4 }, 0, 15, black);
        part(GEO.box, PANEL_MAT.on, pw - 10, 0.2, p.h - 12, (x0 + x1) / 2, H - 3.8, cz, scene);  // pod light
      }
    }
  }

  // Red extinguishers on chrome stands, as in the corridor photos.
  const extinguisher = (x, z) => {
    const g = new THREE.Group();
    part(GEO.box, chrome, 7, 0.6, 5, 0, 0.3, 0, g);
    part(GEO.box, chrome, 0.7, 14, 0.7, -2.6, 7, 0, g);
    part(GEO.box, chrome, 0.7, 14, 0.7, 2.6, 7, 0, g);
    part(GEO.box, chrome, 6, 0.7, 0.7, 0, 14, 0, g);
    const body = new THREE.Mesh(new THREE.CylinderGeometry(1.7, 1.7, 10, 12), red);
    body.position.set(0, 6.5, 1.5);
    g.add(body);
    part(GEO.box, black, 0.9, 2, 0.9, 0, 12.5, 1.5, g);
    part(GEO.box, black, 0.6, 7, 0.6, 1.8, 7, 2.6, g);
    g.position.set(x, 0, z);
    scene.add(g);
    return g;
  };
  extinguisher(546.5, 382);
  extinguisher(1463, 388).rotation.y = Math.PI / 2;
  extinguisher(985, 380);

  // Green running-man exit signs: hanging over the corridors, and on the wall over the fire exit.
  const exitTex = (() => {
    const c = document.createElement('canvas');
    c.width = 128; c.height = 48;
    const g = c.getContext('2d');
    g.fillStyle = '#119a4a'; g.fillRect(0, 0, 128, 48);
    g.fillStyle = '#fff'; g.strokeStyle = '#fff'; g.lineWidth = 5; g.lineCap = 'round';
    g.fillRect(14, 8, 34, 32);
    g.fillStyle = '#119a4a';
    g.fillRect(19, 13, 24, 22);
    g.fillStyle = '#fff';
    g.beginPath(); g.arc(78, 12, 5, 0, 7); g.fill();
    g.beginPath(); g.moveTo(74, 20); g.lineTo(68, 32); g.lineTo(60, 40); g.moveTo(68, 32); g.lineTo(78, 36); g.lineTo(80, 44);
    g.moveTo(74, 20); g.lineTo(64, 24); g.moveTo(74, 20); g.lineTo(84, 26); g.stroke();
    g.beginPath(); g.moveTo(96, 24); g.lineTo(118, 24); g.moveTo(110, 16); g.lineTo(118, 24); g.lineTo(110, 32); g.stroke();
    const t = new THREE.CanvasTexture(c);
    t.colorSpace = THREE.SRGBColorSpace;
    return t;
  })();
  const exitFace = new THREE.MeshBasicMaterial({ map: exitTex });
  const exitEdge = new THREE.MeshBasicMaterial({ color: '#e8e8e4' });
  const exitMats = [exitEdge, exitEdge, exitEdge, exitEdge, exitFace, exitFace];
  const exitSign = (x, z, rotY, hang) => {
    const g = new THREE.Group();
    part(new THREE.BoxGeometry(1, 1, 1), exitMats, 13, 5, 0.8, 0, 0, 0, g);
    if (hang) for (const s of [-4, 4]) part(GEO.box, chrome, 0.3, hang, 0.3, s, 2.5 + hang / 2, 0, g);
    g.position.set(x, hang ? WALL_H - 3 - hang : 48, z);
    g.rotation.y = rotY;
    scene.add(g);
  };
  exitSign(520, 300, Math.PI / 2, 4);
  exitSign(700, 330, Math.PI / 2, 4);
  exitSign(1180, 355, Math.PI / 2, 4);
  exitSign(1470.3, 355, -Math.PI / 2, 0);

  // Sign on the core so players know where the stairs are.
  const sc = document.createElement('canvas');
  sc.width = 512; sc.height = 64;
  const c = sc.getContext('2d');
  c.fillStyle = '#1e5a3a'; c.fillRect(0, 0, 512, 64);
  c.fillStyle = '#fff'; c.font = 'bold 34px system-ui, sans-serif'; c.textAlign = 'center';
  c.fillText('STAIRS · LIFTS · WCs', 256, 44);
  const tex = new THREE.CanvasTexture(sc);
  tex.colorSpace = THREE.SRGBColorSpace;
  const sign = new THREE.Mesh(new THREE.PlaneGeometry(96, 12), new THREE.MeshBasicMaterial({ map: tex }));
  sign.rotation.y = Math.PI;
  sign.position.set(520, 51, 387.4);
  scene.add(sign);

  // Oak double fire doors out to the lifts and toilets, on the core's north face, in a black frame.
  const CORE_Y = 388, DOOR_X = 520, DOOR_W = 40, LIFT_DOOR_H = 42;
  const steel = matte('#b8bcc2');
  rectBox({ x: DOOR_X - DOOR_W / 2 - 2, y: CORE_Y - 1.2, w: DOOR_W + 4, h: 1.2 }, 0, LIFT_DOOR_H + 2, black);
  for (const side of [-1, 1]) {
    const cx = DOOR_X + side * (DOOR_W / 4 + 0.25);
    rectBox({ x: cx - DOOR_W / 4 + 0.25, y: CORE_Y - 1.8, w: DOOR_W / 2 - 1, h: 0.6 }, 0, LIFT_DOOR_H, oakMat);
    // Tall vision panel and push bar on each leaf.
    rectBox({ x: cx - 1.5, y: CORE_Y - 2, w: 3, h: 0.3 }, 14, 22, matte('#2a3036'));
    rectBox({ x: cx - DOOR_W / 4 + 2, y: CORE_Y - 2.8, w: DOOR_W / 2 - 5, h: 0.8 }, 18, 1, steel);
  }

  // Board room: large wall-mounted screen on the west wall showing a world map.
  {
    const sc2 = document.createElement('canvas');
    sc2.width = 512; sc2.height = 256;
    const g = sc2.getContext('2d');
    g.fillStyle = '#123a5e'; g.fillRect(0, 0, 512, 256);
    g.strokeStyle = 'rgba(255, 255, 255, 0.12)'; g.lineWidth = 1;
    for (let lon = -150; lon <= 180; lon += 30) { const x = (lon + 180) / 360 * 512; g.beginPath(); g.moveTo(x, 0); g.lineTo(x, 256); g.stroke(); }
    for (let lat = -60; lat <= 60; lat += 30) { const y = (90 - lat) / 180 * 256; g.beginPath(); g.moveTo(0, y); g.lineTo(512, y); g.stroke(); }
    // Rough continent outlines as [lon, lat] points, equirectangular projection.
    const LAND = [
      [[-168, 66], [-140, 70], [-110, 73], [-80, 72], [-62, 60], [-55, 50], [-66, 44], [-76, 35], [-81, 25], [-90, 29], [-97, 26], [-97, 18], [-88, 15], [-83, 9], [-79, 8], [-85, 12], [-92, 15], [-105, 20], [-112, 30], [-118, 34], [-124, 40], [-124, 48], [-133, 56], [-150, 60], [-165, 60]],
      [[-55, 82], [-30, 83], [-20, 75], [-40, 65], [-50, 62], [-55, 70]],
      [[-80, 9], [-72, 12], [-60, 9], [-50, 0], [-35, -6], [-40, -22], [-48, -28], [-58, -38], [-65, -55], [-72, -50], [-72, -35], [-70, -18], [-76, -14], [-81, -5], [-78, 2]],
      [[-10, 36], [-9, 43], [-2, 44], [-5, 48], [5, 53], [8, 57], [5, 62], [15, 69], [28, 71], [40, 67], [60, 70], [80, 73], [100, 77], [120, 73], [140, 72], [160, 70], [180, 68], [180, 65], [165, 60], [160, 52], [142, 46], [135, 43], [130, 35], [122, 31], [121, 25], [110, 20], [106, 10], [100, 13], [98, 8], [103, 1], [98, 16], [92, 22], [88, 21], [80, 15], [77, 8], [72, 20], [67, 25], [57, 25], [48, 30], [45, 40], [36, 36], [28, 37], [26, 40], [20, 40], [16, 38], [12, 44], [8, 44], [3, 43], [-1, 37]],
      [[35, 30], [48, 30], [56, 25], [58, 22], [52, 16], [44, 12], [38, 20]],
      [[-17, 21], [-16, 12], [-8, 4], [5, 5], [9, 4], [10, -5], [12, -17], [18, -34], [25, -34], [33, -26], [35, -19], [40, -10], [40, -2], [51, 11], [43, 12], [32, 31], [20, 31], [10, 37], [-6, 36], [-10, 30]],
      [[44, -25], [47, -25], [50, -15], [49, -12], [44, -17]],
      [[114, -22], [122, -17], [130, -12], [137, -12], [142, -11], [146, -19], [153, -26], [150, -37], [140, -38], [132, -32], [115, -34]],
      [[-5, 50], [1, 51], [-2, 56], [-5, 58], [-6, 55]],
      [[130, 31], [140, 35], [142, 40], [141, 45], [139, 39], [132, 34]],
      [[109, 1], [117, 7], [119, 1], [116, -4], [110, -3]],
      [[95, 5], [106, -6], [104, -5], [98, 1]],
      [[166, -46], [174, -41], [178, -38], [172, -34], [168, -45]],
      [[-180, -72], [180, -72], [180, -90], [-180, -90]],
    ];
    g.fillStyle = '#5fa36b';
    for (const poly of LAND) {
      g.beginPath();
      poly.forEach(([lon, lat], i) => g[i ? 'lineTo' : 'moveTo']((lon + 180) / 360 * 512, (90 - lat) / 180 * 256));
      g.closePath();
      g.fill();
    }
    const tex2 = new THREE.CanvasTexture(sc2);
    tex2.colorSpace = THREE.SRGBColorSpace;
    const SCREEN_X = 64, SCREEN_Y = 509;
    rectBox({ x: SCREEN_X, y: SCREEN_Y - 38, w: 2, h: 76 }, 15, 40, screenMat);
    const screen = new THREE.Mesh(new THREE.PlaneGeometry(72, 36), new THREE.MeshBasicMaterial({ map: tex2 }));
    screen.rotation.y = Math.PI / 2;
    screen.position.set(SCREEN_X + 2.1, 35, SCREEN_Y);
    scene.add(screen);
  }

  // Board room dressing (decorative; nothing here blocks movement): palm in the corner by the screen,
  // whiteboard easel, oak sideboard under the window, coat stand by the door, two pendant lamps.
  {
    plant(80, 428, 13, '#202124', true);
    const easel = new THREE.Group();
    for (const s of [-1, 1]) part(GEO.box, black, 0.8, 40, 0.8, s * 8, 20, 0, easel).rotation.z = s * 0.06;
    part(GEO.box, black, 0.8, 34, 0.8, 0, 17, -6, easel).rotation.x = -0.18;
    part(GEO.box, black, 20, 26, 1, 0, 30, 0.6, easel);
    part(GEO.box, matte('#fbfbf9'), 18.6, 24.6, 0.4, 0, 30, 1.2, easel);
    part(GEO.box, matte('#e64b4b'), 4, 2, 0.2, -5, 39, 1.5, easel);
    easel.position.set(98, 0, 585);
    easel.rotation.y = Math.PI * 0.85;
    scene.add(easel);
    rectBox({ x: 150, y: 590, w: 70, h: 10 }, 0, 15, oakAcross);
    rectBox({ x: 186, y: 589.6, w: 0.4, h: 0.4 }, 1, 13, matte('#b99b74'));
    const jar = new THREE.Mesh(new THREE.CylinderGeometry(2, 2, 4, 10), standard({ color: '#cfe0e8', transparent: true, opacity: 0.6 }));
    jar.position.set(165, 17, 595);
    scene.add(jar);
    const stand = new THREE.Group();
    part(GEO.box, black, 1, 44, 1, 0, 22, 0, stand);
    star(stand, black, 4, 9);
    for (let i = 0; i < 6; i++) {
      const hook = part(GEO.box, black, 3, 0.7, 0.7, 0, 30 + (i % 3) * 5, 0, stand);
      hook.rotation.y = i * 1.05;
      hook.rotation.z = 0.5;
    }
    stand.position.set(280, 0, 592);
    scene.add(stand);
    const shade = matte('#ecebe7');
    const bulb = new THREE.MeshBasicMaterial({ color: '#fff6dc' });
    for (const x of [150, 205]) {
      part(GEO.box, black, 0.3, 14, 0.3, x, WALL_H - 7, 509, scene);
      const cone = new THREE.Mesh(new THREE.CylinderGeometry(1.2, 7, 4, 20, 1, true), shade);
      cone.material.side = THREE.DoubleSide;
      cone.position.set(x, WALL_H - 16, 509);
      scene.add(cone);
      const glow = new THREE.Mesh(new THREE.CircleGeometry(3.5, 16), bulb);
      glow.rotation.x = Math.PI / 2;
      glow.position.set(x, WALL_H - 17.5, 509);
      scene.add(glow);
    }
  }

  // Kitchen: navy units with brass bar handles and a white worktop, wall cabinets above, a tall dark
  // steel fridge at the end of the run, sink, coffee machine and water dispenser on the worktop.
  {
    const unitMat = matte('#232c3d', 0.45, 0);
    const topMat = matte('#ebe9e3', 0.3, 0);
    const brass = matte('#c7a259', 0.3, 0.8);
    for (const r of UNITS) {
      rectBox(r, 0, 17, unitMat);
      rectBox({ x: r.x - 0.5, y: r.y - 0.5, w: r.w + 1, h: r.h + 1 }, 17, 1.5, topMat);
      // Wall cabinets: shallower, hung against whichever side of the run touches a wall.
      const alongY = r.h > r.w;
      const wallHigh = alongY
        ? pointInRects(r.x + r.w + 2, r.y + r.h / 2, WALLS)
        : pointInRects(r.x + r.w / 2, r.y + r.h + 2, WALLS);
      const wall = alongY
        ? { x: wallHigh ? r.x + r.w - 7 : r.x, y: r.y, w: 7, h: r.h }
        : { x: r.x, y: wallHigh ? r.y + r.h - 7 : r.y, w: r.w, h: 7 };
      rectBox(wall, 36, 16, unitMat);
      // Pale stone splashback between worktop and wall cabinets.
      const back = alongY
        ? { x: wallHigh ? r.x + r.w - 0.6 : r.x, y: r.y, w: 0.6, h: r.h }
        : { x: r.x, y: wallHigh ? r.y + r.h - 0.6 : r.y, w: r.w, h: 0.6 };
      rectBox(back, 18.5, 17.5, matte('#e3e0d8'));
      // Door seams and brass handles every cabinet width, on the face toward the room.
      const len = alongY ? r.h : r.w;
      for (let t = 10; t < len; t += 20) {
        const face = (o, w = 0.6) => (alongY
          ? { x: wallHigh ? r.x - o : r.x + r.w + o - w, y: r.y + t - 2, w, h: 4 }
          : { x: r.x + t - 2, y: wallHigh ? r.y - o : r.y + r.h + o - w, w: 4, h: w });
        rectBox(face(0.6), 14, 0.8, brass);
        const vh = alongY
          ? { x: wallHigh ? wall.x - 0.6 : wall.x + wall.w, y: r.y + t + 6, w: 0.6, h: 0.8 }
          : { x: r.x + t + 6, y: wallHigh ? wall.y - 0.6 : wall.y + wall.h, w: 0.8, h: 0.6 };
        rectBox(vh, 37, 5, brass);
        const seam = alongY
          ? { x: wallHigh ? r.x - 0.2 : r.x + r.w, y: r.y + t + 9.8, w: 0.2, h: 0.4 }
          : { x: r.x + t + 9.8, y: wallHigh ? r.y - 0.2 : r.y + r.h, w: 0.4, h: 0.2 };
        rectBox(seam, 0.5, 16, matte('#141a25'));
      }
    }
    // Fridge-freezer at the south end of the west run.
    const steelDark = matte('#45484d', 0.35, 0.6);
    rectBox({ x: 754, y: 566, w: 14, h: 34 }, 0, 52, steelDark);
    rectBox({ x: 768, y: 582.8, w: 0.3, h: 0.4 }, 1, 50, matte('#202226'));
    for (const y of [580, 585.2]) rectBox({ x: 768, y, w: 0.8, h: 0.8 }, 20, 16, matte('#9a9da2', 0.35, 0.8));
    rectBox({ x: 768, y: 570, w: 0.4, h: 8 }, 26, 10, matte('#2b2d31'));  // water dispenser recess
    // Sink and tap on the west run.
    rectBox({ x: 756, y: 440, w: 8, h: 20 }, 18.55, 0.2, matte('#b9bcc0', 0.3, 0.8));
    rectBox({ x: 755, y: 449, w: 1, h: 1 }, 18.5, 8, matte('#c8cbcf', 0.2, 0.9));
    rectBox({ x: 755, y: 449, w: 4, h: 1 }, 25.5, 1, matte('#c8cbcf', 0.2, 0.9));
    // Hot water dispenser (white with a blue glow) by the corner.
    rectBox({ x: 769, y: 395, w: 7, h: 7 }, 18.5, 11, matte('#f4f4f2', 0.4, 0));
    rectBox({ x: 770, y: 401.9, w: 5, h: 0.3 }, 25, 3, matte('#2a6fb5'));
    // TV on a moss-wall panel on the east wall, facing the tables.
    const mossTex = (() => {
      const c = document.createElement('canvas');
      c.width = 160; c.height = 80;
      const g = c.getContext('2d');
      g.fillStyle = '#1f3a1c'; g.fillRect(0, 0, 160, 80);
      for (let i = 0; i < 1600; i++) {
        g.fillStyle = pick(['#2d5227', '#3a6630', '#24451f', '#4a7a3a', '#1a3218']);
        g.beginPath(); g.arc(Math.random() * 160, Math.random() * 80, rand(1, 2.6), 0, 7); g.fill();
      }
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const moss = new THREE.Mesh(new THREE.BoxGeometry(1.5, 32, 72), matte('#ffffff'));
    moss.material = standard({ map: mossTex });
    moss.position.set(995.2, 38, 500);
    scene.add(moss);
    rectBox({ x: 993.2, y: 478, w: 1.2, h: 44 }, 30, 25, black);
    const tvScreen = new THREE.Mesh(new THREE.PlaneGeometry(42, 23), new THREE.MeshBasicMaterial({ color: '#141519' }));
    tvScreen.rotation.y = -Math.PI / 2;
    tvScreen.position.set(993.1, 42.5, 500);
    scene.add(tvScreen);

    // ---- Details from pics/PXL_20261112_103640405.jpg ----
    const cyl = (rad, h, x, y0, z, mat, seg = 14) => {
      const m = new THREE.Mesh(new THREE.CylinderGeometry(rad, rad, h, seg), mat);
      m.position.set(x, y0 + h / 2, z);
      scene.add(m);
      return m;
    };
    const TOP = 18.5;
    const navy = matte('#1f2b4a');
    const steel = matte('#b9bcc0', 0.3, 0.8);
    // Tall housing unit at the end of the north run with a built-in black combi oven.
    rectBox({ x: 868, y: 394, w: 17, h: 13.5 }, 0, 52, unitMat);
    rectBox({ x: 869.5, y: 407.5, w: 14, h: 0.3 }, 22, 11, matte('#0d0e11', 0.1, 0));      // oven glass
    rectBox({ x: 869.5, y: 407.5, w: 14, h: 0.35 }, 31.5, 1.5, matte('#2b2d31')); // control strip
    rectBox({ x: 870, y: 407.6, w: 13, h: 0.4 }, 29.5, 0.6, steel);                  // oven handle
    for (const [y0, h] of [[1, 20], [34, 17]]) {
      rectBox({ x: 868.5, y: 407.5, w: 16, h: 0.15 }, y0 + h, 0.3, matte('#141a25')); // door seam
      rectBox({ x: 870, y: 407.5, w: 0.8, h: 0.6 }, y0 + h / 2 - 3, 6, brass);          // brass bar
    }
    // Drawer stack: four drawers with horizontal brass bars, next to the tall unit.
    rectBox({ x: 847, y: 406, w: 19.6, h: 0.8 }, 0.5, 16.3, unitMat);
    for (let i = 0; i < 4; i++) {
      const y0 = 0.5 + i * 4.1;
      if (i) rectBox({ x: 847, y: 406.8, w: 19.6, h: 0.1 }, y0 - 0.15, 0.3, matte('#141a25'));
      rectBox({ x: 852.5, y: 406.8, w: 8.5, h: 0.6 }, y0 + 2.6, 0.7, brass);
    }
    // Worktop clutter: navy kettle and canisters with brass lids, glass jar, kitchen roll, wooden bowl.
    cyl(2.1, 5, 822, TOP, 400, navy);
    cyl(1.2, 0.8, 822, TOP + 5, 400, brass);
    rectBox({ x: 824, y: 399.6, w: 1.6, h: 0.8 }, TOP + 1.5, 3.5, navy);              // kettle handle
    rectBox({ x: 818.4, y: 399.7, w: 1.6, h: 0.6 }, TOP + 3, 1, navy);                 // spout
    [[804, 4.8], [808.2, 4.2], [812.2, 3.6]].forEach(([x, h]) => {
      cyl(1.7, h, x, TOP, 399.5, navy);
      cyl(1.75, 0.6, x, TOP + h, 399.5, brass);
    });
    cyl(1.3, 3.6, 792, TOP, 400, standard({ color: '#d8e6ec', transparent: true, opacity: 0.55 }));
    cyl(1.6, 5.5, 784, TOP, 399.5, matte('#f6f5f0'));                               // kitchen roll
    cyl(0.4, 6.5, 784, TOP, 399.5, steel, 6);
    cyl(2.6, 1.8, 830, TOP, 401, matte('#a87a4a'), 18);                             // wooden bowl
    // West run, as in the photo: countertop dishwasher by the corner, then the sink with a drainer,
    // washing-up liquid, brush, glasses, a yellow cloth and a grey mug.
    rectBox({ x: 755.5, y: 410, w: 11, h: 16 }, TOP, 11, matte('#f4f4f2', 0.4, 0));
    rectBox({ x: 756, y: 426, w: 6, h: 0.2 }, TOP + 2, 5, matte('#9a9b98'));           // side grille
    rectBox({ x: 766.5, y: 412, w: 0.2, h: 5 }, TOP + 8, 1.2, matte('#3a3c40'));
    rectBox({ x: 756, y: 430, w: 8, h: 9 }, TOP + 0.05, 0.25, steel);                     // drainer
    for (const [y, c] of [[432, '#57b5a8'], [434, '#d9c24a']]) cyl(0.75, 2.6, 758, TOP + 0.3, y, standard({ color: c, transparent: true, opacity: 0.7 }), 10);
    rectBox({ x: 760, y: 435, w: 0.6, h: 4 }, TOP + 0.3, 0.6, black);                    // dish brush
    cyl(1, 4.5, 758, TOP, 470, matte('#2f8a3a'));                                       // washing-up liquid
    cyl(0.5, 1.2, 758, TOP + 4.5, 470, matte('#c43a3a'), 8);
    rectBox({ x: 759, y: 462, w: 4.5, h: 4 }, TOP, 0.25, matte('#f2d13a'));             // cloth
    cyl(1.3, 2, 762, TOP, 478, matte('#55585d'));                                       // mug
    // Wall clock over the coffee station, thermostat beside the door, smoke detector on the ceiling.
    const clockTex = (() => {
      const c = document.createElement('canvas');
      c.width = c.height = 64;
      const g = c.getContext('2d');
      g.fillStyle = '#f6f6f3'; g.fillRect(0, 0, 64, 64);
      g.fillStyle = '#222';
      for (let i = 0; i < 12; i++) { const a = (i / 12) * Math.PI * 2; g.fillRect(32 + Math.cos(a) * 26 - 1, 32 + Math.sin(a) * 26 - 1, 2, 2); }
      g.strokeStyle = '#222'; g.lineWidth = 3; g.lineCap = 'round';
      g.beginPath(); g.moveTo(32, 32); g.lineTo(26, 44); g.moveTo(32, 32); g.lineTo(32, 10); g.stroke();
      const t = new THREE.CanvasTexture(c);
      t.colorSpace = THREE.SRGBColorSpace;
      return t;
    })();
    const rim = new THREE.Mesh(new THREE.CylinderGeometry(4.2, 4.2, 0.8, 24), matte('#8a8d91'));
    rim.rotation.x = Math.PI / 2;
    rim.position.set(890, 47, 394.4);
    const face = new THREE.Mesh(new THREE.CircleGeometry(3.7, 24), standard({ map: clockTex }));
    face.position.set(890, 47, 394.85);
    scene.add(rim, face);
    rectBox({ x: 920, y: 394, w: 3, h: 0.6 }, 31, 4, matte('#f4f4f2', 0.4, 0));               // thermostat
    rectBox({ x: 920.6, y: 394.6, w: 1.8, h: 0.1 }, 33, 1.4, matte('#2a3a4a'));
    cyl(1.4, 1, 905, WALL_H - 1.6, 455, matte('#f1f1ee'), 16);                         // smoke detector
  }

  // Faint red rings marking spawn points.
  const ringMat = new THREE.MeshBasicMaterial({ color: '#c83232', transparent: true, opacity: 0.35 });
  for (const s of MAP.spawns) {
    const m = new THREE.Mesh(new THREE.RingGeometry(14, 16, 32), ringMat);
    m.rotation.x = -Math.PI / 2;
    m.position.set(s.x, 0.2, s.y);
    scene.add(m);
  }
}

// The office is built from hundreds of little boxes. Now they're all in place, merge the ones that share a material
// into single meshes, which saves far more draw calls than the shadows cost. Anything that moves or changes material
// later (typing hands, light panels, screens, stand-ins waiting for their models) is left alone.
// A roof slab to keep the sun out. The light meets its top face, well clear of the ceiling line, so none leaks in there.
const roof = rectBox({ x: FX - 2, y: FY - 2, w: FW + 4, h: FH + 4 }, WALL_H + 0.1, 5, new THREE.MeshLambertMaterial({ color: '#8a8a86', shadowSide: THREE.FrontSide }));
{
  const skip = new Set([street, camera, ceiling, ...TYPING.map((t) => t.m), lightPanels, ...MONITORS.map((m) => m.mesh)]);
  for (const f of Object.values(FURNITURE)) skip.add(f.standIns);
  for (const o of scene.children) {
    if (o !== street && o !== camera) o.traverse((c) => {
      if (!c.isMesh || c === ceiling) return;
      c.receiveShadow = true;
      c.castShadow = ![].concat(c.material).some((m) => m.transparent || m.isMeshBasicMaterial);
    });
  }
  scene.updateMatrixWorld(true);
  mergeStatic(scene, skip);
  mergeStatic(street, new Set([bus]));
  street.traverse((o) => { o.renderOrder = 1; });  // drawn after the office, which hides most of it
}
// Merges everything under `root` that shares a material, except the objects in `skip` and their children.
function mergeStatic(root, skip) {
  const toRoot = root.matrixWorld.clone().invert(), groups = new Map(), taken = [];
  const add = (material, geometry, o) => {
    if (!groups.has(material)) groups.set(material, { geos: [], like: o });
    groups.get(material).geos.push(geometry.applyMatrix4(o.matrixWorld).applyMatrix4(toRoot));
  };
  const collect = (o) => {
    if (skip.has(o)) return;
    const mats = [].concat(o.material || []);
    if (o.isMesh && !o.isInstancedMesh && o.geometry.index && !mats.some((m) => m.transparent)) {
      if (!Array.isArray(o.material)) add(o.material, o.geometry.clone(), o);
      // One material per face: take the faces apart.
      else for (const f of o.geometry.groups) {
        const g = o.geometry.clone();
        g.clearGroups();
        g.setIndex([...o.geometry.index.array.slice(f.start, f.start + f.count)]);
        add(mats[f.materialIndex], g, o);
      }
      taken.push(o);
    }
    o.children.forEach(collect);
  };
  root.children.forEach(collect);
  for (const o of taken) {
    if (o.children.length) throw new Error('mergeStatic: a merged mesh has children');
    o.removeFromParent();
  }
  for (const [material, { geos, like }] of groups) {
    const merged = new THREE.Mesh(mergeGeometries(geos), material);
    merged.castShadow = like.castShadow;
    merged.receiveShadow = like.receiveShadow;
    root.add(merged);
  }
}

// What indoor materials reflect: a rough sketch of the office (pale walls, carpet, rows of light panels, a strip of
// windows to the north). Much quicker to load than capturing the real scene, and as blurred reflections it looks the same.
if (!LOW) {
  const room = new THREE.Scene();
  const slab = (color, gain, w, h, d, x, y, z) => {
    const m = new THREE.Mesh(GEO.box, new THREE.MeshBasicMaterial({ color: new THREE.Color(color).multiplyScalar(gain), side: THREE.DoubleSide }));
    m.scale.set(w, h, d);
    m.position.set(x, y, z);
    room.add(m);
  };
  slab('#b9b8b4', 0.8, 600, 60, 400, 0, -8, 0);         // walls and ceiling
  slab('#8f8778', 0.6, 598, 1, 398, 0, -37, 0);         // carpet
  slab('#a9c4dc', 1.3, 560, 34, 1, 0, -6, -198);        // windows
  for (let x = -240; x <= 240; x += 80) for (let z = -160; z <= 160; z += 64) slab('#fffbe8', 7, 12, 0.5, 12, x, 21, z);
  const pmrem = new THREE.PMREMGenerator(renderer);
  scene.environment = pmrem.fromScene(room, 0, 1, 1000).texture;
  pmrem.dispose();
}
// The sun's shadows are only drawn when `lightingStale` is set: at the start, and again once the furniture is in.
let lightingStale = true;
const furnitureLoaded = loadFurniture().then(() => { lightingStale = true; });
function bakeLighting() {
  lightingStale = false;
  sun.shadow.needsUpdate = true;
}

// Everything per-game lives in this group so a restart can clear it in one go.
const dynamic = new THREE.Group();
scene.add(dynamic);
function clearDynamic() {
  for (const o of [...dynamic.children]) dynamic.remove(o);
}

function part(geo, mat, sx, sy, sz, x, y, z, parent) {
  const m = new THREE.Mesh(geo, mat);
  m.scale.set(sx, sy, sz);
  m.position.set(x, y, z);
  m.castShadow = m.receiveShadow = true;
  parent.add(m);
  return m;
}

// A limb that pivots at its top (hip or shoulder), built along -y from the pivot.
function limb(mat, sx, len, sz, x, y, z, parent) {
  const pivot = new THREE.Group();
  pivot.position.set(x, y, z);
  part(GEO.box, mat, sx, len, sz, 0, -len / 2, 0, pivot);
  parent.add(pivot);
  return pivot;
}

// Enemies face local +x; the group is rotated toward the player each frame.
// Each one gets its own clothes so a crowd doesn't look cloned; the shirt keeps the type's colour family.
function makeEnemyMesh(e) {
  return CHAR.ready ? makeCharacter(e) : makeBoxEnemy(e);
}

function makeHpBar() {
  const hpBack = new THREE.Mesh(GEO.hpBar, MAT.hpBack);
  const hpFill = new THREE.Mesh(GEO.hpBar, MAT.hpFill);
  hpFill.position.z = 0.1;
  hpBack.renderOrder = 10;
  hpFill.renderOrder = 11;
  const hp = new THREE.Group();
  hp.add(hpBack, hpFill);
  hp.visible = false;
  dynamic.add(hp);
  return { hp, hpFill };
}

const SKIN = ['#9fb58a', '#a9b893', '#8ea67d', '#b5b89a', '#97a88c'];
const TROUSERS = ['#2b2f3a', '#3a3328', '#23262b', '#4a4f5a', '#3b4250'];
const HAIR = ['#2a1d14', '#5a3a1e', '#8a8a8a', '#c9a35c', '#1a1a1a', '#6b2f1a'];
const TIES = ['#1d2c6b', '#7a1420', '#2f5a2a', '#5a2a6b', '#b08a1e'];
// Fallback while the character models load (or if they can't): a person built from boxes.
function makeBoxEnemy(e) {
  const T = ENEMY_TYPES[e.type];
  const k = T.height / 40;
  const shirtCol = new THREE.Color(T.body).offsetHSL(rand(-0.03, 0.03), rand(-0.15, 0.1), rand(-0.08, 0.08));
  const shirt = standard({ color: shirtCol, emissive: '#000000' });
  const pants = standard({ color: e.type === 'manager' ? '#1e2230' : pick(TROUSERS), emissive: '#000000' });
  const skin = standard({ color: pick(SKIN), emissive: '#000000' });
  const g = new THREE.Group();
  const legL = limb(pants, 5 * k, 16 * k, 5 * k, 0, 16 * k, -4 * k, g);
  const legR = limb(pants, 5 * k, 16 * k, 5 * k, 0, 16 * k, 4 * k, g);
  part(GEO.box, matte('#1b1b1b'), 7 * k, 2 * k, 5.4 * k, 1 * k, -15 * k, 0, legL);  // shoes
  part(GEO.box, matte('#1b1b1b'), 7 * k, 2 * k, 5.4 * k, 1 * k, -15 * k, 0, legR);
  part(GEO.box, shirt, 9 * k, 15 * k, 17 * k, 0, 23.5 * k, 0, g);
  // Head on its own pivot at the neck, so it can loll about (or come off).
  const head = new THREE.Group();
  head.position.set(0, 31 * k, 0);
  g.add(head);
  part(GEO.box, skin, 11 * k, 10 * k, 10 * k, 0.5 * k, 5 * k, 0, head);
  part(GEO.box, MAT.eye, 1, 2 * k, 2 * k, 6.1 * k, 6 * k, -2.5 * k, head);
  part(GEO.box, MAT.eye, 1, 2 * k, 2 * k, 6.1 * k, 6 * k, 2.5 * k, head);
  part(GEO.box, matte('#3a0d0d'), 1, 1.6 * k, 4.5 * k, 6.1 * k, 2.2 * k, 0, head);  // mouth
  const type = e.type;
  if (type === 'ceo') {
    const grey = matte('#b9bcc0', 0.3, 0.8);
    part(GEO.box, grey, 11.6 * k, 1.6 * k, 10.6 * k, 0.3 * k, 10.4 * k, 0, head);
    part(GEO.box, grey, 2 * k, 5 * k, 10.6 * k, -5 * k, 7 * k, 0, head);
  } else if (type === 'hr') {
    const hair = matte(pick(HAIR));
    part(GEO.box, hair, 11.6 * k, 2 * k, 10.6 * k, 0.3 * k, 10.6 * k, 0, head);
    part(GEO.box, hair, 3 * k, 13 * k, 11 * k, -5 * k, 4 * k, 0, head);  // long hair down the back
  } else if (Math.random() < 0.8) {
    const hair = matte(pick(HAIR));
    part(GEO.box, hair, 11.6 * k, 2 * k, 10.6 * k, 0.3 * k, 10.6 * k, 0, head);
    part(GEO.box, hair, 2 * k, 6 * k, 10.6 * k, -5 * k, 7 * k, 0, head);
  }
  if (type === 'itguy' || Math.random() < 0.25) part(GEO.box, matte('#111111'), 0.8, 1.2 * k, 9 * k, 6.4 * k, 7.2 * k, 0, head);  // glasses
  if (type === 'itguy') {
    // Headphones
    const hp = matte('#c43a3a');
    part(GEO.box, hp, 4 * k, 4 * k, 1.6 * k, 0.5 * k, 6 * k, -5.6 * k, head);
    part(GEO.box, hp, 4 * k, 4 * k, 1.6 * k, 0.5 * k, 6 * k, 5.6 * k, head);
    part(GEO.box, matte('#2a2a2a'), 1.4 * k, 1.4 * k, 12 * k, 0.5 * k, 11.6 * k, 0, head);
  }
  // Arms stick straight out toward the player, zombie style.
  const armL = limb(shirt, 4 * k, 14 * k, 4 * k, 0, 29 * k, -10.5 * k, g);
  const armR = limb(shirt, 4 * k, 14 * k, 4 * k, 0, 29 * k, 10.5 * k, g);
  part(GEO.box, skin, 4.2 * k, 3 * k, 4.2 * k, 0, -15.5 * k, 0, armL);
  part(GEO.box, skin, 4.2 * k, 3 * k, 4.2 * k, 0, -15.5 * k, 0, armR);
  armL.rotation.z = armR.rotation.z = Math.PI / 2;
  if (type === 'manager' || type === 'ceo') {
    part(GEO.box, matte(type === 'ceo' ? '#b0141c' : '#1d2c6b'), 1, 11 * k, 3 * k, 4.8 * k, 24 * k, 0, g);
    part(GEO.box, matte('#eeeeee'), 1, 3 * k, 6 * k, 4.6 * k, 29.5 * k, 0, g);
  } else if (type === 'hr') {
    // Clipboard held in front: her shield.
    part(GEO.box, matte('#8a6a3a'), 1.2, 15 * k, 12 * k, 7 * k, 22 * k, 0, g);
    part(GEO.box, matte('#f4f4f0'), 0.6, 12 * k, 10 * k, 7.7 * k, 21.5 * k, 0, g);
    part(GEO.box, matte('#9aa0a8', 0.35, 0.7), 1.4, 1.6 * k, 4 * k, 7.2 * k, 29 * k, 0, g);
  } else if (type === 'itguy') {
    part(GEO.box, matte('#3fd36b'), 0.6, 4 * k, 6 * k, 4.7 * k, 25 * k, 0, g);  // logo on the t-shirt
  } else if (type !== 'intern' && Math.random() < 0.3) {
    part(GEO.box, matte(pick(TIES)), 1, 10 * k, 2.6 * k, 4.8 * k, 24.5 * k, 0, g);
  } else if (type === 'intern' || ((type === 'walker' || type === 'runner') && Math.random() < 0.45)) {
    // Lanyard and ID badge
    const strap = matte(pick(['#2456b8', '#b82424', '#222222']));
    part(GEO.box, strap, 0.6, 7 * k, 0.8 * k, 4.7 * k, 27 * k, -2.5 * k, g);
    part(GEO.box, strap, 0.6, 7 * k, 0.8 * k, 4.7 * k, 27 * k, 2.5 * k, g);
    part(GEO.box, matte('#f2f2f2'), 0.8, 4 * k, 3.2 * k, 4.9 * k, 22.5 * k, 0, g);
  }
  dynamic.add(g);
  return { kind: 'box', group: g, head, legL, legR, armL, armR, mats: [shirt, pants, skin], ...makeHpBar() };
}

// ---------- Character models ----------
// Animated people from Quaternius's Ultimate Animated Character Pack (CC0), packed into models/*.glb.
// They share one rig, so the animation clips are stored once, in Casual_Male.glb.
const CHAR_FILES = ['Casual_Male', 'Casual_Female', 'Casual2_Male', 'Casual2_Female', 'Casual3_Male', 'Casual3_Female', 'Casual_Bald', 'Suit_Male', 'Suit_Female'];
const CHAR_LOOKS = {
  walker: ['Casual_Male', 'Casual_Female', 'Casual2_Female', 'Casual3_Male', 'Casual3_Female'],
  runner: ['Casual2_Male', 'Casual_Bald'],
  intern: ['Casual_Male', 'Casual_Female', 'Casual2_Female'],
  manager: ['Suit_Male'],
  itguy: ['Casual3_Male'],
  hr: ['Suit_Female'],
  ceo: ['Suit_Male'],
};
const CHAR_H = 3.2;                      // model height (to the top of the head) in model units
const CHAR_GAIT = { Walk: 2, Run: 3.5 };  // model units per second each clip covers at normal speed
const CHAR = { models: {}, clips: {}, ready: false };
const charsLoaded = (async () => {
  try {
    const loader = new GLTFLoader();
    const all = await Promise.all(CHAR_FILES.map((n) => loader.loadAsync(`models/${n}.glb`)));
    all.forEach((g, i) => { CHAR.models[CHAR_FILES[i]] = g.scene; });
    for (const c of all[0].animations) CHAR.clips[c.name] = c;
    CHAR.ready = true;
  } catch (err) {
    console.warn('Character models failed to load; enemies stay as boxes.', err);
  }
})();

function makeCharacter(e) {
  const T = ENEMY_TYPES[e.type];
  const s = T.height / CHAR_H;
  const look0 = pick(CHAR_LOOKS[e.type]);
  const model = SkeletonUtils.clone(CHAR.models[look0]);
  // Recolour by material name. Casual models have Shirt/Pants/Belt/Hair; suits have Black (the suit),
  // Shirt and Details (the tie). The type's colour goes on the most visible garment so types read at a glance.
  const main = new THREE.Color(T.body).offsetHSL(rand(-0.03, 0.03), rand(-0.15, 0.1), rand(-0.08, 0.08));
  const look = { Skin: pick(SKIN), Hair: pick(HAIR), Pants: pick(TROUSERS) };
  if (e.type === 'manager') Object.assign(look, { Black: '#1e2230', Details: main });
  else if (e.type === 'hr') look.Black = main;
  else if (e.type === 'ceo') Object.assign(look, { Black: T.body, Details: '#b0141c', Hair: '#b9bcc0' });
  else look.Shirt = main;
  const mats = {};
  model.traverse((o) => {
    if (!o.isMesh) return;
    o.castShadow = o.receiveShadow = true;
    o.frustumCulled = false;  // bind-pose bounds don't follow the animation
    const name = o.material.name;
    if (name === 'Face') { o.material = MAT.eye; return; }  // the eyes: glowing red, like the box people's
    mats[name] ??= standard({ color: look[name] ?? o.material.color, emissive: '#000000', side: THREE.DoubleSide });
    o.material = mats[name];
  });
  model.scale.setScalar(s);
  model.rotation.y = Math.PI / 2;  // the models face +z; enemies face local +x
  const g = new THREE.Group();
  g.add(model);
  // Head bone: its origin is the neck; the head itself spans about 0.15..1.25 above it, face toward +z.
  const head = model.getObjectByName('Head');
  if (e.type === 'itguy') {
    const red = matte('#c43a3a'), dark = matte('#2a2a2a');
    part(GEO.box, red, 0.18, 0.4, 0.4, -0.66, 0.65, 0, head);
    part(GEO.box, red, 0.18, 0.4, 0.4, 0.66, 0.65, 0, head);
    part(GEO.box, dark, 1.36, 0.1, 0.14, 0, 1.3, 0, head);
    part(GEO.box, matte('#111111'), 1.0, 0.1, 0.06, 0, 0.66, 0.56, head);  // glasses
  } else if (e.type === 'hr') {
    // Clipboard held in front: her shield.
    const k = T.height / 40;
    part(GEO.box, matte('#8a6a3a'), 1.2, 15 * k, 12 * k, 6 * k, 20 * k, 0, g);
    part(GEO.box, matte('#f4f4f0'), 0.6, 12 * k, 10 * k, 6.7 * k, 19.5 * k, 0, g);
    part(GEO.box, matte('#9aa0a8', 0.35, 0.7), 1.4, 1.6 * k, 4 * k, 6.2 * k, 27 * k, 0, g);
  }
  const mixer = new THREE.AnimationMixer(model);
  const act = {};
  for (const name of Object.keys(CHAR.clips)) act[name] = mixer.clipAction(CHAR.clips[name]);
  for (const name of ['Death', 'RecieveHit', 'Shoot_OneHanded']) {
    act[name].setLoop(THREE.LoopOnce, 1);
    act[name].clampWhenFinished = true;
  }
  mixer.update(Math.random() * 2);  // so a crowd isn't in step
  dynamic.add(g);
  return {
    kind: 'char', group: g, model, head, s, mixer, female: look0.endsWith('Female'), act, cur: null, busy: 0, headless: false,
    mats: Object.values(mats), skin: mats.Skin.color, hair: mats.Hair?.color, ...makeHpBar(),
  };
}

// Cross-fade a character to `action`. One-shots (hit, throw, death) hold for `busy` seconds before
// animateCharacter() goes back to walking.
function charPlay(m, name, fade = 0.15, busy = 0) {
  if (m.kind !== 'char') return;
  const a = m.act[name];
  if (m.cur === a && !busy) return;
  a.reset().setEffectiveTimeScale(1).setEffectiveWeight(1).play();
  if (m.cur && m.cur !== a) m.cur.crossFadeTo(a, fade, false);
  m.cur = a;
  m.busy = busy;
}

function animateCharacter(e, dt) {
  const m = e.mesh;
  if (m.kind !== 'char') return;
  const T = ENEMY_TYPES[e.type];
  if (m.busy > 0) m.busy -= dt;
  else if (dist2(e.x, e.y, player.x, player.y) < (e.r + player.r + 14) ** 2) charPlay(m, 'Punch', 0.12);
  else {
    const sp = e.speed * (e.charge > 0 ? 2.8 : 1);
    const clip = sp > 100 ? 'Run' : 'Walk';
    charPlay(m, clip, 0.2);
    m.cur.setEffectiveTimeScale(clamp(sp / (CHAR_GAIT[clip] * m.s), 0.6, 2.5));
  }
  m.mixer.update(dt);
}

// A severed head to throw about: a rough copy of the model's head in its colours.
const LOOSE_HEAD_GEO = new THREE.SphereGeometry(1, 10, 8);
const LOOSE_HAIR_GEO = new THREE.SphereGeometry(1.08, 10, 6, 0, Math.PI * 2, 0, Math.PI / 2);
function makeLooseHead(m) {
  const h = new THREE.Group();
  const r = 0.62 * m.s;
  const skin = new THREE.Mesh(LOOSE_HEAD_GEO, standard({ color: m.skin }));
  skin.scale.set(r, r * 0.95, r);
  skin.castShadow = skin.receiveShadow = true;
  h.add(skin);
  if (m.hair) {
    const hair = new THREE.Mesh(LOOSE_HAIR_GEO, standard({ color: m.hair }));
    hair.scale.setScalar(r);
    hair.rotation.z = 0.4;
    h.add(hair);
  }
  part(GEO.box, MAT.eye, r * 0.1, r * 0.22, r * 0.2, r * 0.95, r * 0.1, -r * 0.35, h);
  part(GEO.box, MAT.eye, r * 0.1, r * 0.22, r * 0.2, r * 0.95, r * 0.1, r * 0.35, h);
  return h;
}

function makePickupMesh(type) {
  const g = new THREE.Group();
  const inner = new THREE.Group();
  g.add(inner);
  if (type === 'coffee') {
    const cup = new THREE.Mesh(new THREE.CylinderGeometry(4.5, 4, 10, 16), matte('#ffffff'));
    inner.add(cup);
    const coffee = new THREE.Mesh(new THREE.CircleGeometry(4.2, 16), matte('#6b4423'));
    coffee.rotation.x = -Math.PI / 2;
    coffee.position.y = 4.6;
    inner.add(coffee);
    const handle = new THREE.Mesh(new THREE.TorusGeometry(2.6, 0.9, 6, 12), matte('#ffffff'));
    handle.position.x = 5;
    inner.add(handle);
  } else {
    part(GEO.box, matte('#e0b12f'), 14, 8, 10, 0, 0, 0, inner);
    part(GEO.box, matte('#6a5010'), 14.4, 2, 10.4, 0, 1, 0, inner);
  }
  // A soft glow disc underneath so pickups stand out across the room.
  const glow = new THREE.Mesh(GEO.decal, new THREE.MeshBasicMaterial({
    color: type === 'coffee' ? '#8fe39a' : '#ffd36b', transparent: true, opacity: 0.35,
  }));
  glow.rotation.x = -Math.PI / 2;
  glow.scale.setScalar(11);
  glow.position.y = 0.3;
  g.add(glow);
  inner.traverse((o) => { o.castShadow = o.receiveShadow = true; });
  dynamic.add(g);
  return { group: g, inner };
}

// ---------- First-person gun ----------
const gun = new THREE.Group();
// One model per weapon (gun-local units, barrel along -z); `muzzle`/`muzzleY` are where the flash goes.
// These box guns show until the real models (below) load, and stay if they fail to.
const GUN_MODELS = [];
const GUN_FINISH = { roughness: 0.38, metalness: 0.55, envMapIntensity: 1.3 };
{
  const dark = standard({ color: '#2a2d33' });
  const steel = standard({ color: '#4b5058' });
  const grip = standard({ color: '#4a3a2c' });
  const wood = standard({ color: '#7a4f2a' });
  const olive = standard({ color: '#4d5634' });
  const sight = matte('#e8344a');
  const model = (muzzle, build, scale = 1) => {
    const g = new THREE.Group(); build(g); g.scale.setScalar(scale); g.visible = false; gun.add(g);
    GUN_MODELS.push({ g, scale, len: -muzzle, muzzle: muzzle * scale, muzzleY: 0.4 });
  };
  model(-15.5, (g) => {  // pistol
    part(GEO.box, dark, 2.2, 2.6, 11, 0, 0, -5, g);
    part(GEO.box, dark, 1, 1, 6, 0, 0.4, -12, g);
    part(GEO.box, grip, 2, 4.5, 2.4, 0, -3, -1, g);
    part(GEO.box, sight, 0.5, 0.8, 0.5, 0, 1.6, -9.5, g);
  });
  model(-19.5, (g) => {  // SMG
    part(GEO.box, dark, 2.4, 3, 14, 0, 0, -6, g);
    part(GEO.box, steel, 1.1, 1.1, 6, 0, 0.5, -15.5, g);
    part(GEO.box, dark, 1.6, 6, 2.2, 0, -4.2, -8, g);    // magazine
    part(GEO.box, grip, 2, 4.5, 2.4, 0, -3, 0, g);
    part(GEO.box, steel, 1.4, 1.4, 6, 0, 0.6, 4, g);     // wire stock
    part(GEO.box, sight, 0.5, 0.8, 0.5, 0, 1.9, -11, g);
  });
  model(-25, (g) => {  // shotgun
    part(GEO.box, steel, 1.5, 1.5, 22, 0, 0.7, -13, g);  // barrel
    part(GEO.box, dark, 1.3, 1.3, 18, 0, -0.9, -11, g);  // tube
    part(GEO.box, wood, 2.3, 2.1, 6, 0, -1, -15, g);     // pump
    part(GEO.box, dark, 2.6, 3.2, 8, 0, 0, -1, g);       // receiver
    part(GEO.box, wood, 2.2, 3.6, 8, 0, -1.4, 6, g);     // stock
    part(GEO.box, sight, 0.5, 0.7, 0.5, 0, 1.6, -23, g);
  }, 0.85);
  model(-27, (g) => {  // machine gun
    part(GEO.box, olive, 3.2, 3.6, 15, 0, 0, -4, g);     // receiver
    part(GEO.box, dark, 2.4, 2.4, 12, 0, 0.4, -17, g);   // barrel shroud
    part(GEO.box, steel, 1, 1, 4, 0, 0.4, -24.5, g);     // muzzle
    part(GEO.box, olive, 3.4, 4, 5, -2.8, -2.5, -5, g);  // ammo box
    part(GEO.box, steel, 2.6, 0.6, 9, 0, 2.1, -5, g);    // carry handle rail
    part(GEO.box, grip, 2, 4.5, 2.4, 0, -3.5, 1, g);
    part(GEO.box, olive, 2.6, 3.4, 7, 0, -0.6, 6.5, g);  // stock
  }, 0.72);
}
// Gun models from Quaternius's Ultimate Gun Pack (CC0), exported from its .blend files to models/guns/.
// Their barrels point along +x with the grip near the origin, which stays where the box gun's grip was.
// `len` is the overall length in gun-local units (before the slot's scale).
const GUN_FILES = [
  { name: 'Pistol_1', len: 11 },
  { name: 'SubmachineGun_1', len: 15 },
  { name: 'Shotgun_ShortStock', len: 34 },
  { name: 'Bullpup_1', len: 40 },
];
const gunsLoaded = [];
{
  const loader = new GLTFLoader(), v = new THREE.Vector3();
  GUN_FILES.forEach(({ name, len }, i) => gunsLoaded.push(loader.loadAsync(`models/guns/${name}.glb`).then((gltf) => {
    const slot = GUN_MODELS[i], m = gltf.scene;
    m.traverse((o) => { if (o.isMesh) { o.material = standard({ color: o.material.color, ...GUN_FINISH }); o.receiveShadow = true; } });
    m.updateMatrixWorld(true);
    const box = new THREE.Box3().setFromObject(m);
    // Muzzle height: the middle of the vertices at the very front of the barrel.
    let ySum = 0, n = 0;
    m.traverse((o) => {
      if (!o.isMesh) return;
      const pos = o.geometry.attributes.position;
      for (let k = 0; k < pos.count; k++) {
        v.fromBufferAttribute(pos, k).applyMatrix4(o.matrixWorld);
        if (v.x > box.max.x - 0.04) { ySum += v.y; n++; }
      }
    });
    const s = len / (box.max.x - box.min.x), top = 1.4;  // top of the gun level with the old sights
    m.scale.setScalar(s);
    m.rotation.y = Math.PI / 2;  // +x → -z
    m.position.y = top - box.max.y * s;
    slot.g.clear();
    slot.g.add(m);
    slot.muzzle = -box.max.x * s * slot.scale;
    slot.muzzleY = ((n ? ySum / n : box.max.y) * s + m.position.y) * slot.scale;
    if (player && player.w === i) showGun();
  }).catch((err) => console.warn(`Gun model ${name} failed to load; keeping the box gun.`, err))));
}
// Kept small and close so it never pokes through a wall the player is hugging.
const GUN_REST = new THREE.Vector3(1.5, -1.5, -3.2);
gun.scale.setScalar(0.17);
gun.position.copy(GUN_REST);
camera.add(gun);
const muzzleLight = new THREE.PointLight('#ffd27a', 0, 160, 1.5);
muzzleLight.position.set(0, 0.5, -16);
gun.add(muzzleLight);
const FLASH_TEX = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.translate(32, 32);
  const grad = g.createRadialGradient(0, 0, 0, 0, 0, 30);
  grad.addColorStop(0, 'rgba(255,255,240,1)');
  grad.addColorStop(0.3, 'rgba(255,220,120,0.9)');
  grad.addColorStop(1, 'rgba(255,140,30,0)');
  g.fillStyle = grad;
  g.beginPath();
  for (let i = 0; i < 16; i++) {
    const r = i % 2 ? 9 : 31, a = (i / 16) * Math.PI * 2;
    g.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  g.fill();
  return new THREE.CanvasTexture(c);
})();
const muzzleFlash = new THREE.Mesh(new THREE.PlaneGeometry(4.5, 4.5), new THREE.MeshBasicMaterial({
  map: FLASH_TEX, toneMapped: false, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
}));
muzzleFlash.position.set(0, 0.4, -15.5);
muzzleFlash.visible = false;
gun.add(muzzleFlash);
// Stapler for melee, swung across the view from the right.
const stapler = new THREE.Group();
{
  part(GEO.box, matte('#1c1c1f'), 2.2, 1.2, 9, 0, 0, 0, stapler);
  const top = part(GEO.box, matte('#9aa0a8', 0.35, 0.7), 2.3, 1.5, 8.6, 0, 1.4, -0.2, stapler);
  top.rotation.x = 0.08;
  part(GEO.box, matte('#c0242a'), 2.4, 0.6, 2.4, 0, 1.6, 3.2, stapler);
  stapler.scale.setScalar(0.34);
  stapler.visible = false;
  camera.add(stapler);
}
for (const o of [gun, stapler]) o.traverse((c) => { c.castShadow = false; });  // held too close to cast a sensible shadow
function showGun() {
  const w = player.w;
  GUN_MODELS.forEach((m, i) => { m.g.visible = i === w; });
  muzzleFlash.position.set(0, GUN_MODELS[w].muzzleY, GUN_MODELS[w].muzzle);
  muzzleLight.position.set(0, GUN_MODELS[w].muzzleY + 0.1, GUN_MODELS[w].muzzle - 0.5);
  muzzleFlash.scale.setScalar(w >= 2 ? 1.8 : 1);
}

// ---------- HUD ----------
const $ = (id) => document.getElementById(id);
const hud = {
  bar: $('hud'), hpFill: $('hpFill'), stFill: $('stFill'), combo: $('combo'), comboText: $('comboText'), comboFill: $('comboFill'), callout: $('callout'), boss: $('boss'), bossFill: $('bossFill'), hpText: $('hpText'), ammo: $('ammo'), wave: $('wave'),
  left: $('left'), sound: $('sound'), gore: $('gore'), weapons: $('weapons'), score: $('score'), best: $('best'),
  banner: $('banner'), notice: $('notice'), overlay: $('overlay'), vignette: $('vignette'),
  hitDir: $('hitDir'), popups: $('popups'), crosshair: $('crosshair'),
};
const minimap = $('minimap');
const mm = minimap.getContext('2d');
minimap.width = W;
minimap.height = H;

function showOverlay(title, lines) {
  hud.overlay.classList.remove('hidden');
  hud.overlay.innerHTML = '';
  const h = document.createElement('h1');
  h.textContent = title;
  hud.overlay.append(h);
  for (const l of lines) {
    const p = document.createElement('p');
    p.textContent = l;
    hud.overlay.append(p);
  }
}

// ---------- Input ----------
const keys = new Set();
const mouse = { down: false };
let debug = false;
const locked = () => document.pointerLockElement === canvas;
function lock() {
  try { canvas.requestPointerLock()?.catch?.(() => {}); } catch (_) { /* unsupported */ }
}

addEventListener('keydown', (e) => {
  const k = e.key.toLowerCase();
  keys.add(k);
  sfx.unlock();
  if (k === 'm') sfx.toggleMute();
  if (k === 'n') sfx.toggleMusic();
  if (state === 'perk' && k >= '1' && k <= '3') { choosePerk(+k - 1); return; }
  if (k === 'b') toggleGore();
  if (k === 'q' && state === 'title') toggleQuality();
  if (k === 'v' && state === 'play') melee();
  if (state === 'play' && k >= '1' && k <= String(WEAPONS.length)) switchWeapon(+k - 1);
  if ([' ', 'arrowup', 'arrowdown', 'arrowleft', 'arrowright'].includes(k)) e.preventDefault();
  if (k === 'g') { debug = !debug; minimap.classList.toggle('big', debug); }
  if (k === 'r' && state === 'play') startReload();
  if (k === 'p' && state === 'play') pause();
  else if (k === 'p' && state === 'paused') resume();
  if ((k === 'enter' || k === ' ') && state === 'title' && booted) { newGame(); lock(); }
  if (state === 'over' && overReady() && !e.repeat) {
    if (k === 'r' && checkpoint) { retryWave(); lock(); }
    else if (k === 'enter') { newGame(); lock(); }
  }
});
addEventListener('keyup', (e) => keys.delete(e.key.toLowerCase()));
addEventListener('blur', () => { keys.clear(); mouse.down = false; if (state === 'play') pause(); });

// Esc releases pointer lock in the browser itself, so losing the lock is our pause signal.
document.addEventListener('pointerlockchange', () => {
  if (!locked() && state === 'play') pause();
});
document.addEventListener('mousemove', (e) => {
  if (state !== 'play' || !locked()) return;
  player.yaw += e.movementX * MOUSE_SENS;
  player.pitch = clamp(player.pitch - e.movementY * MOUSE_SENS, -1.4, 1.4);
});
document.addEventListener('mousedown', (e) => {
  sfx.unlock();
  if (state === 'perk') {
    const card = e.target.closest && e.target.closest('[data-perk]');
    if (card && e.button === 0) choosePerk(+card.dataset.perk);
    return;
  }
  if (e.button === 2 && state === 'play' && locked()) { melee(); return; }
  if (e.button !== 0) return;
  if (state === 'title') { if (booted) { newGame(); lock(); } return; }
  if (state === 'over') return;  // keyboard only, so a held trigger at death can't skip the screen
  if (state === 'paused') { resume(); return; }
  if (!locked()) { lock(); return; }
  mouse.down = true;
});
addEventListener('mouseup', () => { mouse.down = false; });
addEventListener('contextmenu', (e) => e.preventDefault());
addEventListener('wheel', (e) => { if (state === 'play' && e.deltaY) cycleWeapon(e.deltaY > 0 ? 1 : -1); }, { passive: true });

function pause() {
  state = 'paused';
  mouse.down = false;
  if (locked()) document.exitPointerLock();
}
function resume() {
  state = 'play';
  lock();
}

// ---------- Game state ----------
let state = 'title';
let booted = false;  // set once the loading screen has gone
let best = 0;
try { best = +localStorage.getItem('officeSiege3dBest') || 0; } catch (_) { /* storage unavailable */ }

let player, enemies, bullets, memos, particles, decals, popups, pickups, drops, telegraphs, corpses, papers;
let combo = 0, comboT = 0, calloutT = 0, perkDelay = 0, perkChoices = [], phoneCd = 20;
let wave, spawnQueue, spawnTimer, breakTimer, banner, notice, score, kills, shake, time, recoil, flash, hurtFx;
// Snapshot of the run taken as each wave starts, so a death can retry that wave.
let checkpoint = null;
let overAt = 0;
const OVER_DELAY = 1500;  // ms before the death screen accepts input
const overReady = () => performance.now() - overAt >= OVER_DELAY;

function newGame() {
  checkpoint = null;
  resetWorld();
  clearGore();
  clearHoles();
  for (const m of MONITORS) repairMonitor(m);
  bloodScreen = 0;
  state = 'play';
  sfx.play('start');
}

function resetWorld() {
  clearDynamic();
  for (const p of popups || []) p.el.remove();
  player = {
    x: MAP.playerStart.x, y: MAP.playerStart.y, r: PLAYER.r, hp: PLAYER.hp, maxHp: PLAYER.hp, lastStep: 0,
    mods: { reload: 1, mag: 1, coffee: 1, ammoBox: 1, speed: 1, pellets: 0, spread: 1, melee: 0, armor: 1 }, perks: [],
    stamina: 1, tired: false, restT: 0, sprintV: 0, meleeT: 0, meleeCd: 0, meleeHit: true,
    w: 0, ammo: WEAPONS.map((w) => ({ owned: w.unlock <= 1, mag: w.mag, reserve: w.reserve })),
    fireCd: 0, reloading: 0, invuln: 0, switching: 0,
    yaw: -Math.PI / 2, pitch: 0, kick: 0, bob: 0,
  };
  enemies = []; bullets = []; memos = []; particles = []; decals = []; popups = []; corpses = []; papers = [];
  drops = []; telegraphs = [];
  pickups = MAP.pickups.map((p) => ({ ...p, active: true, timer: 0, mesh: makePickupMesh(p.type) }));
  wave = 0; spawnQueue = []; spawnTimer = 0; breakTimer = 1.5; banner = null; notice = null;
  score = 0; kills = 0; shake = 0; time = 0; recoil = 0; flash = 0;
  combo = 0; comboT = 0; calloutT = 0; perkDelay = 0; perkChoices = []; phoneCd = rand(15, 30);
  hurtFx = { t: 0, angle: 0 };
  flowCell = -1;
  showGun();
}
resetWorld();

function retryWave() {
  const c = checkpoint;
  resetWorld();
  clearGore();
  clearHoles();
  for (const m of MONITORS) repairMonitor(m);
  bloodScreen = 0;
  Object.assign(player, structuredClone(c.player));
  showGun();
  score = c.score; kills = c.kills;
  wave = c.wave - 1;  // startWave() bumps it back and re-runs the wave's unlocks
  state = 'play';
  sfx.play('start');
}

function startWave() {
  wave++;
  checkpoint = {
    wave, score, kills,
    player: structuredClone({
      hp: player.hp, maxHp: player.maxHp, mods: player.mods, perks: player.perks, ammo: player.ammo, w: player.w,
    }),
  };
  const n = wave;
  const list = [];
  for (let i = 0; i < 3 + n * 2; i++) list.push('walker');
  if (n >= 2) for (let i = 0; i < (n - 1) * 2; i++) list.push('runner');
  if (n >= 3) for (let i = 0; i < Math.floor((n - 1) / 2); i++) list.push('manager');
  if (n >= 2) for (let i = 0; i < Math.floor(n / 2); i++) list.push('swarm');   // 5 interns each
  if (n >= 3) for (let i = 0; i < Math.floor((n - 1) / 2); i++) list.push('itguy');
  if (n >= 4) for (let i = 0; i < Math.floor((n - 2) / 2); i++) list.push('hr');
  for (let i = list.length - 1; i > 0; i--) {
    const j = (Math.random() * (i + 1)) | 0;
    [list[i], list[j]] = [list[j], list[i]];
  }
  if (n % 5 === 0) list.splice((list.length / 2) | 0, 0, 'ceo');  // the boss turns up mid-wave
  spawnQueue = list;
  spawnTimer = 0.5;
  banner = { text: `WAVE ${wave}`, sub: `${queueCount()} coworkers incoming`, t: 2.2 };
  unlockWeapons();
  sfx.play('wave');
}

const COMBO_WINDOW = 2.5;
const comboMult = () => Math.min(5, 1 + Math.floor((combo - 1) / 3));
const STREAKS = { 5: 'KILLING SPREE', 10: 'RAMPAGE', 15: 'UNSTOPPABLE', 25: 'HOSTILE TAKEOVER', 40: 'CORPORATE MASSACRE' };

// ---------- Perks: pick one of three after each wave ----------
const PERKS = [
  { id: 'hp', name: 'Wellness Programme', desc: '+20 max HP, and heals 20', apply: (p) => { p.maxHp += 20; p.hp = Math.min(p.maxHp, p.hp + 20); } },
  { id: 'reload', name: 'Fast Hands', desc: 'Reload 20% faster', apply: (p) => { p.mods.reload *= 0.8; } },
  { id: 'mag', name: 'Extended Mags', desc: '+30% magazine size', apply: (p) => { p.mods.mag *= 1.3; } },
  { id: 'coffee', name: 'Double Espresso', desc: 'Coffee heals 50% more', apply: (p) => { p.mods.coffee *= 1.5; } },
  { id: 'ammo', name: 'Supply Closet', desc: 'Ammo boxes give 50% more', apply: (p) => { p.mods.ammoBox *= 1.5; } },
  { id: 'speed', name: 'Cardio Club', desc: '+10% move speed and stamina regen', apply: (p) => { p.mods.speed *= 1.1; } },
  { id: 'pellets', name: 'Buckshot', desc: '+2 shotgun pellets', apply: (p) => { p.mods.pellets += 2; }, from: 3 },
  { id: 'aim', name: 'Steady Aim', desc: '30% less spread and recoil', apply: (p) => { p.mods.spread *= 0.7; } },
  { id: 'melee', name: 'Heavy-Duty Stapler', desc: '+2 melee damage, wider swing', apply: (p) => { p.mods.melee += 2; } },
  { id: 'armor', name: 'Thick Skin', desc: 'Take 15% less damage', apply: (p) => { p.mods.armor *= 0.85; } },
];
function offerPerks() {
  const pool = PERKS.filter((k) => !k.from || wave >= k.from);
  for (let i = pool.length - 1; i > 0; i--) { const j = (Math.random() * (i + 1)) | 0; [pool[i], pool[j]] = [pool[j], pool[i]]; }
  perkChoices = pool.slice(0, 3);
  state = 'perk';
  mouse.down = false;
  keys.clear();
  if (locked()) document.exitPointerLock();
}
function choosePerk(i) {
  const k = perkChoices[i];
  if (!k || state !== 'perk') return;
  k.apply(player);
  player.perks.push(k.name);
  say(k.name.toUpperCase(), '#8fe39a');
  sfx.play('perk');
  state = 'play';
  lock();
}

const queueCount = () => spawnQueue.reduce((n, t) => n + (t === 'swarm' ? 5 : 1), 0);

function spawnEnemy(type, x, y) {
  const T = ENEMY_TYPES[type];
  const hpBonus = Math.floor((wave - 1) / 4);
  const speedMul = Math.min(1.3, 1 + wave * 0.02);
  const hp = T.boss ? T.hp + wave * 5 : T.hp + hpBonus;
  const e = {
    type, x, y, r: T.r, hp, maxHp: hp, speed: T.speed * speedMul * rand(0.9, 1.1), face: Math.atan2(player.y - y, player.x - x), chargeCd: 5, charge: 0,
    shootCd: rand(1.5, 3), hit: 0, wobble: Math.random() * 10, groanCd: rand(0.5, 4), voice: rand(0.92, 1.08),
  };
  e.mesh = makeEnemyMesh(e);
  enemies.push(e);
  if (T.boss) {
    banner = { text: 'THE CEO HAS ARRIVED', sub: 'Restructuring in progress', t: 3 };
    shake = Math.max(shake, 5);
    sfx.at(x, y, 'zgroan', 0, 0.6, 45, 2.5, 0.08);
    sfx.play('boss');
  }
}

// Things enemies throw at you: memos (managers, the CEO) and keyboards (IT).
const KEYBOARD_GEO = new THREE.BoxGeometry(14, 1.6, 5);
const KEYBOARD_MAT = [matte('#2a2b30'), matte('#2a2b30'), matte('#8a8d94'), matte('#2a2b30'), matte('#2a2b30'), matte('#2a2b30')];
function throwThing(e, a, kind, speed, dmg, h) {
  const mesh = kind === 'keyboard' ? new THREE.Mesh(KEYBOARD_GEO, KEYBOARD_MAT) : new THREE.Mesh(GEO.memo, MAT.memo);
  dynamic.add(mesh);
  memos.push({ x: e.x, y: e.y, vx: Math.cos(a) * speed, vy: Math.sin(a) * speed, life: 3, spin: 0, mesh, dmg, kind, h });
}

// ---------- Effects ----------
function burst(x, y, z, color, count, speed, life = 0.5, size = 3) {
  for (let i = 0; i < count; i++) {
    const a = Math.random() * Math.PI * 2, s = rand(speed * 0.3, speed);
    const mesh = new THREE.Mesh(GEO.particle, basic(color));
    mesh.scale.setScalar(size);
    dynamic.add(mesh);
    particles.push({
      x, y, z, vx: Math.cos(a) * s, vy: Math.sin(a) * s, vz: rand(-0.3, 0.8) * speed,
      life: rand(life * 0.5, life), max: life, size, mesh,
    });
  }
}
function popup(x, y, z, text, color = '#fff') {
  const el = document.createElement('div');
  el.textContent = text;
  el.style.color = color;
  hud.popups.append(el);
  popups.push({ x, y, z, el, t: 0.9 });
}
function say(text, color = '#ff8a8a') { notice = { text, color, t: 1.2 }; }

// ---------- Gore mode (optional, B to toggle) ----------
let goreOn = true;  // on unless the player has turned it off
try { goreOn = localStorage.getItem('officeSiege3dGore') !== '0'; } catch (_) { /* storage unavailable */ }
function toggleGore() {
  goreOn = !goreOn;
  try { localStorage.setItem('officeSiege3dGore', goreOn ? '1' : '0'); } catch (_) { /* ignore */ }
  say(goreOn ? 'GORE MODE ON' : 'GORE MODE OFF', goreOn ? '#ff5a5a' : '#cdd3e0');
  if (!goreOn) clearGore();
}

const BLOOD = ['#8a0a0a', '#a50f0f', '#6e0606', '#b81414'];
// Moan pitch range, length, breathiness per enemy type.
const GROAN = {
  walker: [85, 110, 1.5, 0.02], runner: [140, 180, 0.8, 0.07], manager: [65, 80, 1.8, 0.02],
  intern: [170, 220, 0.7, 0.05], itguy: [90, 115, 1.4, 0.03], hr: [150, 190, 1.3, 0.03], ceo: [48, 58, 2.2, 0.04],
};
// Playback rate for an enemy's voice samples: small and female voices higher, bosses lower.
const VOICE_RATE = { walker: 1, runner: 1.08, intern: 1.25, manager: 0.88, itguy: 1, hr: 1.15, ceo: 0.65 };
const voiceRate = (e) => VOICE_RATE[e.type] * (e.mesh.female ? 1.15 : 1) * e.voice;

// Splat textures drawn once: white shapes on transparent, tinted by the material colour.
function splatTexture(drips) {
  const c = document.createElement('canvas');
  c.width = c.height = 128;
  const g = c.getContext('2d');
  const cx = 64, cy = drips ? 46 : 64;
  g.fillStyle = '#fff';
  const blob = (x, y, r) => { g.beginPath(); g.arc(x, y, r, 0, Math.PI * 2); g.fill(); };
  for (let i = 0; i < 9; i++) blob(cx + rand(-14, 14), cy + rand(-12, 12), rand(8, 20));
  // Spatter flung outwards
  for (let i = 0; i < 26; i++) {
    const a = Math.random() * Math.PI * 2, d = rand(22, 58);
    blob(cx + Math.cos(a) * d, cy + Math.sin(a) * d * (drips ? 0.7 : 1), rand(1, 4.5));
  }
  // Streaks
  g.strokeStyle = '#fff';
  g.lineCap = 'round';
  for (let i = 0; i < 6; i++) {
    const a = Math.random() * Math.PI * 2, d = rand(25, 50);
    g.lineWidth = rand(2, 4);
    g.beginPath(); g.moveTo(cx, cy); g.lineTo(cx + Math.cos(a) * d, cy + Math.sin(a) * d); g.stroke();
  }
  // Runs down the wall
  if (drips) {
    for (let i = 0; i < 5; i++) {
      const x = cx + rand(-20, 20), len = rand(20, 75), w = rand(2, 5);
      g.lineWidth = w;
      g.beginPath(); g.moveTo(x, cy); g.lineTo(x, Math.min(124, cy + len)); g.stroke();
      blob(x, Math.min(124, cy + len), w * 0.8);
    }
  }
  // Darker, wetter centre
  g.globalCompositeOperation = 'source-atop';
  const grad = g.createRadialGradient(cx, cy, 0, cx, cy, 40);
  grad.addColorStop(0, 'rgba(70,0,0,0.55)');
  grad.addColorStop(1, 'rgba(0,0,0,0)');
  g.fillStyle = grad;
  g.fillRect(0, 0, 128, 128);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  return t;
}
const goreMat = (tex, color) => new THREE.MeshBasicMaterial({
  map: tex, color, transparent: true, depthWrite: false,
  polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2,
});
const FLOOR_SPLATS = [0, 1, 2, 3].map((i) => goreMat(splatTexture(false), BLOOD[i]));
const WALL_SPLATS = [0, 1, 2, 3].map((i) => goreMat(splatTexture(true), BLOOD[i]));
const GORE_GEO = new THREE.PlaneGeometry(1, 1);
const MAX_GORE = 400;
let goreDecals = [];
const goreGroup = new THREE.Group();
scene.add(goreGroup);

function addGore(mesh) {
  goreGroup.add(mesh);
  goreDecals.push(mesh);
  if (goreDecals.length > MAX_GORE) goreGroup.remove(goreDecals.shift());
}
function clearGore() {
  for (const m of goreDecals) goreGroup.remove(m);
  goreDecals = [];
}

// Blood on the carpet.
function floorSplat(x, y, size) {
  if (!pointInRects(x, y, [FLOOR_RECT]) || pointInRects(x, y, WALLS)) return;
  const m = new THREE.Mesh(GORE_GEO, FLOOR_SPLATS[(Math.random() * 4) | 0]);
  m.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
  m.scale.set(size * rand(0.8, 1.2), size * rand(0.8, 1.2), 1);
  m.position.set(x, 0.3 + (goreDecals.length % 50) * 0.004, y);
  addGore(m);
}

// Trace from (x, y) along a direction to the first wall within `reach`; returns the point on
// that wall's face (nudged off it) and the rotation that makes a plane face out of it.
function wallFace(x, y, dx, dy, reach) {
  const d = Math.hypot(dx, dy) || 1;
  dx /= d; dy /= d;
  let px = x, py = y;
  for (let s = 0; s < reach; s += 2) {
    const nx = x + dx * s, ny = y + dy * s;
    const r = WALLS.find((w) => nx >= w.x && nx <= w.x + w.w && ny >= w.y && ny <= w.y + w.h);
    if (r) {
      // Which face did we cross? Decide from where the previous step was.
      let fx = nx, fz = ny, rotY;
      if (px < r.x) { fx = r.x - 0.35; rotY = -Math.PI / 2; }
      else if (px > r.x + r.w) { fx = r.x + r.w + 0.35; rotY = Math.PI / 2; }
      else if (py < r.y) { fz = r.y - 0.35; rotY = Math.PI; }
      else { fz = r.y + r.h + 0.35; rotY = 0; }
      return { fx, fz, rotY, s };
    }
    px = nx; py = ny;
  }
  return null;
}

// If a wall is close in that direction, splash it.
function wallSplat(x, y, dx, dy, reach, size, h) {
  const f = wallFace(x, y, dx, dy, reach);
  if (!f) return false;
  const m = new THREE.Mesh(GORE_GEO, WALL_SPLATS[(Math.random() * 4) | 0]);
  const sz = size * (1.3 - f.s / reach * 0.6);
  m.rotation.set(0, f.rotY, 0);
  m.scale.set(sz * (Math.random() < 0.5 ? -1 : 1), sz, 1);
  m.position.set(f.fx, clamp(h + rand(-6, 8), sz * 0.3, WALL_H - sz * 0.3), f.fz);
  addGore(m);
  return true;
}

function bloodBurst(x, y, z, count, speed, size = 2) {
  for (let i = 0; i < count; i++) {
    burst(x, y, z, BLOOD[(Math.random() * 4) | 0], 1, speed, rand(0.6, 1.1), size * rand(0.6, 1.3));
    particles[particles.length - 1].blood = true;
  }
}

// A bullet hit an enemy (not fatal): spray out the back and drip on the floor.
function goreHit(e, b) {
  const T = ENEMY_TYPES[e.type];
  bloodBurst(b.x, b.y, T.height * 0.65, 12, 160);
  if (Math.random() < 0.7) wallSplat(b.x, b.y, b.vx + rand(-150, 150), b.vy + rand(-150, 150), 70, rand(12, 20), T.height * 0.6);
  floorSplat(e.x + rand(-8, 8), e.y + rand(-8, 8), rand(6, 12));
  sfx.at(e.x, e.y, 'splat', 0.05);
}

function goreKill(e, b) {
  const T = ENEMY_TYPES[e.type];
  bloodBurst(e.x, e.y, T.height * 0.6, 45, 230, 2.6);
  burst(e.x, e.y, T.height * 0.6, T.edge, 8, 160, 1.0, 4.5);  // chunks
  const dx = b ? b.vx : Math.cos(player.yaw), dy = b ? b.vy : Math.sin(player.yaw);
  for (let i = 0; i < 3; i++) {
    const a = Math.atan2(dy, dx) + rand(-0.9, 0.9);
    wallSplat(e.x, e.y, Math.cos(a), Math.sin(a), 110, rand(18, 32), T.height * 0.55);
  }
  floorSplat(e.x, e.y, e.r * rand(3.2, 4.5));
  for (let i = 0; i < 4; i++) floorSplat(e.x + rand(-28, 28), e.y + rand(-28, 28), rand(6, 14));
  sfx.at(e.x, e.y, 'splat', 0.03);
}

function goreHurt(fromX, fromY) {
  bloodBurst(player.x, player.y, EYE_H - 8, 14, 120);
  floorSplat(player.x + rand(-6, 6), player.y + rand(-6, 6), rand(10, 18));
  wallSplat(player.x, player.y, player.x - fromX, player.y - fromY, 45, rand(14, 22), EYE_H - 6);
  bloodScreen = Math.min(1, bloodScreen + 0.75);
  paintBloodScreen();
  sfx.play('scream', 0.4, rand(190, 240), player.hp > 0 ? 0.5 : 1.4);
}

// ---------- Impacts: bullet holes, paper, sparks ----------
const HOLE_MAT = (() => {
  const c = document.createElement('canvas');
  c.width = c.height = 32;
  const g = c.getContext('2d');
  const grad = g.createRadialGradient(16, 16, 2, 16, 16, 15);
  grad.addColorStop(0, 'rgba(10,10,10,1)');
  grad.addColorStop(0.35, 'rgba(25,25,25,0.95)');
  grad.addColorStop(0.55, 'rgba(90,90,90,0.5)');
  grad.addColorStop(1, 'rgba(120,120,120,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 32, 32);
  const t = new THREE.CanvasTexture(c);
  return new THREE.MeshBasicMaterial({ map: t, transparent: true, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 });
})();
const holeGroup = new THREE.Group();
scene.add(holeGroup);
let holes = [];
function addHole(x, y, z, rx, ry, size = 2.4) {
  const m = new THREE.Mesh(GORE_GEO, HOLE_MAT);
  m.position.set(x, y, z);
  m.rotation.set(rx, ry, Math.random() * 6);
  m.scale.setScalar(size * rand(0.8, 1.2));
  holeGroup.add(m);
  holes.push(m);
  if (holes.length > 200) holeGroup.remove(holes.shift());
}
function clearHoles() {
  for (const m of holes) holeGroup.remove(m);
  holes = [];
}

// Paper sheets knocked off desks; they flutter down and lie on the floor for a while.
const PAPER_GEO = new THREE.PlaneGeometry(5, 7);
const PAPER_MAT = standard({ color: '#f6f6f2', side: THREE.DoubleSide });
function paperBurst(x, y, h, n) {
  for (let i = 0; i < n; i++) {
    const mesh = new THREE.Mesh(PAPER_GEO, PAPER_MAT);
    mesh.castShadow = mesh.receiveShadow = true;
    dynamic.add(mesh);
    papers.push({
      x: x + rand(-4, 4), y: y + rand(-4, 4), z: h + 1, vx: rand(-50, 50), vy: rand(-50, 50), vz: rand(40, 90),
      rx: rand(0, 6), ry: rand(0, 6), sx: rand(-6, 6), sy: rand(-6, 6), t: 0, mesh,
    });
  }
  if (papers.length > 120) for (const p of papers.splice(0, papers.length - 120)) dynamic.remove(p.mesh);
}

// Splatter on the "lens" when the player is hit.
let bloodScreen = 0;
const bloodCanvas = $('bloodScreen');
function paintBloodScreen() {
  const c = bloodCanvas, g = c.getContext('2d');
  c.width = innerWidth >> 1; c.height = innerHeight >> 1;
  g.clearRect(0, 0, c.width, c.height);
  for (let n = 0; n < 4; n++) {
    // Mostly near the edges
    const edge = Math.random() < 0.5;
    const x = edge ? (Math.random() < 0.5 ? rand(0, 0.25) : rand(0.75, 1)) * c.width : rand(0, 1) * c.width;
    const y = edge ? rand(0, 1) * c.height : (Math.random() < 0.5 ? rand(0, 0.25) : rand(0.75, 1)) * c.height;
    const s = rand(0.12, 0.3) * c.height;
    g.fillStyle = BLOOD[(Math.random() * 4) | 0];
    for (let i = 0; i < 8; i++) { g.beginPath(); g.arc(x + rand(-s, s) * 0.4, y + rand(-s, s) * 0.4, rand(0.15, 0.4) * s, 0, 7); g.fill(); }
    for (let i = 0; i < 20; i++) { g.beginPath(); g.arc(x + rand(-s, s) * 1.3, y + rand(-s, s) * 1.3, rand(1, 0.06 * s), 0, 7); g.fill(); }
    g.lineCap = 'round';
    g.strokeStyle = g.fillStyle;
    for (let i = 0; i < 3; i++) {
      const dx = x + rand(-s, s) * 0.3;
      g.lineWidth = rand(2, 0.07 * s);
      g.beginPath(); g.moveTo(dx, y); g.lineTo(dx, y + rand(0.5, 1.6) * s); g.stroke();
    }
  }
}

// ---------- Player actions ----------
const wpn = () => WEAPONS[player.w];
const magSize = (i = player.w) => Math.round(WEAPONS[i].mag * player.mods.mag);
const reloadTime = () => wpn().reload * player.mods.reload;
// Height of a bullet along its flight: straight line from the eye at the aim pitch.
const bulletH = (b) => EYE_H + b.tp * Math.hypot(b.x - b.sx, b.y - b.sy);
const ammo = () => player.ammo[player.w];

function startReload() {
  const W = wpn(), A = ammo();
  if (player.reloading > 0 || player.switching > 0 || A.mag >= magSize() || A.reserve <= 0) return;
  player.reloading = reloadTime();
  sfx.play('reload');
}

function shoot() {
  const W = wpn(), A = ammo();
  const pellets = W.pellets + (W.id === 'shotgun' ? player.mods.pellets : 0), spread = W.spread * player.mods.spread;
  for (let i = 0; i < pellets; i++) {
    const a = player.yaw + rand(-spread, spread);
    const ox = player.x + Math.cos(a) * 12, oy = player.y + Math.sin(a) * 12;
    // Don't spawn the bullet inside a wall when hugging one.
    if (pointInRects(ox, oy, WALLS)) { burst(ox, oy, GUN_H, '#ffd36b', 4, 120, 0.2, 1.5); continue; }
    const mesh = new THREE.Mesh(GEO.tracer, MAT.tracer);
    mesh.rotation.y = -a;
    dynamic.add(mesh);
    const life = W.range * rand(0.85, 1);
    const tp = Math.tan(player.pitch + player.kick + (pellets > 1 ? rand(-spread, spread) * 0.5 : 0));
    bullets.push({
      x: ox, y: oy, sx: player.x, sy: player.y, tp, vx: Math.cos(a) * BULLET.speed, vy: Math.sin(a) * BULLET.speed,
      life, life0: life, dmg: W.dmg, mesh,
    });
  }
  A.mag--;
  player.fireCd = W.fireCd;
  sfx.play(W.sound, 0.02);
  ejectCasing(W.id === 'shotgun');
  recoil = W.kick;
  flash = 0.05;
  player.kick += 0.012 * W.kick * player.mods.spread;  // view climbs while firing, then settles back
  shake = Math.max(shake, W.shake);
  if (A.mag === 0) startReload();
}

// Spent brass (or a red shotgun shell) flips out to the right and rattles on the floor.
function ejectCasing(shell) {
  const c = Math.cos(player.yaw), s = Math.sin(player.yaw);
  const mesh = new THREE.Mesh(GEO.particle, matte(shell ? '#b8282a' : '#c9a23a', 0.3, shell ? 0 : 0.8));
  dynamic.add(mesh);
  particles.push({
    x: player.x + c * 7 - s * 3, y: player.y + s * 7 + c * 3, z: EYE_H - 5,
    vx: -s * rand(55, 85) + c * rand(-10, 15), vy: c * rand(55, 85) + s * rand(-10, 15), vz: rand(60, 100),
    life: 3, max: 3, size: 1, mesh, casing: shell ? 2 : 1, spin: rand(10, 25),
  });
  mesh.scale.set(shell ? 1.1 : 0.6, shell ? 1.1 : 0.6, shell ? 2.4 : 1.4);
}

function switchWeapon(i) {
  if (i < 0 || i >= WEAPONS.length || i === player.w || !player.ammo[i].owned) return;
  player.w = i;
  player.reloading = 0;
  player.switching = 0.35;
  player.fireCd = Math.max(player.fireCd, 0.35);
  showGun();
  sfx.play('reload');
}
function melee() {
  if (state !== 'play' || player.meleeCd > 0) return;
  player.meleeT = MELEE.time;
  player.meleeCd = MELEE.time + MELEE.cd;
  player.meleeHit = false;
  player.reloading = 0;
  sfx.play('swoosh');
}
function meleeHit() {
  const c = Math.cos(player.yaw), s = Math.sin(player.yaw);
  let hitAny = false;
  for (let k = enemies.length - 1; k >= 0; k--) {
    const e = enemies[k], T = ENEMY_TYPES[e.type];
    const dx = e.x - player.x, dy = e.y - player.y, d = Math.hypot(dx, dy);
    if (d > MELEE.reach + e.r + player.r) continue;
    let da = Math.atan2(dy, dx) - player.yaw;
    da = Math.atan2(Math.sin(da), Math.cos(da));
    if (Math.abs(da) > MELEE.arc + player.mods.melee * 0.05 || !clearShot(player.x, player.y, e.x, e.y)) continue;
    hitAny = true;
    e.hp -= MELEE.dmg + player.mods.melee;
    e.hit = 0.12;
    e.stun = MELEE.stun;
    charPlay(e.mesh, 'RecieveHit', 0.06, MELEE.stun);
    const nx = dx / (d || 1), ny = dy / (d || 1);
    e.x += nx * MELEE.knock; e.y += ny * MELEE.knock;
    resolveCircle(e, SOLID);
    burst(e.x, e.y, T.height * 0.8, T.body, 6, 90, 0.3, 1.8);
    if (goreOn) {
      bloodBurst(e.x, e.y, T.height * 0.8, 14, 140);
      floorSplat(e.x + rand(-6, 6), e.y + rand(-6, 6), rand(8, 14));
      wallSplat(e.x, e.y, nx, ny, 60, rand(12, 20), T.height * 0.7);
    }
    sfx.at(e.x, e.y, 'thwack', 0.03);
    if (e.hp <= 0) {
      popup(e.x, T.height + 10, e.y, 'STAPLED', '#ffd36b');
      killEnemy(k, { vx: nx * BULLET.speed, vy: ny * BULLET.speed, head: false });
    } else sfx.at(e.x, e.y, 'zhit', 0.1, voiceRate(e));
  }
  if (hitAny) shake = Math.max(shake, 2);
  else {
    // Nothing there: maybe a wall.
    if (pointInRects(player.x + c * 22, player.y + s * 22, WALLS)) { sfx.play('wall'); shake = Math.max(shake, 1); }
  }
}

function cycleWeapon(dir) {
  for (let k = 1; k < WEAPONS.length; k++) {
    const i = (player.w + dir * k + WEAPONS.length * 2) % WEAPONS.length;
    if (player.ammo[i].owned) { switchWeapon(i); return; }
  }
}
// New guns arrive at the start of their wave and are equipped straight away.
function unlockWeapons() {
  for (let i = 0; i < WEAPONS.length; i++) {
    const W = WEAPONS[i];
    if (W.unlock === wave && !player.ammo[i].owned) {
      player.ammo[i] = { owned: true, mag: magSize(i), reserve: W.reserve };
      switchWeapon(i);
      banner.sub = `NEW WEAPON: ${W.name}  (press ${i + 1})`;
      banner.t = 3.5;
      sfx.play('pickupGun');
    }
  }
}

function hurtPlayer(dmg, fromX, fromY) {
  if (player.invuln > 0) return;
  player.hp -= dmg * player.mods.armor;
  player.invuln = PLAYER.invuln;
  shake = 4;
  hurtFx = { t: 0.6, angle: Math.atan2(fromY - player.y, fromX - player.x) };
  const d = Math.hypot(player.x - fromX, player.y - fromY) || 1;
  player.x += ((player.x - fromX) / d) * 14;
  player.y += ((player.y - fromY) / d) * 14;
  resolveCircle(player, SOLID);
  if (goreOn) goreHurt(fromX, fromY);
  if (player.hp > 0) sfx.play('hurt');
  else {
    player.hp = 0;
    state = 'over';
    overAt = performance.now();
    mouse.down = false;
    sfx.play('over');
    if (score > best) { best = score; try { localStorage.setItem('officeSiege3dBest', String(best)); } catch (_) { /* ignore */ } }
    if (locked()) document.exitPointerLock();
  }
}

function killEnemy(i, b) {
  const e = enemies[i], T = ENEMY_TYPES[e.type];
  // Quick kills chain into a combo; the multiplier goes up every 3 kills (max x5).
  combo = comboT > 0 ? combo + 1 : 1;
  comboT = COMBO_WINDOW;
  const mult = comboMult();
  score += T.score * mult;
  kills++;
  sfx.at(e.x, e.y, 'kill', 0.06);
  sfx.at(e.x, e.y, 'zdie', 0.15, voiceRate(e));
  popup(e.x, T.height + 6, e.y, `+${T.score * mult}`, mult > 1 ? '#ffb347' : '#ffe28a');
  const callout = STREAKS[combo];
  if (callout) { calloutT = 1.6; hud.callout.textContent = callout; sfx.play('streak', 0.03, combo); }
  burst(e.x, e.y, T.height * 0.6, T.body, 18, 140, 0.7, 3);
  if (goreOn) goreKill(e, b);
  if (T.boss) {
    banner = { text: 'CEO TERMINATED', sub: `+${T.score}`, t: 3 };
    shake = Math.max(shake, 6);
    if (goreOn) { goreKill(e, b); bloodBurst(e.x, e.y, T.height * 0.6, 60, 300, 3); }
    for (let n = 0; n < 3; n++) drops.push({ x: e.x + rand(-20, 20), y: e.y + rand(-20, 20), type: n ? 'ammo' : 'coffee', life: 15, mesh: makePickupMesh(n ? 'ammo' : 'coffee') });
  }
  const decal = new THREE.Mesh(GEO.decal, new THREE.MeshBasicMaterial({ color: T.edge, transparent: true, opacity: 0.55 }));
  decal.rotation.x = -Math.PI / 2;
  decal.scale.set(e.r * rand(1.1, 1.8), e.r * rand(0.8, 1.2), 1);
  decal.rotation.z = Math.random() * 6;
  decal.position.set(e.x, 0.25 + decals.length * 0.001, e.y);
  dynamic.add(decal);
  decals.push(decal);
  if (decals.length > 160) dynamic.remove(decals.shift());
  const roll = Math.random();
  if (roll < 0.08) drops.push({ x: e.x, y: e.y, type: 'coffee', life: 10, mesh: makePickupMesh('coffee') });
  else if (roll < 0.2) drops.push({ x: e.x, y: e.y, type: 'ammo', life: 10, mesh: makePickupMesh('ammo') });
  dynamic.remove(e.mesh.hp);
  for (const mat of e.mesh.mats) mat.emissive.set('#000000');
  const c = { m: e.mesh, t: 0, k: T.height / 40, flying: null };
  charPlay(e.mesh, 'Death', 0.1, Infinity);
  // Headshot with gore on: the head comes off and flies.
  if (b && b.head && goreOn) {
    let hd = e.mesh.head;
    const wp = new THREE.Vector3();
    hd.getWorldPosition(wp);
    if (e.mesh.kind === 'char') {
      // A skinned head can't be detached, so the model's is shrunk away and a stand-in flies off.
      e.mesh.headless = true;
      wp.y += 0.65 * e.mesh.s;
      hd = makeLooseHead(e.mesh);
    } else hd.removeFromParent();
    hd.position.copy(wp);
    hd.rotation.y = e.mesh.group.rotation.y;
    dynamic.add(hd);
    const sp = 1 / BULLET.speed;
    c.flying = { o: hd, vx: b.vx * sp * 160 + rand(-30, 30), vy: b.vy * sp * 160 + rand(-30, 30), vz: rand(110, 170), spin: rand(-12, 12), r: 5 * c.k };
    bloodBurst(e.x, e.y, T.height * 0.78, 40, 200, 2.4);
    bloodBurst(e.x, e.y, T.height * 0.78, 20, 60, 1.6);  // fountain from the neck
  }
  corpses.push(c);
  if (corpses.length > 25) { const old = corpses.shift(); dynamic.remove(old.m.group); if (old.flying) dynamic.remove(old.flying.o); }
  enemies.splice(i, 1);
}

function collect(type, x, y) {
  if (type === 'coffee') {
    if (player.hp >= player.maxHp) return false;
    const heal = Math.round(35 * player.mods.coffee);
    player.hp = Math.min(player.maxHp, player.hp + heal);
    say(`+${heal} HP`, '#8fe39a');
  } else {
    // Every gun you own gets topped up; the message shows the one in your hands.
    player.ammo.forEach((A, i) => { if (A.owned) A.reserve += Math.round(WEAPONS[i].pickup * player.mods.ammoBox); });
    say(`+${Math.round(wpn().pickup * player.mods.ammoBox)} AMMO`, '#ffd36b');
  }
  burst(x, y, 8, type === 'coffee' ? '#8fe39a' : '#ffd36b', 10, 80, 0.4, 1.5);
  sfx.play(type);
  return true;
}

// ---------- Update ----------
function update(dt) {
  time += dt;
  shake = Math.max(0, shake - dt * 12);
  recoil = Math.max(0, recoil - dt * 9);
  player.kick *= Math.exp(-dt * 6);
  flash = Math.max(0, flash - dt);
  hurtFx.t = Math.max(0, hurtFx.t - dt);
  bloodScreen = Math.max(0, bloodScreen - dt * 0.35);
  if (banner && (banner.t -= dt) <= 0) banner = null;
  if ((comboT -= dt) <= 0) combo = 0;
  calloutT = Math.max(0, calloutT - dt);
  if (perkDelay > 0 && (perkDelay -= dt) <= 0) { offerPerks(); return; }
  // A phone rings somewhere in the office now and then.
  if ((phoneCd -= dt) <= 0 && MONITORS.length) {
    const m = pick(MONITORS);
    sfx.at(m.r.x, m.r.y, 'phone', 1);
    phoneCd = rand(25, 55);
  }
  if (notice && (notice.t -= dt) <= 0) notice = null;

  // Player movement, relative to where they're looking.
  let fwd = 0, side = 0;
  if (keys.has('w') || keys.has('arrowup')) fwd++;
  if (keys.has('s') || keys.has('arrowdown')) fwd--;
  if (keys.has('d') || keys.has('arrowright')) side++;
  if (keys.has('a') || keys.has('arrowleft')) side--;
  if (keys.has('q')) player.yaw -= 2.4 * dt;
  if (keys.has('e')) player.yaw += 2.4 * dt;
  // Sprint: Shift while moving forward and not firing, until stamina runs out.
  if (player.stamina <= 0) player.tired = true;
  if (player.tired && player.stamina > 0.3) player.tired = false;
  const sprinting = keys.has('shift') && fwd > 0 && !mouse.down && !player.tired && player.meleeT <= 0;
  if (sprinting) { player.stamina = Math.max(0, player.stamina - SPRINT.drain * dt); player.restT = SPRINT.delay; }
  else if ((player.restT -= dt) <= 0) player.stamina = Math.min(1, player.stamina + SPRINT.regen * player.mods.speed * dt);
  player.sprintV += ((sprinting ? 1 : 0) - player.sprintV) * Math.min(1, dt * 8);
  if (fwd || side) {
    const l = Math.hypot(fwd, side), c = Math.cos(player.yaw), s = Math.sin(player.yaw);
    const sp = PLAYER.speed * player.mods.speed * wpn().speedMul * (sprinting ? SPRINT.mul : 1);
    player.x += ((c * fwd - s * side) / l) * sp * dt;
    player.y += ((s * fwd + c * side) / l) * sp * dt;
    resolveCircle(player, SOLID);
    player.bob += dt * 11 * (sprinting ? 1.35 : 1);
    const stepN = Math.floor(player.bob / Math.PI);
    if (stepN !== player.lastStep) { player.lastStep = stepN; sfx.play('step', 0.05, sprinting); }
  }

  // Melee swing: the hit lands a moment into the swing.
  player.meleeCd -= dt;
  if (player.meleeT > 0) {
    player.meleeT -= dt;
    if (!player.meleeHit && MELEE.time - player.meleeT >= MELEE.impact) { player.meleeHit = true; meleeHit(); }
    if (state !== 'play') return;
  }
  player.invuln = Math.max(0, player.invuln - dt);
  player.fireCd -= dt;
  player.switching = Math.max(0, player.switching - dt);
  if (player.reloading > 0) {
    player.reloading -= dt;
    if (player.reloading <= 0) {
      const A = ammo(), take = Math.max(0, Math.min(magSize() - A.mag, A.reserve));
      A.mag += take;
      A.reserve -= take;
      player.reloading = 0;
      sfx.play('reloaded');
    }
  }
  if (mouse.down && player.fireCd <= 0 && player.reloading <= 0 && player.meleeT <= 0) {
    if (ammo().mag > 0) shoot();
    else if (ammo().reserve <= 0) {
      say('OUT OF AMMO');
      sfx.play('empty');
      player.fireCd = 0.6;
    }
  }

  // Waves
  if (breakTimer > 0) {
    breakTimer -= dt;
    if (breakTimer <= 0) startWave();
  } else {
    spawnTimer -= dt;
    if (spawnQueue.length && spawnTimer <= 0 && enemies.length + telegraphs.length < 45) {
      // Prefer spawn points the player isn't standing on top of.
      const options = MAP.spawns.filter((s) => dist2(s.x, s.y, player.x, player.y) > 180 * 180);
      const s = (options.length ? options : MAP.spawns)[(Math.random() * (options.length || MAP.spawns.length)) | 0];
      const mesh = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ color: '#dc2828', transparent: true }));
      mesh.rotation.x = -Math.PI / 2;
      dynamic.add(mesh);
      const type = spawnQueue.pop();
      if (type === 'swarm') {
        dynamic.remove(mesh);
        for (let j = 0; j < 5; j++) {
          const m2 = new THREE.Mesh(GEO.ring, new THREE.MeshBasicMaterial({ color: '#dc2828', transparent: true }));
          m2.rotation.x = -Math.PI / 2;
          m2.scale.setScalar(0.6);
          dynamic.add(m2);
          telegraphs.push({ x: s.x + rand(-18, 18), y: s.y + rand(-14, 14), type: 'intern', t: -j * 0.12, mesh: m2, small: true });
        }
      } else telegraphs.push({ x: s.x + rand(-8, 8), y: s.y + rand(-8, 8), type, t: 0, mesh, big: type === 'ceo' });
      spawnTimer = Math.max(0.25, 0.9 - wave * 0.05);
      sfx.at(s.x, s.y, 'spawn', 0.2);
    }
    if (!spawnQueue.length && !telegraphs.length && !enemies.length) {
      const bonus = 100 * wave;
      score += bonus;
      banner = { text: `WAVE ${wave} CLEARED`, sub: `+${bonus} bonus`, t: 2.5 };
      sfx.play('clear');
      breakTimer = 3.5;
      perkDelay = 1.6;  // let the banner show, then offer a perk
    }
  }
  for (let i = telegraphs.length - 1; i >= 0; i--) {
    const t = telegraphs[i];
    t.t += dt;
    if (t.t >= SPAWN_TELEGRAPH) {
      spawnEnemy(t.type, t.x, t.y);
      burst(t.x, t.y, 10, '#cc3333', 10, 90, 0.35, 2);
      dynamic.remove(t.mesh);
      telegraphs.splice(i, 1);
    }
  }

  // Flow field toward player
  flowAge += dt;
  const pc = cellOf(player.x, player.y);
  if (pc !== flowCell && flowAge > 0.12) buildFlow(player.x, player.y);

  // Enemies
  for (const e of enemies) {
    e.hit = Math.max(0, e.hit - dt);
    e.wobble += dt * 8;
    if ((e.groanCd -= dt) <= 0) {
      e.groanCd = rand(3, 7);
      if (dist2(e.x, e.y, player.x, player.y) < 900 * 900) {
        const G = GROAN[e.type] || GROAN.walker;
        sfx.at(e.x, e.y, 'zgroan', 0.35, voiceRate(e), rand(G[0], G[1]), G[2], G[3]);
      }
    }
    const dx = player.x - e.x, dy = player.y - e.y;
    const dp = Math.hypot(dx, dy) || 1;
    let tx, ty;
    if (dp < 220 && clearWalk(e.x, e.y, player.x, player.y)) {
      tx = dx / dp; ty = dy / dp;
    } else {
      const c = cellOf(e.x, e.y), gx = c % GW, gy = (c / GW) | 0;
      let bestV = flow[c] >= 0 ? flow[c] : 1e9, bx = -1, by = -1;
      for (const [ndx, ndy] of NB) {
        if (!canStep(gx, gy, ndx, ndy)) continue;
        const v = flow[(gy + ndy) * GW + gx + ndx];
        if (v >= 0 && v < bestV) { bestV = v; bx = gx + ndx; by = gy + ndy; }
      }
      if (bx >= 0) {
        const cx = bx * CELL + CELL / 2 - e.x, cy = by * CELL + CELL / 2 - e.y, l = Math.hypot(cx, cy) || 1;
        tx = cx / l; ty = cy / l;
      } else { tx = dx / dp; ty = dy / dp; }
    }
    if (e.stun > 0) e.stun -= dt;  // reeling from a melee hit
    else {
      const T = ENEMY_TYPES[e.type];
      let sp = e.speed;
      // IT guy backs off or circles once he's close enough to throw.
      if (T.keepAway && dp < T.keepAway + 60 && clearShot(e.x, e.y, player.x, player.y)) {
        const side = Math.sin(time * 0.7 + e.wobble * 0.1) > 0 ? 1 : -1;
        if (dp < T.keepAway) { tx = -dx / dp; ty = -dy / dp; }
        else { tx = (-dy / dp) * side; ty = (dx / dp) * side; sp *= 0.6; }
      }
      // The CEO lunges every few seconds.
      if (T.boss) {
        e.chargeCd -= dt;
        if (e.chargeCd <= 0 && dp < 500) { e.charge = 1.1; e.chargeCd = rand(5, 7); sfx.at(e.x, e.y, 'zgroan', 0.5, 0.55, 52, 1.0, 0.1); shake = Math.max(shake, 2); }
        if (e.charge > 0) { e.charge -= dt; sp *= 2.8; }
        const stepN = Math.floor(e.wobble / Math.PI);
        if (stepN !== e.lastStep) { e.lastStep = stepN; sfx.at(e.x, e.y, 'stomp', 0.1); if (dp < 300) shake = Math.max(shake, 0.8); }
      }
      e.x += tx * sp * dt;
      e.y += ty * sp * dt;
    }
    e.heading = Math.atan2(ty, tx);
    // Most enemies stare straight at you; HR turns slowly so you can get round her shield.
    {
      const want = Math.atan2(dy, dx), T = ENEMY_TYPES[e.type];
      if (T.turn) {
        let da = want - e.face;
        da = Math.atan2(Math.sin(da), Math.cos(da));
        e.face += clamp(da, -T.turn * dt, T.turn * dt);
      } else e.face = want;
    }

    const shoots = ENEMY_TYPES[e.type].shoots;
    if (shoots) {
      e.shootCd -= dt;
      if (e.shootCd <= 0 && dp < 560 && clearShot(e.x, e.y, player.x, player.y)) {
        const a = Math.atan2(dy, dx);
        if (shoots === 'keyboard') {
          throwThing(e, a, 'keyboard', MEMO_SPEED * 0.9, 14, 34);
          e.shootCd = rand(2.2, 3.2);
        } else if (shoots === 'ceo') {
          for (const da of [-0.28, 0, 0.28]) throwThing(e, a + da, 'memo', MEMO_SPEED * 1.1, 16, 52);
          e.shootCd = rand(1.6, 2.4);
        } else {
          throwThing(e, a, 'memo', MEMO_SPEED, 12, 30);
          e.shootCd = rand(1.8, 2.8);
        }
        sfx.at(e.x, e.y, 'memo', 0.1);
        charPlay(e.mesh, 'Shoot_OneHanded', 0.1, 0.45);
      }
    }
  }
  // Separation between enemies
  for (let i = 0; i < enemies.length; i++) {
    const a = enemies[i];
    for (let j = i + 1; j < enemies.length; j++) {
      const b = enemies[j];
      const dx = b.x - a.x, dy = b.y - a.y, rr = a.r + b.r, d2 = dx * dx + dy * dy;
      if (d2 < rr * rr && d2 > 1e-4) {
        const d = Math.sqrt(d2), push = (rr - d) / 2;
        a.x -= (dx / d) * push; a.y -= (dy / d) * push;
        b.x += (dx / d) * push; b.y += (dy / d) * push;
      }
    }
  }
  for (const e of enemies) animateCharacter(e, dt);
  for (const e of enemies) {
    resolveCircle(e, SOLID);
    if (dist2(e.x, e.y, player.x, player.y) < (e.r + player.r) ** 2) {
      hurtPlayer(ENEMY_TYPES[e.type].dmg, e.x, e.y);
      if (state !== 'play') return;
    }
  }

  // Player bullets travel on the map plane, but their height follows the aim pitch: they can
  // go over an enemy's head, into a desk, the floor or the ceiling. Walls always stop them.
  for (let i = bullets.length - 1; i >= 0; i--) {
    const b = bullets[i];
    b.life -= dt;
    const steps = Math.ceil((BULLET.speed * dt) / 4);
    let dead = b.life <= 0;
    for (let s = 0; s < steps && !dead; s++) {
      b.x += (b.vx * dt) / steps;
      b.y += (b.vy * dt) / steps;
      const h = bulletH(b);
      const bx = b.x - b.vx * 0.004, by = b.y - b.vy * 0.004;
      if (h >= WALL_H) {
        addHole(b.x, WALL_H - 0.3, b.y, Math.PI / 2, 0);
        burst(bx, by, WALL_H - 1, '#d9d9d9', 4, 50, 0.5, 1.2);
        sfx.at(b.x, b.y, 'wall', 0.05);
        dead = true;
        break;
      }
      if (pointInRects(b.x, b.y, WALLS)) {
        const f = wallFace(bx - b.vx * 0.006, by - b.vy * 0.006, b.vx, b.vy, 16);
        if (f) addHole(f.fx, clamp(h, 1, WALL_H - 1), f.fz, 0, f.rotY);
        burst(bx, by, clamp(h, 1, WALL_H - 1), '#fff0a8', 6, 110, 0.22, 1);
        burst(bx, by, clamp(h, 1, WALL_H - 1), '#d9d9d9', 3, 50, 0.45, 1.2);
        sfx.at(b.x, b.y, 'wall', 0.05);
        dead = true;
        break;
      }
      const mon = h > DESK_H && h < DESK_H + 10 && MONITORS.find((m) => pointInRects(b.x, b.y, [m.r]));
      if (mon) {
        if (!mon.broken) { breakMonitor(mon); sfx.at(b.x, b.y, 'glass', 0.04); }
        burst(bx, by, h, '#bfe3ff', 8, 120, 0.35, 1);
        burst(bx, by, h, '#fff0a8', 6, 150, 0.25, 0.8);
        dead = true;
        break;
      }
      const prop = PROPS.find((p) => h < PROP_H[p.kind] && pointInRects(b.x, b.y, [p]));
      if (prop) {
        burst(bx, by, h, prop.kind === 'plant' ? '#4f8f3c' : '#c9ccd0', 6, 80, 0.35, 1.3);
        if (prop.kind === 'printer') paperBurst(b.x, b.y, PROP_H.printer, 2);
        sfx.at(b.x, b.y, prop.kind === 'plant' ? 'floorHit' : 'wall', 0.05);
        dead = true;
        break;
      }
      const overDesk = !b.paper && h < DESK_H + 5 && pointInRects(b.x, b.y, DESKS);
      if (overDesk) { b.paper = true; paperBurst(b.x, b.y, DESK_H, h < DESK_H ? 3 : 1); }
      if (h <= 0 || (h < DESK_H && pointInRects(b.x, b.y, DESKS)) || (h < 17 && pointInRects(b.x, b.y, UNITS))) {
        const top = h <= 0 ? 0.28 : pointInRects(b.x, b.y, DESKS) ? DESK_H + 0.05 : 17.05;
        addHole(b.x, top, b.y, -Math.PI / 2, 0, 2);
        burst(bx, by, Math.max(h, 1), h <= 0 ? '#8c8578' : '#bfc2c6', 5, 70, 0.3, 1.2);
        sfx.at(b.x, b.y, h <= 0 ? 'floorHit' : 'deskHit', 0.05);
        dead = true;
        break;
      }
      for (let k = enemies.length - 1; k >= 0; k--) {
        const e = enemies[k], T = ENEMY_TYPES[e.type];
        if (dist2(b.x, b.y, e.x, e.y) >= e.r * e.r || h > T.height + 3) continue;
        // Head: the top quarter of the body, and close to the centre line sideways.
        const side = Math.abs((e.x - b.x) * b.vy - (e.y - b.y) * b.vx) / BULLET.speed;
        const k40 = T.height / 40;
        b.head = h > T.height * (e.mesh.kind === 'char' ? 0.7 : 0.76) && side < 6 * k40;  // the models' heads are bigger
        // HR's clipboard: body shots from in front of her bounce off.
        if (T.shield && !b.head) {
          const from = Math.atan2(-b.vy, -b.vx);
          let da = from - e.face;
          da = Math.atan2(Math.sin(da), Math.cos(da));
          if (Math.abs(da) < Math.PI / 3) {
            burst(b.x, b.y, clamp(h, 2, T.height), '#fff0a8', 6, 120, 0.2, 1);
            sfx.at(e.x, e.y, 'clang', 0.05);
            if (Math.random() < 0.3) popup(e.x, T.height + 8, e.y, 'BLOCKED', '#cdd3e0');
            dead = true;
            break;
          }
        }
        e.hp -= b.head ? b.dmg * 2 : b.dmg;
        e.hit = 0.1;
        e.x += (b.vx / BULLET.speed) * 4;
        e.y += (b.vy / BULLET.speed) * 4;
        burst(b.x, b.y, clamp(h, 2, T.height), T.body, 5, 80, 0.3, 1.8);
        if (b.head) {
          popup(e.x, T.height + 10, e.y, 'HEADSHOT', '#ff6a6a');
          sfx.at(e.x, e.y, 'headshot', 0.05);
        }
        if (e.hp <= 0) killEnemy(k, b);
        else { sfx.at(e.x, e.y, 'hit', 0.04); sfx.at(e.x, e.y, 'zhit', 0.1, voiceRate(e)); if (goreOn) goreHit(e, b); }
        dead = true;
        break;
      }
    }
    if (dead) { dynamic.remove(b.mesh); bullets.splice(i, 1); }
  }

  // Manager memos
  for (let i = memos.length - 1; i >= 0; i--) {
    const m = memos[i];
    m.life -= dt;
    m.spin += dt * 10;
    m.x += m.vx * dt;
    m.y += m.vy * dt;
    if (m.life <= 0 || pointInRects(m.x, m.y, WALLS)) {
      burst(m.x, m.y, 30, m.kind === 'keyboard' ? '#2a2b30' : '#ffffff', 6, 60, 0.3, 1.5);
      if (m.kind === 'keyboard') sfx.at(m.x, m.y, 'wall', 0.05);
      dynamic.remove(m.mesh);
      memos.splice(i, 1);
      continue;
    }
    if (dist2(m.x, m.y, player.x, player.y) < (player.r + 5) ** 2) {
      dynamic.remove(m.mesh);
      memos.splice(i, 1);
      hurtPlayer(m.dmg || 12, m.x, m.y);
      if (state !== 'play') return;
    }
  }

  // Pickups
  for (const p of pickups) {
    if (!p.active) {
      if ((p.timer -= dt) <= 0) p.active = true;
    } else if (dist2(p.x, p.y, player.x, player.y) < (player.r + 12) ** 2 && collect(p.type, p.x, p.y)) {
      p.active = false;
      p.timer = 14;
    }
  }
  for (let i = drops.length - 1; i >= 0; i--) {
    const d = drops[i];
    d.life -= dt;
    if (d.life <= 0 || (dist2(d.x, d.y, player.x, player.y) < (player.r + 10) ** 2 && collect(d.type, d.x, d.y))) {
      dynamic.remove(d.mesh.group);
      drops.splice(i, 1);
    }
  }

  // Particles & popups
  for (let i = particles.length - 1; i >= 0; i--) {
    const p = particles[i];
    p.life -= dt;
    if (p.life <= 0) { dynamic.remove(p.mesh); particles.splice(i, 1); continue; }
    p.x += p.vx * dt; p.y += p.vy * dt; p.z += p.vz * dt;
    p.vz -= 400 * dt;
    if (p.z < p.size / 2) {
      if (p.blood) {
        if (Math.random() < 0.35) floorSplat(p.x, p.y, p.size * rand(1.5, 3));
        dynamic.remove(p.mesh); particles.splice(i, 1); continue;
      }
      if (p.casing && p.vz < -40) sfx.at(p.x, p.y, 'tink', 0.04);
      p.z = p.size / 2; p.vz *= p.casing ? -0.4 : -0.3;
      if (p.casing) { p.vx *= 0.6; p.vy *= 0.6; p.spin *= 0.5; }
    }
    if (p.casing) { p.mesh.rotation.x += p.spin * dt; p.mesh.rotation.y += p.spin * 0.7 * dt; }
    else { p.vx *= 0.95; p.vy *= 0.95; }
  }
  for (let i = popups.length - 1; i >= 0; i--) {
    const p = popups[i];
    p.t -= dt; p.y += 15 * dt;
    if (p.t <= 0) { p.el.remove(); popups.splice(i, 1); }
  }

  // Paper flutters down, rocking as it falls, and lies flat once it lands (on a desk or the floor).
  for (let i = papers.length - 1; i >= 0; i--) {
    const p = papers[i];
    p.t += dt;
    if (!p.landed) {
      p.vz = Math.max(p.vz - 160 * dt, -22);
      p.vx *= 0.96; p.vy *= 0.96;
      p.x += (p.vx + Math.sin(p.t * 5) * 18) * dt;
      p.y += (p.vy + Math.cos(p.t * 4) * 18) * dt;
      p.z += p.vz * dt;
      p.rx += p.sx * dt; p.ry += p.sy * dt;
      if (pointInRects(p.x, p.y, WALLS)) { p.vx *= -1; p.vy *= -1; p.x += p.vx * dt * 2; p.y += p.vy * dt * 2; }
      const ground = pointInRects(p.x, p.y, DESKS) ? DESK_H + 0.1 : 0.32;
      if (p.vz < 0 && p.z <= ground) { p.z = ground; p.landed = true; }
      p.mesh.rotation.set(p.rx, p.ry, 0);
    } else {
      p.mesh.rotation.set(-Math.PI / 2, 0, p.ry);
    }
    p.mesh.position.set(p.x, p.z, p.y);
    if (p.t > 25) { dynamic.remove(p.mesh); papers.splice(i, 1); }
  }

  // Bodies topple backwards, lie there for a while, then sink through the carpet.
  for (let i = corpses.length - 1; i >= 0; i--) {
    const c = corpses[i], m = c.m;
    c.t += dt;
    const sink = c.t > 7 ? (c.t - 7) * 10 : 0;
    if (m.kind === 'char') {
      // The death animation does the falling; it holds its last frame once done.
      if (c.t < 2.5) m.mixer.update(dt);
      if (m.headless) m.head.scale.setScalar(0.001);
      m.group.position.y = -sink;
    } else {
      const f = Math.min(1, c.t / 0.45), ease = f * f * (3 - 2 * f);
      m.group.rotation.z = ease * Math.PI / 2;
      m.group.rotation.x = 0;
      m.group.position.y = ease * 4.5 * c.k - sink;
      m.legL.rotation.z *= 0.9; m.legR.rotation.z *= 0.9;
      m.armL.rotation.z += (Math.PI * 0.85 - m.armL.rotation.z) * Math.min(1, dt * 6);
      m.armR.rotation.z += (Math.PI * 1.1 - m.armR.rotation.z) * Math.min(1, dt * 6);
    }
    const h = c.flying;
    if (h) {
      h.vz -= 400 * dt;
      h.o.position.x += h.vx * dt; h.o.position.z += h.vy * dt; h.o.position.y += h.vz * dt;
      h.o.rotation.z += h.spin * dt;
      h.vx *= 0.99; h.vy *= 0.99;
      if (h.o.position.y < h.r * 0.2) {
        if (h.vz < -60) floorSplat(h.o.position.x, h.o.position.z, rand(8, 14));
        h.o.position.y = h.r * 0.2; h.vz *= -0.35; h.vx *= 0.6; h.vy *= 0.6; h.spin *= 0.6;
      }
      if (pointInRects(h.o.position.x, h.o.position.z, WALLS)) { h.vx *= -0.4; h.vy *= -0.4; h.o.position.x += h.vx * dt * 2; h.o.position.z += h.vy * dt * 2; }
      if (c.t > 7) h.o.position.y -= dt * 10;
    }
    if (c.t > 9) {
      dynamic.remove(m.group);
      if (h) dynamic.remove(h.o);
      corpses.splice(i, 1);
    }
  }
}

// ---------- Render ----------
const tmpV = new THREE.Vector3();

function syncScene() {
  // Camera
  const sx = shake > 0 ? rand(-shake, shake) : 0, sy = shake > 0 ? rand(-shake, shake) : 0;
  const moving = keys.has('w') || keys.has('a') || keys.has('s') || keys.has('d');
  const bob = state === 'play' && moving ? Math.sin(player.bob) * 0.8 : 0;
  camera.position.set(player.x + sx * 0.5, EYE_H + bob + sy * 0.5, player.y + sx * 0.5);
  camera.rotation.y = -player.yaw - Math.PI / 2;
  camera.rotation.x = player.pitch + player.kick;

  // Gun: recoil kick, reload dip, walk sway
  const rl = player.reloading > 0 ? Math.sin((1 - player.reloading / reloadTime()) * Math.PI)
    : player.switching > 0 ? Math.sin((player.switching / 0.35) * Math.PI / 2) : 0;
  gun.position.set(
    GUN_REST.x + (moving ? Math.cos(player.bob * 0.5) * 0.15 : 0),
    GUN_REST.y - rl * 1.2 + (moving ? Math.abs(Math.sin(player.bob * 0.5)) * 0.15 : 0),
    GUN_REST.z + recoil * 0.45,
  );
  gun.rotation.x = recoil * 0.12 - rl * 0.9 - player.sprintV * 0.35;
  gun.rotation.y = player.sprintV * 0.7;
  gun.position.y -= player.sprintV * 0.5;
  const swinging = player.meleeT > 0;
  gun.visible = state !== 'title' && !swinging;
  stapler.visible = swinging && state !== 'title';
  if (swinging) {
    const f = 1 - player.meleeT / MELEE.time;            // 0 -> 1 over the swing
    const sw = Math.sin(Math.min(1, f * 1.6) * Math.PI / 2); // fast in, then hold
    stapler.position.set(2.8 - sw * 4.8, -1.4 + Math.sin(f * Math.PI) * 0.6, -3.6);
    stapler.rotation.set(-0.3, 1.2 - sw * 2.2, 0.5 - sw * 0.8);
  }
  const fov = 75 + player.sprintV * 7;
  if (Math.abs(camera.fov - fov) > 0.05) { camera.fov = fov; camera.updateProjectionMatrix(); }
  muzzleLight.intensity = flash > 0 ? 300 : 0;
  muzzleFlash.visible = flash > 0;
  muzzleFlash.rotation.z = Math.random() * 3;

  for (const e of enemies) {
    const T = ENEMY_TYPES[e.type], m = e.mesh;
    m.group.rotation.y = -e.face;
    if (m.kind === 'char') m.group.position.set(e.x, 0, e.y);  // animated by its mixer in update()
    else {
      m.group.position.set(e.x, Math.abs(Math.sin(e.wobble)) * 1.2, e.y);
      m.group.rotation.x = Math.sin(e.wobble * 0.5) * 0.08;
      const swing = Math.sin(e.wobble) * 0.6;
      m.legL.rotation.z = swing;
      m.legR.rotation.z = -swing;
      m.armL.rotation.z = Math.PI / 2 + swing * 0.15;
      m.armR.rotation.z = Math.PI / 2 - swing * 0.15;
      m.head.rotation.x = Math.sin(e.wobble * 0.37) * 0.18;
      m.head.rotation.z = Math.sin(e.wobble * 0.5) * 0.08 - 0.05;
    }
    for (const mat of m.mats) mat.emissive.set(e.hit > 0 ? '#ffffff' : '#000000');
    m.hp.visible = e.hp < e.maxHp;
    if (m.hp.visible) {
      m.hp.position.set(e.x, T.height + 6, e.y);
      m.hp.quaternion.copy(camera.quaternion);
      const f = e.hp / e.maxHp;
      m.hpFill.scale.x = f;
      m.hpFill.position.x = -12 * (1 - f);
    }
  }
  for (const b of bullets) {
    // Tracers start at the gun and converge onto the true (eye-line) path within a short distance.
    const travelled = (b.life0 - b.life) * BULLET.speed;
    const k = Math.max(0, 1 - travelled / 160);
    const c = Math.cos(player.yaw), s = Math.sin(player.yaw);
    b.mesh.position.set(b.x - s * 4 * k, bulletH(b) - 4 * k, b.y + c * 4 * k);
    b.mesh.rotation.z = Math.atan(b.tp);
  }
  for (const m of memos) {
    m.mesh.position.set(m.x, m.h || 30, m.y);
    if (m.kind === 'keyboard') m.mesh.rotation.set(0.3, m.spin * 1.4, 0);
    else m.mesh.rotation.set(m.spin * 0.7, m.spin, 0);
  }
  for (const t of telegraphs) {
    const k = clamp(t.t / SPAWN_TELEGRAPH, 0, 1);
    t.mesh.position.set(t.x, 0.4, t.y);
    t.mesh.scale.setScalar((22 - 14 * k) * (t.small ? 0.6 : t.big ? 2.2 : 1));
    t.mesh.material.opacity = 0.4 + 0.6 * Math.abs(Math.sin(t.t * 18));
  }
  const placePickup = (m, x, y, visible) => {
    m.group.visible = visible;
    m.group.position.set(x, 0, y);
    m.inner.position.y = 9 + Math.sin(time * 4 + x) * 2;
    m.inner.rotation.y = time * 1.5 + x;
  };
  for (const p of pickups) placePickup(p.mesh, p.x, p.y, p.active && state !== 'title');
  for (const d of drops) placePickup(d.mesh, d.x, d.y, d.life >= 3 || Math.sin(time * 20) > 0);
  for (const p of particles) {
    p.mesh.position.set(p.x, p.z, p.y);
    if (!p.casing) p.mesh.scale.setScalar(p.size * Math.max(0.2, p.life / p.max));
  }
}

function drawPopups() {
  for (const p of popups) {
    tmpV.set(p.x, p.y, p.z).project(camera);
    const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 1.1 && Math.abs(tmpV.y) < 1.1;
    p.el.style.display = vis ? '' : 'none';
    p.el.style.left = ((tmpV.x + 1) / 2) * innerWidth + 'px';
    p.el.style.top = ((1 - tmpV.y) / 2) * innerHeight + 'px';
    p.el.style.opacity = Math.min(1, p.t * 2);
  }
}

function drawMinimap() {
  const c = mm;
  c.clearRect(0, 0, W, H);
  if (plan.complete && plan.naturalWidth) {
    c.globalAlpha = debug ? 0.6 : 0.25;
    c.drawImage(plan, 0, 0, W, H);
    c.globalAlpha = 1;
  }
  c.fillStyle = 'rgba(160, 120, 80, 0.55)';
  for (const r of DESKS) c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = 'rgba(63, 74, 90, 0.8)';
  for (const r of UNITS) c.fillRect(r.x, r.y, r.w, r.h);
  c.fillStyle = 'rgba(220, 225, 235, 0.9)';
  for (const r of WALLS) c.fillRect(r.x, r.y, r.w, r.h);
  if (debug) {
    c.fillStyle = 'rgba(255, 0, 0, 0.18)';
    for (let i = 0; i < blocked.length; i++) {
      if (blocked[i]) c.fillRect((i % GW) * CELL, ((i / GW) | 0) * CELL, CELL, CELL);
    }
  }
  c.strokeStyle = 'rgba(220, 60, 60, 0.7)';
  c.lineWidth = 3;
  for (const s of MAP.spawns) { c.beginPath(); c.arc(s.x, s.y, 16, 0, Math.PI * 2); c.stroke(); }
  if (state === 'title') return;
  for (const p of pickups) if (p.active) {
    c.fillStyle = p.type === 'coffee' ? '#8fe39a' : '#ffd36b';
    c.fillRect(p.x - 7, p.y - 7, 14, 14);
  }
  for (const d of drops) {
    c.fillStyle = d.type === 'coffee' ? '#8fe39a' : '#ffd36b';
    c.fillRect(d.x - 5, d.y - 5, 10, 10);
  }
  c.fillStyle = '#ff5050';
  for (const t of telegraphs) { c.beginPath(); c.arc(t.x, t.y, 10, 0, Math.PI * 2); c.fill(); }
  for (const e of enemies) {
    c.fillStyle = ENEMY_TYPES[e.type].body;
    c.beginPath(); c.arc(e.x, e.y, e.r + 4, 0, Math.PI * 2); c.fill();
    c.strokeStyle = '#000'; c.lineWidth = 2; c.stroke();
  }
  c.fillStyle = '#fff';
  for (const m of memos) c.fillRect(m.x - 4, m.y - 4, 8, 8);
  // Player with view cone
  const a = player.yaw, fov = Math.atan(Math.tan((camera.fov * Math.PI) / 360) * camera.aspect);
  c.fillStyle = 'rgba(80, 140, 255, 0.22)';
  c.beginPath(); c.moveTo(player.x, player.y);
  c.arc(player.x, player.y, 140, a - Math.min(fov, 1.2), a + Math.min(fov, 1.2));
  c.closePath(); c.fill();
  c.save();
  c.translate(player.x, player.y);
  c.rotate(a);
  c.fillStyle = '#4f8bff'; c.strokeStyle = '#fff'; c.lineWidth = 3;
  c.beginPath(); c.moveTo(18, 0); c.lineTo(-12, -12); c.lineTo(-6, 0); c.lineTo(-12, 12); c.closePath();
  c.fill(); c.stroke();
  c.restore();
}

let lastOverlay = '', lastSlots = '';
function drawHUD() {
  const inGame = state !== 'title';
  hud.bar.classList.toggle('hidden', !inGame);
  hud.weapons.classList.toggle('hidden', !inGame);
  hud.crosshair.classList.toggle('hidden', state !== 'play');
  if (inGame) {
    const hp = Math.ceil(player.hp);
    const hpf = player.hp / player.maxHp;
    hud.hpFill.style.width = hpf * 100 + '%';
    hud.hpFill.style.background = hpf > 0.5 ? '#4fc36a' : hpf > 0.25 ? '#e6b33a' : '#e04848';
    hud.hpText.textContent = hp;
    hud.stFill.style.width = player.stamina * 100 + '%';
    hud.stFill.style.background = player.tired ? '#e06a48' : '#d8dde6';
    const A = ammo();
    hud.ammo.textContent = player.reloading > 0 ? `${wpn().name}  RELOADING…` : `${wpn().name}  ${A.mag} / ${A.reserve}`;
    hud.ammo.style.color = A.mag === 0 ? '#ff8a8a' : '#ffd36b';
    const slots = WEAPONS.map((W, i) => (player.ammo[i].owned ? `${i === player.w ? 'cur' : 'own'}${i}` : 'x')).join();
    if (slots !== lastSlots) {
      lastSlots = slots;
      hud.weapons.innerHTML = '';
      WEAPONS.forEach((W, i) => {
        const d = document.createElement('div');
        const A2 = player.ammo[i];
        d.className = !A2.owned ? 'locked' : i === player.w ? 'cur' : '';
        d.textContent = A2.owned ? `${i + 1}  ${W.name}` : `${i + 1}  ??? (wave ${W.unlock})`;
        hud.weapons.append(d);
      });
    }
    hud.wave.textContent = `WAVE ${wave}`;
    hud.left.textContent = `Coworkers left: ${enemies.length + telegraphs.length + queueCount()}`;
    hud.sound.textContent = (sfx.isMuted() ? 'SOUND OFF (M)' : 'SOUND ON (M)') + (sfx.musicOn() ? '' : ' · MUSIC OFF (N)');
    hud.sound.style.color = sfx.isMuted() ? '#ff8a8a' : '';
    hud.gore.textContent = goreOn ? 'GORE ON (B)' : 'GORE OFF (B)';
    hud.gore.style.color = goreOn ? '#ff5a5a' : '';
    hud.score.textContent = `SCORE ${score}`;
    const showCombo = combo >= 2 && state === 'play';
    hud.combo.classList.toggle('hidden', !showCombo);
    if (showCombo) {
      hud.comboText.textContent = `x${comboMult()}  COMBO ${combo}`;
      hud.comboFill.style.width = (comboT / COMBO_WINDOW) * 100 + '%';
    }
    hud.callout.style.opacity = Math.min(1, calloutT * 2);
    hud.callout.style.transform = `translateX(-50%) scale(${1 + Math.max(0, calloutT - 1.3) * 1.5})`;
    const boss = enemies.find((e) => ENEMY_TYPES[e.type].boss);
    hud.boss.classList.toggle('hidden', !boss);
    if (boss) hud.bossFill.style.width = (boss.hp / boss.maxHp) * 100 + '%';
    hud.best.textContent = `BEST ${Math.max(best, score)}`;
  }

  hud.banner.style.opacity = banner ? Math.min(1, banner.t * 2) : 0;
  if (banner) {
    hud.banner.firstChild.textContent = banner.text;
    hud.banner.lastChild.textContent = banner.sub;
  }
  hud.notice.style.opacity = notice ? Math.min(1, notice.t * 2) : 0;
  if (notice) { hud.notice.textContent = notice.text; hud.notice.style.color = notice.color; }

  // Damage feedback: red vignette plus an arrow pointing at whatever hit us.
  hud.vignette.style.opacity = state === 'over' ? 0.8 : hurtFx.t * 1.4;
  hud.hitDir.style.opacity = hurtFx.t * 1.6;
  bloodCanvas.style.opacity = goreOn ? (state === 'over' ? Math.max(bloodScreen, 0.6) : Math.min(1, bloodScreen * 1.3)) : 0;
  hud.hitDir.style.transform = `rotate(${hurtFx.angle - player.yaw}rad)`;

  // Overlays are only rebuilt when their content changes.
  let key = state + goreOn + (state === 'perk' ? perkChoices.map((k) => k.id).join() : '');
  if (state === 'over') key += score + overReady();
  if (key === lastOverlay) return;
  lastOverlay = key;
  if (state === 'title') {
    showOverlay('OFFICE SIEGE 3D', [
      'The zombie coworkers are coming up the stairs and through the lift.',
      'WASD: move   ·   Shift: sprint   ·   Mouse: look   ·   Click: shoot   ·   V / right-click: stapler   ·   R: reload',
      '1-4 / wheel: weapon   ·   Esc/P: pause   ·   M: mute   ·   N: music   ·   B: gore   ·   G: big map',
      'Aim for the head: headshots do double damage. HR blocks body shots from the front, so get round her or go for the head.',
      'Better guns unlock as you survive: SMG at wave 2, shotgun at wave 4, machine gun at wave 6.',
      'Coffee restores health. Ammo boxes refill your reserve. Bullets fly over desks but not through walls.',
      `Best score: ${best}   ·   Gore mode: ${goreOn ? 'ON' : 'OFF'} (press B)   ·   Graphics: ${LOW ? 'LOW' : 'HIGH'} (press Q)`,
      'Click or press Enter to start',
    ]);
  } else if (state === 'perk') {
    showOverlay('CHOOSE A PERK', []);
    const row = document.createElement('div');
    row.className = 'perks';
    perkChoices.forEach((k, i) => {
      const c = document.createElement('div');
      c.className = 'perk';
      c.dataset.perk = i;
      const key = document.createElement('i'); key.textContent = i + 1;
      const nm = document.createElement('b'); nm.textContent = k.name;
      const ds = document.createElement('span'); ds.textContent = k.desc;
      c.append(key, nm, ds);
      row.append(c);
    });
    hud.overlay.append(row);
    const tip = document.createElement('p');
    tip.textContent = 'Click a card or press 1, 2 or 3';
    hud.overlay.append(tip);
  } else if (state === 'paused') {
    showOverlay('PAUSED', [player.perks.length ? `Perks: ${player.perks.join(' · ')}` : 'No perks yet', 'Click to resume']);
  } else if (state === 'over') {
    showOverlay('YOU GOT HR\'D', [
      `Score ${score}   ·   Wave ${wave}   ·   ${kills} coworkers dispatched`,
      `Best score: ${best}`,
      overReady()
        ? (checkpoint ? `R: retry wave ${checkpoint.wave} (score ${checkpoint.score}, ${Math.ceil(checkpoint.player.hp)} HP)   ·   Enter: new game` : 'Enter: new game')
        : '…',
    ]);
  } else {
    hud.overlay.classList.add('hidden');
  }
}

// The day wears on with each wave: dusk, then night. From wave 4 some lights flicker,
// from wave 6 the emergency lighting kicks in.
const SKY_STOPS = [[0, '#b9cfe2'], [0.4, '#e6b089'], [0.65, '#6a5272'], [1, '#141a2a']].map(([t, c]) => [t, new THREE.Color(c)]);
const mood = { night: 0 };
const tmpC = new THREE.Color();
function skyAt(t, out) {
  for (let i = 1; i < SKY_STOPS.length; i++) {
    const [t1, c1] = SKY_STOPS[i], [t0, c0] = SKY_STOPS[i - 1];
    if (t <= t1) return out.copy(c0).lerp(c1, (t - t0) / (t1 - t0));
  }
  return out.copy(SKY_STOPS[SKY_STOPS.length - 1][1]);
}
// Outdoor materials darken at night (the indoor lights stay on, so the lights themselves can't change).
const STREET_GAIN = 1.9;  // the lights are balanced for indoors, which leaves the street a little dark
let streetMats = null, streetShade = -1;
function shadeStreet(f) {
  if (!streetMats) {
    const set = new Set();
    street.traverse((o) => { if (o.material) for (const m of [].concat(o.material)) if (m !== LAMP_HEAD && m.color) set.add(m); });
    streetMats = [...set].map((m) => ({ m, base: m.color.clone().multiplyScalar(m.isMeshLambertMaterial ? STREET_GAIN : 1) }));
  }
  if (Math.abs(f - streetShade) < 0.004) return;
  streetShade = f;
  for (const { m, base } of streetMats) m.color.copy(base).multiplyScalar(f);
}
const CEILING_DAY = new THREE.Color('#c3c3c1');
function updateMood(dt) {
  const w = state === 'title' ? 0 : wave;
  const target = clamp((w - 1) / 7, 0, 1);
  mood.night += clamp(target - mood.night, -dt * 0.15, dt * 0.15);
  const t = mood.night;
  skyAt(t, scene.background);
  scene.fog.color.copy(scene.background);
  sun.intensity = 4 - 3.6 * t;
  sun.color.set('#ffe9c8').lerp(tmpC.set('#ffb070'), clamp(t * 2.5, 0, 1) * (1 - clamp((t - 0.5) * 2, 0, 1))).lerp(tmpC.set('#6a7ab0'), clamp((t - 0.5) * 2, 0, 1));
  hemi.intensity = (LOW ? 1.45 : 0.55) - 0.1 * t;  // Low has no reflection map to fill the shadows
  const nightF = clamp((t - 0.45) * 2.2, 0, 1);
  LAMP_HEAD.emissive.set('#ffe2a0').multiplyScalar(nightF);
  shadeStreet(1 - 0.86 * clamp(t * 1.3, 0, 1));
  const emergency = w >= 6 && state !== 'title';
  const pulse = 0.5 + 0.5 * Math.sin(time * 3);
  amb.color.set('#ffffff');
  panelLight.color.set('#fff8ec');
  if (emergency) for (const l of [amb, panelLight]) l.color.lerp(tmpC.set('#ff6050'), 0.25 + 0.25 * pulse);
  PANEL_MAT.red.color.set('#ff2a2a').multiplyScalar(0.35 + 0.65 * pulse);
  ceiling.material.color.copy(CEILING_DAY);
  if (emergency) ceiling.material.color.lerp(tmpC.set('#a86a66'), 0.2 + 0.25 * pulse);
  LIGHT_PANELS.forEach((p, i) => {
    let mat = PANEL_MAT.on;
    if (emergency && p.emergency) mat = PANEL_MAT.red;
    else if (w >= 4 && p.flicky && state !== 'title') {
      const f = Math.sin(time * 23 + p.phase) * Math.sin(time * 7.3 + p.phase * 2) + Math.sin(time * 0.6 + p.phase) * 0.6;
      if (f < -0.35) mat = PANEL_MAT.off;
    }
    if (p.mat === mat && mat !== PANEL_MAT.red) return;  // the red ones pulse
    p.mat = mat;
    lightPanels.setColorAt(i, mat.color);
    lightPanels.instanceColor.needsUpdate = true;
  });
}

let slowT = 0, frameAvg = 1 / 60, resTrial = 0, resDone = false;
function adaptResolution(dt) {
  if (dt > 0.25 || state !== 'play') { slowT = 0; return; }  // a hitch or a background tab, not a slow GPU
  frameAvg += (dt - frameAvg) * 0.05;
  slowT = frameAvg > 1 / 45 ? slowT + dt : 0;
  if (slowT < 2 || resDone) return;
  slowT = 0;
  if (resTrial && frameAvg > resTrial * 0.93) {  // the last step gained nothing, so it's the CPU: undo it and stop
    resScale = Math.min(1, resScale / 0.85);
    resDone = true;
  } else if (resScale <= 0.6) return;
  else {
    resTrial = frameAvg;
    resScale = Math.max(0.6, resScale * 0.85);
  }
  applyResolution();
}

function render() {
  if (lightingStale) bakeLighting();
  render.n = (render.n || 0) + 1;
  if (!LOW || render.n % 2) panelLight.shadow.needsUpdate = true;
  syncScene();
  const nowT = performance.now() / 1000;
  updateMood(Math.min(0.25, nowT - (render.last || nowT)));
  render.last = nowT;
  if (bus) sfx.setBus(bus.position.x, -FLOOR_DROP + 30, bus.position.z);
  sfx.setIntensity(state === 'play' ? Math.min(1, (enemies.length + telegraphs.length * 0.5) / 18) + (enemies.some((e) => ENEMY_TYPES[e.type].boss) ? 0.4 : 0) : state === 'perk' ? 0.1 : 0);
  if (player) sfx.listen(player.x, player.y, player.yaw);
  // The bus loops along the north street in real time, whatever the game state.
  for (const h of TYPING) h.m.position.y = h.y + Math.max(0, Math.sin(nowT * 14 + h.phase)) * 0.7;
  if (bus) bus.position.x = BUS_X0 + ((performance.now() / 1000) * 70) % (BUS_X1 - BUS_X0);
  renderer.render(scene, camera);
  drawPopups();
  // The map and the HUD's text needn't keep up with every frame.
  if (nowT - (render.mapAt || 0) > 0.09 || debug) { render.mapAt = nowT; drawMinimap(); }
  if (nowT - (render.hudAt || 0) > 0.045) { render.hudAt = nowT; drawHUD(); }
}

// ---------- Main loop (fixed timestep) ----------
const STEP = 1 / 60;
let last = performance.now(), acc = 0;
function frame(now) {
  adaptResolution((now - last) / 1000);
  acc += Math.min(0.1, (now - last) / 1000);
  last = now;
  while (acc >= STEP) {
    if (state === 'play') update(STEP);
    else time += STEP;
    acc -= STEP;
  }
  render();
  requestAnimationFrame(frame);
}
// Wait for the models behind the loading screen, then get the shaders compiled before showing anything. Neither step
// can hold the game up for good: missing models have stand-ins, and shaders compile on first use anyway.
(async () => {
  const atMost = (ms, p) => Promise.race([p, new Promise((r) => { setTimeout(r, ms); })]).catch((err) => console.warn(err));
  const painted = () => new Promise((r) => { setTimeout(r, 50); });
  await atMost(20000, Promise.all([charsLoaded, furnitureLoaded, ...gunsLoaded]));
  showProgress(0.88, 'Switching the lights on…');
  await painted();
  await atMost(15000, renderer.compileAsync(scene, camera));
  showProgress(0.96);
  await painted();
  render();
  showProgress(1);
  booted = true;
  splash.classList.add('done');
  setTimeout(() => splash.remove(), 600);
  last = performance.now();
  requestAnimationFrame(frame);
})();

// Exposed for debugging from the console.
window.officeSiege = { get drawInfo() { return { ...renderer.info.render, low: LOW, resScale, ms: +(frameAvg * 1000).toFixed(1), furniture: Object.fromEntries(Object.entries(FURNITURE).map(([k, f]) => [k, f.standIns.parent ? 'boxes' : f.spots.length])) }; }, get mood() { return { night: mood.night, shade: streetShade, mats: streetMats && streetMats.length, bg: scene.background.getHexString() }; }, get perkChoices() { return perkChoices; }, setWave: (w) => { wave = w; }, spawn: (t, x, y) => spawnEnemy(t, x, y), get corpses() { return corpses; }, get wave() { return wave; }, set wave(v) { wave = v; }, startWave: () => startWave(), get state() { return state; }, get player() { return player; }, get enemies() { return enemies; }, kill: (i = 0, head = false) => killEnemy(i, { vx: Math.cos(player.yaw) * BULLET.speed, vy: Math.sin(player.yaw) * BULLET.speed, head }) };
