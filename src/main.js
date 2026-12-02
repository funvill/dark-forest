// The screen: drawing, touch, and the turn loop. The player is ship 0.
// Everything shown in normal play comes from the player's Memory. Only the
// "Show all" switch and the end-of-game replay read the true game state.

import { SIZES, createGame, setupView, startHexes, place, initialView, step, actionCost, zoneOf, blastHexes } from './rules.js';
import { Bot, pickStart } from './bot.js';
import { Memory } from './memory.js';
import { encodeGame, rebuildGame } from './code.js';
import { VERSION, BUILD } from './version.js';
import { key, unkey, dist, neighbors, boardHexes, onBoard, makeRng } from './hex.js';

const $ = (id) => document.getElementById(id);
$('ver').innerHTML = `Dark Forest v${VERSION} · ${BUILD} · <u>About</u>`;
const canvas = $('c');
const ctx = canvas.getContext('2d');
const SQ3 = Math.sqrt(3);
const TAU = Math.PI * 2;
const SHIP_COLORS = ['#4fd8ff', '#ff9b3d', '#e96bff', '#7ce38b', '#ffd76a', '#ff6b81'];
const SHIP_NAMES = ['You', 'Orange', 'Pink', 'Green', 'Yellow', 'Red'];
const CLUE = {
  feed: { color: '255,196,64', letter: 'F', did: 'fed' },
  fire: { color: '255,90,80', letter: 'G', did: 'fired the Big Gun' },
  blast: { color: '255,90,80', letter: 'B', did: '' },
  jump: { color: '225,232,245', letter: 'J', did: 'jumped' },
  trail: { color: '186,160,255', letter: 'T', did: '' },
};
const ZONE_MAX_AGE = 4;
const MOVE_MS = 240; // how long a turn's animation takes
const REPLAY_STEP_MS = 1300; // one turn of the replay at normal speed
const REPLAY_SPEEDS = [1, 2, 4, 0.5];
const REPLAY_HOLD_MS = 3500;

let G = null;
let geo = { size: 20, cx: 0, cy: 0, w: 0, h: 0, k: 1 }; // k: screen pixels per layout pixel, above 1 when the page is enlarged to fit a phone
let showAll = false;
let hover = null;
let fx = []; // short-lived effects: bursts, beams, blasts, sparks
const backdrop = Array.from({ length: 70 }, (_, i) => {
  const r = makeRng(i + 1);
  return { x: r(), y: r(), s: 0.4 + r() * 1.1, p: r() * TAU };
});

// What the board is drawn from: what you know now, or what you knew on the
// turn you are looking back at.
const seen = () => (G.review ? G.review.mem : G.mem);

// A short name for a hex, so a message can say where something happened.
const tileName = (h, R) => String.fromCharCode(65 + h.q + R) + (h.r + R + 1);

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`;

function savedSize() {
  try {
    const n = Number(localStorage.getItem('darkforest.size'));
    return SIZES[n] ? n : 0;
  } catch {
    return 0;
  }
}

// `size` picks a board from SIZES. Left out, the last one chosen is used again.
function newGame(size) {
  if (!SIZES[size]) size = G ? G.size : savedSize();
  try {
    localStorage.setItem('darkforest.size', size);
  } catch { /* storage unavailable: the choice just won't be remembered */ }
  const seed = (Date.now() % 1e9) | 0;
  const state = createGame(seed, SIZES[size].ships, SIZES[size].rules);
  G = {
    state,
    seed,
    size,
    placing: true, // before turn 1: everyone secretly picks a starting hex
    starts: new Set(startHexes(state.rules, state.stars).map(key)),
    mem: null,
    bots: [],
    selected: null,
    log: ['Choose a map size, then where to start: tap one of the highlighted hexes and confirm. The bots are choosing too.'],
    over: false,
    turnAt: 0, // when the current turn's animation started
    from: null, // where the player's ship is sliding from
    fresh: new Set(), // clues that arrived this turn
    replay: null,
    viewing: false, // 'saved' or 'shared' while watching a finished game
    review: null, // { turn, mem } while looking back at an earlier turn of this game
    obsLog: [], // everything you were told, turn by turn, so any turn can be shown again
    toasts: [], // what other ships have given away, newest first
  };
  fx = [];
  hover = null;
  if (location.hash) history.replaceState(null, '', location.pathname + location.search);
  $('replay').innerHTML = '';
  renderToasts();
  closeSheet();
  resize();
  refresh();
}

// Watch a finished game again, from its code.
function viewGame(code, how) {
  let built;
  try {
    built = rebuildGame(code);
  } catch (e) {
    G.log = [e.message, ...G.log];
    refresh();
    return;
  }
  G = {
    state: built.state, seed: built.state.seed, size: built.size, code,
    viewing: how, placing: false, starts: new Set(), mem: null, bots: [], selected: null, log: [],
    over: false, turnAt: 0, from: null, fresh: new Set(), replay: null, review: null, obsLog: [], toasts: [],
  };
  fx = [];
  hover = null;
  renderToasts();
  resize();
  finish();
  refresh();
}

function begin(h) {
  const { state, seed } = G;
  place(state, [h, ...state.ships.slice(1).map((s) => pickStart(setupView(state), makeRng(seed + s.id * 57)))]);
  G.view0 = initialView(state, 0);
  G.mem = new Memory(G.view0);
  G.bots = state.ships.slice(1).map((s) => new Bot(initialView(state, s.id), makeRng(seed + s.id * 101)));
  G.placing = false;
  G.selected = null;
  G.log = ['You are the blue ship. Feed on stars to live. Everything loud gives you away.'];
  burst(h, '79,216,255');
  refresh();
  resize(); // the size buttons have gone, so the board has more room
}

// ---------- geometry ----------

// Some phone browsers lay the page out as if the screen were a desktop
// monitor about 980 pixels wide ("desktop site" mode, and some in-app
// browsers), which leaves this game as a small strip down the middle. When
// the page is far wider than a phone and the screen is tall and touch-only,
// lay the game out at a phone's width and enlarge it to fill the screen.
const PHONE_WIDTH = 412;
function fit() {
  const w = window.innerWidth;
  const h = window.innerHeight;
  const forced = new URLSearchParams(location.search).has('fit'); // for testing on a desktop
  const touch = window.matchMedia('(pointer: coarse)').matches;
  const tooWide = w > 1.3 * (window.screen.width || w) || w >= 900;
  const on = forced || (touch && tooWide && h > w * 1.6);
  const scale = on ? w / PHONE_WIDTH : 1;
  const b = document.body.style;
  b.width = on ? PHONE_WIDTH + 'px' : '';
  b.maxWidth = on ? 'none' : '';
  b.height = on ? h / scale + 'px' : '';
  b.margin = on ? '0' : '';
  b.transformOrigin = '0 0';
  b.transform = on ? `scale(${scale})` : '';
}

function resize() {
  const box = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.round(box.width * dpr);
  canvas.height = Math.round(box.height * dpr);
  ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  const R = G.state.rules.BOARD_RADIUS;
  geo.size = Math.min(box.width / (3 * R + 2.3), box.height / (SQ3 * (2 * R + 1.2)));
  geo.cx = box.width / 2;
  geo.cy = box.height / 2;
  geo.w = box.width;
  geo.h = box.height;
  geo.k = canvas.offsetWidth ? box.width / canvas.offsetWidth : 1;
}

const center = (h) => ({
  x: geo.cx + geo.size * 1.5 * h.q,
  y: geo.cy + geo.size * SQ3 * (h.r + h.q / 2),
});
const between = (a, b, t) => {
  const A = center(a);
  const B = center(b);
  return { x: A.x + (B.x - A.x) * t, y: A.y + (B.y - A.y) * t };
};

function hexAt(x, y) {
  const px = (x - geo.cx) / geo.size;
  const py = (y - geo.cy) / geo.size;
  const fq = (2 / 3) * px;
  const fr = (SQ3 / 3) * py - px / 3;
  const fs = -fq - fr;
  let q = Math.round(fq);
  let r = Math.round(fr);
  const s = Math.round(fs);
  const dq = Math.abs(q - fq);
  const dr = Math.abs(r - fr);
  const ds = Math.abs(s - fs);
  if (dq > dr && dq > ds) q = -r - s;
  else if (dr > ds) r = -q - s;
  return { q, r };
}

function hexPath(h, scale = 1) {
  const c = center(h);
  ctx.beginPath();
  for (let i = 0; i < 6; i++) {
    const a = (Math.PI / 3) * i;
    const x = c.x + geo.size * scale * Math.cos(a);
    const y = c.y + geo.size * scale * Math.sin(a);
    if (i) ctx.lineTo(x, y);
    else ctx.moveTo(x, y);
  }
  ctx.closePath();
}

// ---------- effects ----------

function addFx(type, props, dur, delay = 0) {
  fx.push({ type, dur, t0: performance.now() + delay, ...props });
}

function burst(h, color, delay = 0) {
  addFx('burst', { h, color }, 700, delay);
}

// Flying pieces of what used to be there.
function debris(h, n, delay) {
  const c = center(h);
  for (let i = 0; i < n; i++) {
    const a = Math.random() * TAU;
    const v = 30 + Math.random() * 150;
    addFx('spark', {
      x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, g: 0, size: 2 + Math.random() * 3,
      color: ['#ffb347', '#ff5a2a', '#2a1410', '#ffe2a8', '#7a2a18'][i % 5],
    }, 500 + Math.random() * 800, delay);
  }
}

// A blast tearing through its hexes, the target first.
function ruin(blast, delay = 0, shake = true) {
  blast.forEach((h, i) => {
    const at = delay + i * 110;
    addFx('blast', { h, big: i === 0 }, i === 0 ? 1400 : 950, at);
    addFx('shock', { h, big: i === 0 }, 750, at);
    debris(h, i === 0 ? 30 : 12, at);
  });
  if (shake) addFx('shake', { power: 8 }, 500, delay);
}

function shot(from, blast, color, delay = 0, shake = true) {
  addFx('beam', { from, to: blast[blast.length - 1], color }, 380, delay);
  ruin(blast, delay + 170, shake);
}

function confetti(h) {
  const c = center(h);
  for (let i = 0; i < 90; i++) {
    const a = Math.random() * TAU;
    const v = 60 + Math.random() * 260;
    addFx('spark', {
      x: c.x, y: c.y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 80,
      color: ['#ffd76a', '#4fd8ff', '#ffffff', '#ff9b3d'][i % 4],
    }, 1400 + Math.random() * 900, Math.random() * 500);
  }
}

function drawFx(now) {
  fx = fx.filter((e) => now < e.t0 + e.dur);
  for (const e of fx) {
    const t = (now - e.t0) / e.dur;
    if (t < 0) continue;
    if (e.type === 'burst') {
      const c = center(e.h);
      ctx.strokeStyle = `rgba(${e.color},${1 - t})`;
      ctx.lineWidth = 3 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, geo.size * (0.3 + ease(t) * 1.3), 0, TAU);
      ctx.stroke();
    } else if (e.type === 'beam') {
      const a = center(e.from);
      const b = between(e.from, e.to, ease(t * 1.6));
      ctx.strokeStyle = e.color;
      ctx.globalAlpha = 1 - t;
      ctx.lineWidth = 3;
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.globalAlpha = 1;
    } else if (e.type === 'blast') {
      // A fireball that burns out into black smoke.
      const c = center(e.h);
      const rad = Math.max(1, geo.size * (e.big ? 1.5 : 1.05) * ease(t * 2.4));
      ctx.globalCompositeOperation = 'lighter';
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, rad);
      const a = Math.pow(1 - t, 1.5);
      g.addColorStop(0, `rgba(255,250,225,${a})`);
      g.addColorStop(0.3, `rgba(255,170,60,${0.9 * a})`);
      g.addColorStop(0.65, `rgba(230,50,20,${0.6 * a})`);
      g.addColorStop(1, 'rgba(120,10,0,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, rad, 0, TAU);
      ctx.fill();
      ctx.globalCompositeOperation = 'source-over';
      if (t > 0.2) {
        const st = (t - 0.2) / 0.8;
        const sr = Math.max(1, geo.size * (0.5 + st * (e.big ? 1.2 : 0.8)));
        const smoke = ctx.createRadialGradient(c.x, c.y - st * geo.size * 0.3, 0, c.x, c.y - st * geo.size * 0.3, sr);
        smoke.addColorStop(0, `rgba(8,4,4,${0.75 * Math.sin(st * Math.PI)})`);
        smoke.addColorStop(1, 'rgba(8,4,4,0)');
        ctx.fillStyle = smoke;
        ctx.beginPath();
        ctx.arc(c.x, c.y - st * geo.size * 0.3, sr, 0, TAU);
        ctx.fill();
      }
    } else if (e.type === 'shock') {
      const c = center(e.h);
      ctx.strokeStyle = `rgba(255,205,160,${0.8 * (1 - t)})`;
      ctx.lineWidth = 5 * (1 - t) + 0.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, geo.size * (0.4 + ease(t) * (e.big ? 3.2 : 1.8)), 0, TAU);
      ctx.stroke();
    } else if (e.type === 'spark') {
      const s = (now - e.t0) / 1000;
      ctx.fillStyle = e.color;
      ctx.globalAlpha = 1 - t;
      const size = e.size || 3;
      ctx.fillRect(e.x + e.vx * s, e.y + e.vy * s + (e.g ?? 160) * s * s, size, size);
      ctx.globalAlpha = 1;
    } else if (e.type === 'flash') {
      ctx.fillStyle = `rgba(255,60,40,${0.22 * (1 - t)})`;
      ctx.fillRect(0, 0, geo.w, geo.h);
    }
  }
}

// ---------- drawing ----------

function drawBackdrop(now) {
  for (const d of backdrop) {
    ctx.fillStyle = `rgba(190,210,255,${0.12 + 0.1 * Math.sin(now / 1400 + d.p)})`;
    ctx.fillRect(d.x * geo.w, d.y * geo.h, d.s, d.s);
  }
}

// A hex the Big Gun was aimed at. It is gone: a hole with fire still in it.
function drawRuin(h, now) {
  const c = center(h);
  const size = geo.size;
  const r = makeRng((h.q * 92821) ^ (h.r * 68917) ^ 0x51ed);
  const phase = r() * TAU;
  hexPath(h, 1);
  const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, size);
  g.addColorStop(0, '#000');
  g.addColorStop(0.65, '#090303');
  g.addColorStop(1, '#3a0f08');
  ctx.fillStyle = g;
  ctx.fill();
  ctx.save();
  hexPath(h, 1);
  ctx.clip();

  // The fire at the bottom of the hole, breathing and wandering.
  const breathe = 0.5 + 0.5 * Math.sin(now / 420 + phase);
  const hx = c.x + Math.sin(now / 1300 + phase) * size * 0.18;
  const hy = c.y + Math.cos(now / 1700 + phase * 2) * size * 0.18;
  ctx.globalCompositeOperation = 'lighter';
  const heart = ctx.createRadialGradient(hx, hy, 0, hx, hy, size * (0.45 + 0.25 * breathe));
  heart.addColorStop(0, `rgba(255,150,50,${0.35 + 0.35 * breathe})`);
  heart.addColorStop(0.5, `rgba(220,50,15,${0.18 + 0.15 * breathe})`);
  heart.addColorStop(1, 'rgba(120,10,0,0)');
  ctx.fillStyle = heart;
  ctx.fillRect(c.x - size, c.y - size, size * 2, size * 2);
  ctx.globalCompositeOperation = 'source-over';

  // Molten cracks running out from the middle. Each one pulses on its own,
  // and a bright bead of fire runs along it.
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  const cracks = 5 + r.int(3);
  for (let i = 0; i < cracks; i++) {
    let a = (i / cracks) * TAU + r() * 0.7;
    let x = c.x + (r() - 0.5) * size * 0.2;
    let y = c.y + (r() - 0.5) * size * 0.2;
    const points = [[x, y]];
    const parts = 3 + r.int(2);
    for (let j = 0; j < parts; j++) {
      a += (r() - 0.5) * 1.2 + Math.sin(now / 900 + i + j) * 0.05; // the cracks shift a little
      const len = size * (0.22 + r() * 0.2);
      x += Math.cos(a) * len;
      y += Math.sin(a) * len;
      points.push([x, y]);
    }
    const glow = 0.4 + 0.45 * (0.5 + 0.5 * Math.sin(now / (380 + r() * 400) + r() * TAU));
    ctx.beginPath();
    points.forEach(([px, py], n) => (n ? ctx.lineTo(px, py) : ctx.moveTo(px, py)));
    ctx.strokeStyle = `rgba(255,${70 + r.int(70)},20,${glow})`;
    ctx.lineWidth = Math.max(1.5, size * (0.07 + 0.04 * glow));
    ctx.stroke();
    ctx.strokeStyle = `rgba(255,235,180,${glow * 0.8})`;
    ctx.lineWidth = Math.max(0.6, size * 0.03);
    ctx.stroke();
    const along = ((now / (900 + r() * 900) + r()) % 1) * (points.length - 1);
    const n = Math.min(points.length - 2, Math.floor(along));
    const f = along - n;
    const bx = points[n][0] + (points[n + 1][0] - points[n][0]) * f;
    const by = points[n][1] + (points[n + 1][1] - points[n][1]) * f;
    ctx.fillStyle = `rgba(255,245,200,${0.9 * (1 - along / (points.length - 1))})`;
    ctx.beginPath();
    ctx.arc(bx, by, Math.max(1.2, size * 0.06), 0, TAU);
    ctx.fill();
  }

  // Broken slabs of what was here, tumbling slowly round the hole.
  for (let i = 0; i < 5; i++) {
    const turnRate = (r() - 0.5) * 2;
    const a = r() * TAU + (now / 5200) * (i % 2 ? 1 : -1);
    const d = size * (0.3 + r() * 0.4) + Math.sin(now / 1100 + r() * TAU) * size * 0.06;
    const x = c.x + Math.cos(a) * d;
    const y = c.y + Math.sin(a) * d;
    const w = size * (0.09 + r() * 0.1);
    const spin = r() * TAU + (now / 1400) * turnRate;
    ctx.fillStyle = '#1c1210';
    ctx.strokeStyle = 'rgba(255,90,30,0.35)';
    ctx.lineWidth = 0.8;
    ctx.beginPath();
    for (let k = 0; k < 4; k++) {
      const pa = spin + (k / 4) * TAU;
      const pr = w * (0.7 + r() * 0.6);
      if (k) ctx.lineTo(x + Math.cos(pa) * pr, y + Math.sin(pa) * pr);
      else ctx.moveTo(x + Math.cos(pa) * pr, y + Math.sin(pa) * pr);
    }
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  }

  // Embers rising out of it.
  for (let i = 0; i < 14; i++) {
    const x0 = c.x + (r() - 0.5) * size * 1.4;
    const speed = 22 + r() * 30;
    const life = ((now / 1000) * speed + r() * 100) % (size * 1.6);
    const sway = Math.sin(now / 300 + r() * TAU) * size * 0.07;
    const fade = 1 - life / (size * 1.6);
    ctx.fillStyle = `rgba(255,${140 + r.int(90)},60,${0.85 * fade})`;
    const dot = 1 + r() * 1.6;
    ctx.fillRect(x0 + sway, c.y + size * 0.75 - life, dot, dot);
  }

  // Now and then the whole hole flares.
  const flare = Math.max(0, Math.sin(now / 170 + phase * 5) * Math.sin(now / 1900 + phase) - 0.82) * 4;
  if (flare > 0) {
    ctx.fillStyle = `rgba(255,170,80,${Math.min(0.4, flare)})`;
    ctx.fillRect(c.x - size, c.y - size, size * 2, size * 2);
  }
  ctx.restore();

  // A rim of fire crawling round the edge.
  hexPath(h, 1);
  ctx.strokeStyle = `rgba(255,80,30,${0.35 + 0.25 * breathe})`;
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.setLineDash([size * 0.35, size * 0.5]);
  ctx.lineDashOffset = -now / 45;
  ctx.strokeStyle = `rgba(255,210,120,${0.5 + 0.3 * breathe})`;
  ctx.lineWidth = 2.2;
  ctx.stroke();
  ctx.setLineDash([]);
  ctx.lineDashOffset = 0;
}

// A hex a blast went through. Still there, but it will not heal.
function drawBurn(h) {
  const c = center(h);
  const size = geo.size;
  const r = makeRng((h.q * 31337) ^ (h.r * 7919) ^ 0xb00);
  hexPath(h, 0.96);
  ctx.fillStyle = '#1b0f10';
  ctx.fill();
  ctx.strokeStyle = '#3a1c18';
  ctx.lineWidth = 1;
  ctx.stroke();
  ctx.save();
  hexPath(h, 0.96);
  ctx.clip();
  for (let i = 0; i < 5; i++) {
    const a = r() * TAU;
    const d = r() * size * 0.6;
    const soot = ctx.createRadialGradient(c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, 0, c.x + Math.cos(a) * d, c.y + Math.sin(a) * d, size * 0.45);
    soot.addColorStop(0, 'rgba(0,0,0,0.5)');
    soot.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = soot;
    ctx.fillRect(c.x - size, c.y - size, size * 2, size * 2);
  }
  ctx.lineCap = 'round';
  for (let i = 0; i < 3; i++) {
    let a = r() * TAU;
    let x = c.x + (r() - 0.5) * size;
    let y = c.y + (r() - 0.5) * size;
    ctx.beginPath();
    ctx.moveTo(x, y);
    for (let j = 0; j < 3; j++) {
      a += (r() - 0.5) * 1.4;
      x += Math.cos(a) * size * 0.25;
      y += Math.sin(a) * size * 0.25;
      ctx.lineTo(x, y);
    }
    ctx.strokeStyle = 'rgba(190,70,35,0.45)';
    ctx.lineWidth = 1.2;
    ctx.stroke();
  }
  ctx.restore();
}

function drawBoard(scorched, burnt, now) {
  for (const h of boardHexes(G.state.rules.BOARD_RADIUS)) {
    const k = key(h);
    if (scorched.has(k)) continue;
    if (burnt.has(k)) {
      drawBurn(h);
      continue;
    }
    hexPath(h, 0.96);
    ctx.fillStyle = '#0d1522';
    ctx.fill();
    ctx.strokeStyle = '#1b283a';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
  for (const k of scorched) drawRuin(unkey(k), now);
}

function drawStars(stars, now, wrecks) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [k, energy] of stars) {
    const h = unkey(k);
    const c = center(h);
    const twinkle = 1 + 0.05 * Math.sin(now / 500 + h.q * 1.7 + h.r * 2.3);
    const rad = geo.size * (0.26 + energy * 0.028) * twinkle;
    const wreck = wrecks && wrecks.has(k);
    const color = wreck ? '196,204,216' : energy >= 10 ? '159,196,255' : energy >= 7 ? '255,226,122' : '255,154,106';
    const glow = ctx.createRadialGradient(c.x, c.y, rad * 0.5, c.x, c.y, rad * 2.1);
    glow.addColorStop(0, `rgba(${color},0.35)`);
    glow.addColorStop(1, `rgba(${color},0)`);
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(c.x, c.y, rad * 2.1, 0, TAU);
    ctx.fill();
    ctx.fillStyle = `rgb(${color})`;
    ctx.beginPath();
    ctx.arc(c.x, c.y, rad, 0, TAU);
    ctx.fill();
    ctx.fillStyle = '#10151f';
    ctx.font = `600 ${Math.round(geo.size * 0.5)}px system-ui`;
    ctx.fillText(energy, c.x, c.y + 1);
    if (wreck) {
      // A wreck: the remains of a ship, drawn with a broken ring.
      ctx.strokeStyle = `rgb(${color})`;
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 3]);
      ctx.beginPath();
      ctx.arc(c.x, c.y, rad * 1.45, 0, TAU);
      ctx.stroke();
      ctx.setLineDash([]);
    }
  }
}

// A ship is a dart: a sharp nose at the front, swept wings, a notch at the
// back. `angle` is where the nose points.
function drawShip(c, color, alive = true, alpha = 1, angle = -Math.PI / 2) {
  const rad = geo.size * 0.5;
  ctx.globalAlpha = alpha;
  if (alive) {
    ctx.save();
    ctx.translate(c.x, c.y);
    ctx.rotate(angle);
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(rad, 0); // the nose
    ctx.lineTo(-rad * 0.72, rad * 0.68);
    ctx.lineTo(-rad * 0.3, 0); // the notch
    ctx.lineTo(-rad * 0.72, -rad * 0.68);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#06101a';
    ctx.lineWidth = 2;
    ctx.stroke();
    // A dark spine from the notch to a bright point at the nose, so the front reads at a glance.
    ctx.strokeStyle = 'rgba(6,16,26,0.55)';
    ctx.lineWidth = Math.max(1, rad * 0.1);
    ctx.beginPath();
    ctx.moveTo(-rad * 0.3, 0);
    ctx.lineTo(rad * 0.45, 0);
    ctx.stroke();
    ctx.fillStyle = '#fff';
    ctx.beginPath();
    ctx.arc(rad * 0.58, 0, Math.max(1.2, rad * 0.11), 0, TAU);
    ctx.fill();
    ctx.restore();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(c.x - rad * 0.6, c.y - rad * 0.6);
    ctx.lineTo(c.x + rad * 0.6, c.y + rad * 0.6);
    ctx.moveTo(c.x + rad * 0.6, c.y - rad * 0.6);
    ctx.lineTo(c.x - rad * 0.6, c.y + rad * 0.6);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

const angleTo = (from, to) => {
  const a = center(from);
  const b = center(to);
  return Math.atan2(b.y - a.y, b.x - a.x);
};

// Where ship `i` was pointing at the end of `turn`: the way it last moved or
// jumped, or at what it last fired on. Feeding does not turn it. Before any
// of those, it points at the middle of the board.
function facingAt(i, turn) {
  const { state } = G;
  for (let n = Math.min(turn, state.history.length); n >= 1; n--) {
    const a = state.history[n - 1].actions[i];
    if (!a) continue;
    if (a.type === 'fire') return angleTo(state.history[n - 1].positions[i], a);
    if (a.type === 'move' || a.type === 'jump') {
      const from = n === 1 ? state.ships[i].path[0] : state.history[n - 2].positions[i];
      return angleTo(from, state.history[n - 1].positions[i]);
    }
  }
  return angleTo(state.ships[i].path[0], { q: 0, r: 0 });
}

// Turn from one angle to another the short way round.
const turnToward = (from, to, t) => {
  const d = ((to - from + Math.PI * 3) % TAU) - Math.PI;
  return from + d * t;
};

function label(text) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = `600 ${Math.round(13 * geo.k)}px system-ui`;
  ctx.fillStyle = '#9fb0c8';
  ctx.fillText(text, 12 * geo.k, 8 * geo.k);
}

function drawPlacing(now) {
  const { state } = G;
  drawBoard(new Set(), new Set(), now);
  const pulse = 0.35 + 0.2 * Math.sin(now / 350);
  for (const k of G.starts) {
    hexPath(unkey(k), 0.9);
    ctx.fillStyle = `rgba(79,216,255,${0.1 + pulse * 0.25})`;
    ctx.fill();
    ctx.strokeStyle = `rgba(79,216,255,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  drawStars(state.stars, now, null);
  if (G.selected) {
    hexPath(G.selected, 0.96);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
    if (G.starts.has(key(G.selected))) drawShip(center(G.selected), SHIP_COLORS[0], true, 0.85, angleTo(G.selected, { q: 0, r: 0 }));
  }
  if (hover && (!G.selected || key(G.selected) !== key(hover))) {
    hexPath(hover, 0.96);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  label('Choose your starting hex');
}

function drawPlay(now) {
  const { state } = G;
  if (G.review) tickReview(now);
  const mem = seen();
  const rules = state.rules;
  const R = rules.BOARD_RADIUS;
  const all = showAll && !G.review; // looking back shows only what you knew
  const t = G.review ? 1 : ease((now - G.turnAt) / MOVE_MS); // progress of this turn's animation
  const slow = G.review ? 1 : ease((now - G.turnAt) / 700);

  const scorched = all ? state.scorched : mem.scorched;
  drawBoard(scorched, all ? state.burnt : mem.burnt, now);

  // Zones: where the ship behind each clue could be by now.
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE || clue.type === 'blast') continue;
    const base = 0.26 - age * 0.045;
    const before = new Set(zoneOf(rules, clue, mem.turn - 1).map(key));
    for (const h of zoneOf(rules, clue, mem.turn)) {
      if (scorched.has(key(h))) continue;
      // The newest edge of a zone fades in, so you see it grow.
      const edge = !before.has(key(h)) && age > 0;
      ctx.fillStyle = `rgba(${CLUE[clue.type].color},${edge ? base * slow : base})`;
      hexPath(h, 0.96);
      ctx.fill();
    }
  }

  // Show all: each bot's idea of where the other ships are.
  if (all) {
    G.bots.forEach((bot, i) => {
      if (!state.ships[i + 1].alive) return;
      ctx.fillStyle = SHIP_COLORS[i + 1];
      ctx.globalAlpha = 0.55;
      bot.tracks.forEach((track, n) => {
        for (const k of track) {
          const c = center(unkey(k));
          ctx.beginPath();
          const spot = (i / G.bots.length) * TAU + n * 0.5; // each bot's dots sit at their own place in the hex
          ctx.arc(c.x + Math.cos(spot) * geo.size * 0.42, c.y + Math.sin(spot) * geo.size * 0.42, geo.size * 0.07, 0, TAU);
          ctx.fill();
        }
      });
      ctx.globalAlpha = 1;
    });
  }

  drawStars(all ? state.stars : mem.stars, now, all ? state.wrecks : mem.wrecks);

  // Stars on their way back, with the turns left.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  for (const [k, due] of all ? state.regrow : mem.regrow) {
    const c = center(unkey(k));
    ctx.strokeStyle = 'rgba(255,226,122,0.45)';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([3, 4]);
    ctx.beginPath();
    ctx.arc(c.x, c.y, geo.size * 0.34, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
    ctx.fillStyle = 'rgba(255,226,122,0.6)';
    ctx.font = `600 ${Math.round(geo.size * 0.4)}px system-ui`;
    ctx.fillText(Math.max(1, due - mem.turn), c.x, c.y + 1);
  }

  // Your own rings, spreading the news of what you did.
  for (const loud of mem.ownLoud) {
    const age = mem.turn - loud.turn;
    const rad = rules.RING_SPEED * (age - 1 + slow);
    const alpha = 0.5;
    if (rad > 2 * R + 1) continue;
    const c = center(loud);
    ctx.strokeStyle = `rgba(79,216,255,${alpha})`;
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.lineDashOffset = -now / 60;
    ctx.beginPath();
    ctx.arc(c.x, c.y, Math.max(rad, 0.45) * SQ3 * geo.size, 0, TAU);
    ctx.stroke();
    ctx.setLineDash([]);
  }

  // Clue markers: what happened, and how many turns ago.
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const stacked = new Map(); // how many markers each hex already has
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE) continue;
    const c = center(clue);
    const style = CLUE[clue.type];
    const pop = !G.review && G.fresh.has(clue) ? 1 + 0.5 * (1 - slow) : 1;
    // Several things can have happened on one hex: each label takes the next
    // place round the hex, starting at the top, so they never sit on each other.
    const nth = stacked.get(key(clue)) || 0;
    stacked.set(key(clue), nth + 1);
    const turnBy = -Math.PI / 2 + nth * (Math.PI / 3);
    ctx.strokeStyle = `rgb(${style.color})`;
    ctx.lineWidth = 2;
    hexPath(clue, 0.8 * pop);
    ctx.stroke();
    ctx.fillStyle = `rgb(${style.color})`;
    ctx.font = `700 ${Math.round(geo.size * 0.5)}px system-ui`;
    ctx.fillText(style.letter + age, c.x + Math.cos(turnBy) * geo.size * 0.52, c.y + Math.sin(turnBy) * geo.size * 0.52);
  }

  // Where you can step, and what the selected hex would do.
  const me = G.review ? mem.me : state.ships[0];
  const pulse = 0.22 + 0.1 * Math.sin(now / 350);
  for (const n of G.review ? [] : neighbors(me, R)) {
    if (scorched.has(key(n))) continue;
    hexPath(n, 0.9);
    ctx.strokeStyle = `rgba(79,216,255,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  const sel = G.selected;
  if (sel) {
    const d = dist(me, sel);
    if (d >= 1 && d <= rules.GUN_RANGE) {
      // What a shot here would destroy: the target, then the hexes behind it.
      blastHexes(rules, me, sel).forEach((h, i) => {
        hexPath(h, 0.9);
        ctx.fillStyle = `rgba(255,70,50,${i ? 0.12 : 0.28})`;
        ctx.fill();
        ctx.strokeStyle = 'rgba(255,90,80,0.8)';
        ctx.lineWidth = i ? 1.5 : 2.5;
        ctx.stroke();
      });
    }
    hexPath(sel, 0.96);
    ctx.strokeStyle = '#fff';
    ctx.lineWidth = 2.5;
    ctx.stroke();
  }
  if (hover && (!sel || key(sel) !== key(hover))) {
    hexPath(hover, 0.96);
    ctx.strokeStyle = 'rgba(255,255,255,0.35)';
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }

  if (G.review) {
    // Drawn like the replay at the end of a game: your path, your shots,
    // your ship sliding along. The other ships stay hidden.
    const r = G.review;
    drawPath(0, r.turn, r.p);
    for (let n = 1; n <= r.turn; n++) {
      const did = state.history[n - 1].actions[0];
      if (did && did.type === 'fire') drawShotLine(positionAt(0, n), did, SHIP_COLORS[0]);
    }
    const facing = turnToward(facingAt(0, r.turn - 1), facingAt(0, r.turn), Math.min(1, r.p * 2));
    drawShip(between(positionAt(0, r.turn - 1), positionAt(0, r.turn), r.p), SHIP_COLORS[0], true, 1, facing);
    label(`Replay · turn ${r.turn} of ${state.turn}${r.playing ? '' : ' · paused'}`);
    return;
  }
  state.ships.forEach((ship, i) => {
    const facing = turnToward(facingAt(i, state.turn - 1), facingAt(i, state.turn), t);
    if (i === 0) drawShip(G.from ? between(G.from, ship, t) : center(ship), SHIP_COLORS[0], true, 1, facing);
    else if (all) drawShip(center(ship), SHIP_COLORS[i], ship.alive, 1, facing);
  });
}

// ---------- the end-of-game replay ----------

function buildReplay() {
  const { state } = G;
  const stars = new Map(state.initialStars);
  const scorched = new Set();
  const wrecks = new Set();
  const burnt = new Set();
  const frames = [{ stars: new Map(stars), scorched: new Set(), burnt: new Set(), wrecks: new Set() }];
  for (const h of state.history) {
    h.actions.forEach((a, i) => {
      if (!a) return;
      if (a.type === 'feed') {
        stars.delete(key(h.positions[i]));
        wrecks.delete(key(h.positions[i]));
      }
      if (a.type === 'fire') {
        for (const b of a.blast) {
          stars.delete(key(b));
          wrecks.delete(key(b));
          if (!scorched.has(key(b))) burnt.add(key(b));
        }
        scorched.add(key(a));
        burnt.delete(key(a));
      }
    });
    for (const w of h.wrecks) {
      stars.set(key(w), w.energy);
      wrecks.add(key(w));
    }
    for (const star of h.regrown) stars.set(key(star), star.energy);
    frames.push({ stars: new Map(stars), scorched: new Set(scorched), burnt: new Set(burnt), wrecks: new Set(wrecks) });
  }
  const won = state.ships[0].alive;
  // Negative start: the clock opens inside the final-result beat.
  // The clock opens inside the final-result beat, then the replay loops.
  const cycle = state.history.length * REPLAY_STEP_MS + REPLAY_HOLD_MS;
  G.replay = { frames, clock: cycle - (won ? 2600 : 1800), last: performance.now(), playing: true, speed: 1, lastTurn: 0, won };
  showReplayControls();
}

// Ship `i`'s path up to `turn`, the last step drawn as far as `p`. A jump is a double line.
function drawPath(i, turn, p) {
  const { state } = G;
  const off = (i - 1) * geo.size * 0.14;
  ctx.lineCap = 'round';
  for (let n = 1; n <= turn; n++) {
    const a = center(positionAt(i, n - 1));
    const b = n === turn ? between(positionAt(i, n - 1), positionAt(i, n), p) : center(positionAt(i, n));
    const did = state.history[n - 1].actions[i];
    const jump = !!did && did.type === 'jump';
    const line = () => {
      ctx.beginPath();
      ctx.moveTo(a.x + off, a.y + off);
      ctx.lineTo(b.x + off, b.y + off);
      ctx.stroke();
    };
    ctx.globalAlpha = 0.7;
    ctx.strokeStyle = SHIP_COLORS[i];
    ctx.lineWidth = jump ? 8 : 3;
    line();
    if (jump) {
      // Hollow out the middle, leaving two lines.
      ctx.globalAlpha = 1;
      ctx.strokeStyle = '#0a101a';
      ctx.lineWidth = 3;
      line();
    }
  }
  ctx.globalAlpha = 1;
  ctx.lineCap = 'butt';
}

// A shot, as the replay marks it: a dashed line from the gun to a ring on its target.
function drawShotLine(from, target, color) {
  const a = center(from);
  const b = center(target);
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.5;
  ctx.setLineDash([3, 5]);
  ctx.beginPath();
  ctx.moveTo(a.x, a.y);
  ctx.lineTo(b.x, b.y);
  ctx.stroke();
  ctx.setLineDash([]);
  hexPath(target, 0.5);
  ctx.stroke();
}

const positionAt = (i, turn) =>
  turn === 0 ? { ...G.state.ships[i].path[0], alive: true } : G.state.history[turn - 1].positions[i];

function drawReplay(now) {
  const { state, replay } = G;
  const turns = state.history.length;
  const cycle = turns * REPLAY_STEP_MS + REPLAY_HOLD_MS;
  if (replay.playing) replay.clock = (replay.clock + Math.min(100, now - replay.last) * replay.speed) % cycle;
  replay.last = now;
  const clock = replay.clock;
  const holding = clock >= turns * REPLAY_STEP_MS;
  const turn = holding ? turns : Math.floor(clock / REPLAY_STEP_MS) + 1;
  const p = holding ? 1 : ease((clock % REPLAY_STEP_MS) / (REPLAY_STEP_MS * 0.6));

  // Play each turn's effects once, as the replay reaches it.
  if (!holding && replay.lastTurn !== turn) {
    replay.lastTurn = turn;
    const h = state.history[turn - 1];
    h.actions.forEach((a, i) => {
      if (!a) return;
      const at = h.positions[i];
      if (a.type === 'feed') burst(at, '255,196,64', 150);
      if (a.type === 'fire') shot(at, a.blast, SHIP_COLORS[i], 150, false);
      if (a.type === 'jump') burst(a.from, CLUE.jump.color, 0);
    });
  }
  if (holding && replay.lastTurn !== -1) {
    replay.lastTurn = -1;
    if (replay.won) confetti(state.ships[0]);
  }

  const frame = replay.frames[p > 0.6 ? turn : turn - 1] || replay.frames[turn];
  drawBoard(frame.scorched, frame.burnt, now);
  drawStars(frame.stars, now, frame.wrecks);

  // Paths up to this moment.
  state.ships.forEach((ship, i) => drawPath(i, turn, p));

  // On the final beat, show every shot that was taken.
  if (holding) {
    for (const ring of state.rings) {
      if (ring.type === 'fire') drawShotLine(ring, ring.target, SHIP_COLORS[ring.by]);
    }
  }

  state.ships.forEach((ship, i) => {
    const here = positionAt(i, turn);
    const before = turn > 0 ? positionAt(i, turn - 1) : here;
    if (!before.alive) return drawShip(center(here), SHIP_COLORS[i], false, 0.6);
    const dying = !here.alive;
    if (dying && p > 0.6) return drawShip(center(here), SHIP_COLORS[i], false);
    drawShip(between(before, here, p), SHIP_COLORS[i], true, 1, turnToward(facingAt(i, turn - 1), facingAt(i, turn), Math.min(1, p * 2)));
    if (holding && here.alive && state.winner === i) {
      const c = center(here);
      ctx.strokeStyle = `rgba(255,215,106,${0.5 + 0.4 * Math.sin(now / 250)})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, geo.size * (0.75 + 0.08 * Math.sin(now / 250)), 0, TAU);
      ctx.stroke();
    }
  });

  label(holding ? `Final result · turn ${turns}` : `Replay · turn ${turn} of ${turns}${replay.playing ? '' : ' · paused'}`);
}

// ---------- looking back during a game ----------

// What you knew at the end of turn `k`.
function memAt(k) {
  const mem = new Memory(G.view0);
  for (let i = 0; i < k; i++) mem.observe(G.obsLog[i]);
  return mem;
}

// Replay the game so far, as you saw it. Starts at turn `k`, running or paused.
function review(k, playing) {
  if (G.over || G.placing || !G.obsLog.length) return;
  k = Math.max(1, Math.min(G.obsLog.length, k));
  G.review = {
    turn: k, mem: memAt(k), p: playing ? 0 : 1,
    clock: playing ? (k - 1) * REPLAY_STEP_MS : k * REPLAY_STEP_MS - 1,
    last: performance.now(), playing, speed: 1,
  };
  G.selected = null;
  hover = null;
  fx = []; // effects from the live turn do not belong in the replay
  showReviewControls();
  refresh();
}

// Moves the replay's clock on, and loads what you knew on the turn it has reached.
function tickReview(now) {
  const r = G.review;
  const turns = G.obsLog.length;
  const cycle = turns * REPLAY_STEP_MS + REPLAY_HOLD_MS;
  if (r.playing) r.clock = (r.clock + Math.min(100, now - r.last) * r.speed) % cycle;
  r.last = now;
  const holding = r.clock >= turns * REPLAY_STEP_MS;
  const turn = holding ? turns : Math.floor(r.clock / REPLAY_STEP_MS) + 1;
  r.p = holding ? 1 : ease((r.clock % REPLAY_STEP_MS) / (REPLAY_STEP_MS * 0.6));
  if (turn !== r.turn) {
    r.turn = turn;
    r.mem = memAt(turn);
    refresh();
  }
}

// The same controls as the replay at the end of a game, and a way back.
function showReviewControls() {
  const r = G.review;
  $('replay').innerHTML = `
    <button id="rback" title="Back one turn">&#9664;&#9664;</button>
    <button id="rplay" title="Pause or play">${r.playing ? '&#10073;&#10073;' : '&#9654;'}</button>
    <button id="rnext" title="Forward one turn">&#9654;&#9654;</button>
    <button id="rspeed" title="Speed">${r.speed}&times;</button>
    <button id="rlive" title="Return to the game">Back to now</button>`;
  const turns = G.obsLog.length;
  const stepBy = (n) => {
    // Read the turn off the clock, so quick taps each move one turn.
    const at = Math.min(turns, Math.floor(r.clock / REPLAY_STEP_MS) + 1);
    const to = ((at + n - 1 + turns) % turns) + 1;
    r.clock = to * REPLAY_STEP_MS - 1;
    r.playing = false;
    showReviewControls();
  };
  $('rback').onclick = () => stepBy(-1);
  $('rnext').onclick = () => stepBy(1);
  $('rplay').onclick = () => {
    r.playing = !r.playing;
    showReviewControls();
  };
  $('rspeed').onclick = () => {
    r.speed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(r.speed) + 1) % REPLAY_SPEEDS.length];
    showReviewControls();
  };
  $('rlive').onclick = endReview;
}

function endReview() {
  G.review = null;
  $('replay').innerHTML = '';
  refresh();
}

// ---------- what other ships have given away ----------

function renderToasts() {
  const R = G.state.rules.BOARD_RADIUS;
  $('toasts').innerHTML = G.toasts.slice(0, 3).map((t, i) =>
    `<div class="toast t${i}" data-i="${i}" style="--c: rgb(${CLUE[t.type].color})"><b>Turn ${t.turn}</b> · tile ${tileName(t, R)} · ${t.text}</div>`).join('');
  $('toasts').querySelectorAll('.toast').forEach((el) => {
    el.onclick = () => {
      const t = G.toasts[Number(el.dataset.i)];
      review(t.heard, false); // paused on the turn you learned it
      G.selected = { q: t.q, r: t.r };
      refresh();
    };
  });
}

// The replay's controls: step back, pause or play, step forward, speed.
function showReplayControls() {
  const r = G.replay;
  $('replay').innerHTML = `
    <button id="rback" title="Back one turn">&#9664;&#9664;</button>
    <button id="rplay" title="Pause or play">${r.playing ? '&#10073;&#10073;' : '&#9654;'}</button>
    <button id="rnext" title="Forward one turn">&#9654;&#9654;</button>
    <button id="rspeed" title="Speed">${r.speed}&times;</button>`;
  const turns = G.state.history.length;
  // Stepping pauses, and shows a whole turn as it ended.
  const stepBy = (n) => {
    const holding = r.clock >= turns * REPLAY_STEP_MS;
    const at = holding ? (n > 0 ? 0 : turns + 1) : Math.floor(r.clock / REPLAY_STEP_MS) + 1;
    const to = ((at + n - 1 + turns) % turns) + 1;
    r.clock = to * REPLAY_STEP_MS - 1;
    r.playing = false;
    showReplayControls();
  };
  $('rback').onclick = () => stepBy(-1);
  $('rnext').onclick = () => stepBy(1);
  $('rplay').onclick = () => {
    r.playing = !r.playing;
    showReplayControls();
  };
  $('rspeed').onclick = () => {
    r.speed = REPLAY_SPEEDS[(REPLAY_SPEEDS.indexOf(r.speed) + 1) % REPLAY_SPEEDS.length];
    showReplayControls();
  };
}

function frame(now) {
  if (G) {
    ctx.clearRect(0, 0, geo.w, geo.h);
    ctx.save();
    // A blast shakes the whole view.
    const shake = fx.find((e) => e.type === 'shake' && now >= e.t0 && now < e.t0 + e.dur);
    if (shake) {
      const power = shake.power * (1 - (now - shake.t0) / shake.dur);
      ctx.translate((Math.random() - 0.5) * power, (Math.random() - 0.5) * power);
    }
    drawBackdrop(now);
    if (G.placing) drawPlacing(now);
    else if (G.over && G.replay) drawReplay(now);
    else drawPlay(now);
    drawFx(now);
    ctx.restore();
  }
  requestAnimationFrame(frame);
}

// ---------- what a hex means (hover on desktop, tap on a phone) ----------

function describe(h) {
  const { state } = G;
  const mem = seen();
  const rules = state.rules;
  if (G.placing) {
    const lines = [];
    const star = state.stars.get(key(h));
    if (star) lines.push(`Star. Feeding here gives ${star} energy, once.`);
    lines.push(G.starts.has(key(h)) ? '<i>You can start here.</i>'
      : `<i>You cannot start here: ${star ? 'not on a star' : 'only on the highlighted hexes at the edge'}.</i>`);
    return lines;
  }
  const me = mem.me;
  const lines = [];
  const ago = (n) => (n === 0 ? 'this turn' : `${plural(n, 'turn')} ago`);
  const d = dist(h, me);
  if (d === 0) lines.push('<b>Your ship.</b>');

  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE || ![clue, ...(clue.area || [])].some((c) => key(c) === key(h))) continue;
    const far = age + (clue.type === 'jump' ? rules.JUMP_RANGE : 0);
    const here = 'here';
    const reach = far === 0 ? 'It is still there.' : `It can be up to ${plural(far, 'hex')} from here now.`;
    if (clue.type === 'feed') lines.push(`<b>F${age}</b> A ship fed ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'fire') lines.push(`<b>G${age}</b> A ship fired the Big Gun from ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'jump') lines.push(`<b>J${age}</b> A ship jumped away from ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'trail') lines.push(`<b>T${age}</b> A trail: another ship stood here ${ago(age)}. ${reach}`);
    if (clue.type === 'blast') lines.push(`<b>B${age}</b> A blast landed here ${ago(age)}.`);
  }
  let zones = 0;
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (clue.type === 'blast' || age > ZONE_MAX_AGE || [clue, ...(clue.area || [])].some((c) => key(c) === key(h))) continue;
    if (zoneOf(rules, clue, mem.turn).some((z) => key(z) === key(h))) zones++;
  }
  if (zones) lines.push(`Inside ${plural(zones, 'zone')}: a ship you heard could be here.`);

  const star = mem.stars.get(key(h));
  if (star) lines.push(mem.wrecks.has(key(h))
    ? `Wreck of a destroyed ship. Feeding here gives ${star} energy, once.`
    : `Star. Feeding here gives ${star} energy.`);
  if (mem.regrow.has(key(h))) {
    lines.push(`A star was fed on here. It grows back in ${plural(Math.max(1, mem.regrow.get(key(h)) - mem.turn), 'turn')}, worth ${Math.floor(mem.first.get(key(h)) * rules.REGROW_SHARE)}.`);
  }
  if (mem.scorched.has(key(h))) lines.push('<b>Destroyed.</b> The Big Gun was aimed here. Nothing can enter this hex again.');
  if (mem.burnt.has(key(h))) lines.push('Burnt by a blast. Still passable.');

  for (const loud of mem.ownLoud) {
    if (key(loud) === key(h) && mem.turn - loud.turn <= ZONE_MAX_AGE) {
      const what = loud.type === 'feed' ? 'You fed here' : loud.type === 'jump' ? 'You jumped from here' : 'You fired from here';
      lines.push(`${what} ${ago(mem.turn - loud.turn)}. Its ring has travelled ${rules.RING_SPEED * (mem.turn - loud.turn)} hexes.`);
    }
  }

  if (d > 0) {
    let where = `${plural(d, 'hex')} from you`;
    const blocked = mem.scorched.has(key(h));
    if (d === 1 && !blocked) where += ' · you can move here';
    else if (d <= rules.JUMP_RANGE && !blocked) where += mem.lastJump === mem.turn ? ' · jump is recharging' : ' · you can jump here';
    where += d <= rules.GUN_RANGE ? ' · in gun range' : ' · out of gun range';
    lines.push(`<i>Tile ${tileName(h, rules.BOARD_RADIUS)} · ${where}</i>`);
  } else lines.push(`<i>Tile ${tileName(h, rules.BOARD_RADIUS)}</i>`);
  return lines;
}

function showTip() {
  const tip = $('tip');
  const h = hover || G.selected;
  if (!h || G.over) return (tip.style.display = 'none');
  tip.innerHTML = describe(h).map((l) => `<div>${l}</div>`).join('');
  tip.style.display = 'block';
  // The tip is placed in layout pixels; the board is measured in screen pixels.
  const c = center(h);
  const cx = c.x / geo.k;
  const cy = c.y / geo.k;
  const size = geo.size / geo.k;
  const w = tip.offsetWidth;
  const ht = tip.offsetHeight;
  const x = Math.min(geo.w / geo.k - w - 6, Math.max(6, cx - w / 2));
  let y = cy - size * 1.2 - ht;
  if (y < 6) y = cy + size * 1.2;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}

// ---------- the action bar ----------

function options() {
  const { state } = G;
  const mem = seen();
  const rules = state.rules;
  const sel = G.selected;
  if (G.placing) return { move: !!sel && G.starts.has(key(sel)), fire: false, jump: false, feed: false };
  if (G.review || G.viewing) return { move: false, fire: false, jump: false, feed: false }; // only looking
  const me = mem.me;
  const open = !!sel && !mem.scorched.has(key(sel)); // a destroyed hex cannot be entered
  const can = (type) => !G.over && me.energy >= actionCost(rules, type);
  const d = sel ? dist(me, sel) : -1;
  return {
    move: !G.over && d === 1 && open, // always allowed: a ship that cannot pay for it starves
    fire: can('fire') && d >= 1 && d <= rules.GUN_RANGE && state.turn >= rules.QUIET_TURNS, // not during the quiet opening
    jump: can('jump') && d >= 2 && d <= rules.JUMP_RANGE && open && mem.lastJump !== mem.turn, // not two turns running
    feed: !G.over && mem.stars.has(key(me)),
  };
}

function refresh() {
  const { state } = G;
  const mem = seen();
  const rules = state.rules;
  $('turn').textContent = G.review ? G.review.turn : state.turn;
  $('debug').classList.toggle('on', showAll);
  document.body.classList.toggle('reviewing', !!G.review);
  $('review').disabled = !!G.placing || G.over || state.turn === 0;
  $('review').classList.toggle('on', !!G.review);
  if (G.viewing) {
    $('energy').textContent = Math.max(0, state.ships[0].energy);
    $('alive').textContent = state.ships.filter((s) => s.alive).length;
    document.body.classList.remove('placing');
    return;
  }
  document.body.classList.toggle('placing', !!G.placing);
  document.querySelectorAll('#sizes button').forEach((b, i) => b.classList.toggle('on', i === G.size));
  if (G.placing) {
    $('move').firstChild.textContent = options().move ? 'Start here' : 'Choose a starting hex';
    $('energy').textContent = rules.START_ENERGY;
    $('energy').classList.remove('low');
    $('alive').textContent = state.ships.length;
    const ready = options().move;
    for (const id of ['move', 'jump', 'fire', 'feed']) {
      $(id).disabled = id !== 'move' || !ready;
      $(id).classList.remove('go', 'armed');
      $(id).querySelector('small').textContent = id === 'move' ? (ready ? 'confirm, or tap another hex' : 'tap one of the highlighted hexes') : '';
    }
    $('move').classList.toggle('go', ready);
    $('log').innerHTML = G.log.slice(0, 3).map((l) => `<div>${l}</div>`).join('');
    showTip();
    return;
  }
  $('move').firstChild.textContent = 'Move';
  $('energy').textContent = Math.max(0, mem.me.energy);
  $('energy').classList.toggle('low', mem.me.energy <= 3);
  $('alive').textContent = G.over ? state.ships.filter((s) => s.alive).length : mem.aliveCount;

  const opt = options();
  const sel = G.selected;
  const star = mem.stars.get(key(mem.me));
  const d = sel ? dist(mem.me, sel) : -1;
  const notes = {
    move: opt.move ? `−${actionCost(rules, 'move')} · silent` : 'tap a hex',
    jump: opt.jump ? `−${actionCost(rules, 'jump')} · loud` : mem.lastJump === mem.turn ? 'recharging' : rules.JUMP_RANGE > 2 ? `2–${rules.JUMP_RANGE} hexes` : '2 hexes',
    fire: opt.fire
      ? `−${actionCost(rules, 'fire')} · loud`
      : state.turn < rules.QUIET_TURNS ? `from turn ${rules.QUIET_TURNS + 1}` : d > rules.GUN_RANGE ? 'out of range' : `range ${rules.GUN_RANGE}`,
    feed: star ? `+${star - rules.HUNGER} · loud` : 'on a star',
  };
  for (const id of ['move', 'jump', 'fire', 'feed']) {
    $(id).disabled = !opt[id];
    $(id).querySelector('small').textContent = notes[id];
  }
  $('move').classList.toggle('go', opt.move);
  $('fire').classList.toggle('go', opt.fire && !opt.move && !opt.jump);
  $('feed').classList.toggle('go', opt.feed && !sel);

  $('log').innerHTML = G.log.slice(0, 3).map((l) => `<div>${l}</div>`).join('');
  showTip();
}

function play(action) {
  if (G.over || G.review) return;
  const { state, mem, bots } = G;
  const was = { q: mem.me.q, r: mem.me.r };
  const actions = [action, ...bots.map((bot, i) => (state.ships[i + 1].alive ? bot.act() : null))];
  const obs = step(state, actions);
  bots.forEach((bot, i) => bot.observe(obs[i + 1]));
  const mine = obs[0];
  G.obsLog.push(mine);
  const before = mem.aliveCount;
  const news = mem.observe(mine);
  G.fresh = new Set(news);
  G.from = was;
  G.turnAt = performance.now();

  const lines = [];
  const own = mine.own;
  // Everything another ship gives away also goes on the list at the top of the board.
  const toast = (clue, text) => G.toasts.unshift({ type: clue.type, q: clue.q, r: clue.r, turn: clue.turn, heard: mine.turn, text });
  if (own.blocked) lines.push('That hex has been destroyed. You could not enter it and lost the turn.');
  if (own.type === 'feed') {
    lines.push(`You fed and gained ${own.gained}. Your ring is spreading.`);
    burst(mine.me, '255,196,64');
    burst(mine.me, '255,255,255', 150);
  }
  if (own.type === 'fire') {
    lines.push(mine.deaths ? 'You fired. A ship died this turn.' : 'You fired. Nobody died. They will hear it.');
    shot(mine.me, own.blast, SHIP_COLORS[0]);
    if (mine.deaths) burst(own, '255,255,255', 500);
    for (const w of own.wrecks || []) lines.push(`It left a wreck worth ${w.energy} energy.`);
  }
  if (own.type === 'jump') {
    lines.push('You jumped. They will hear where you left from, not where you landed.');
    burst(own.from, CLUE.jump.color);
  }
  for (const clue of news) {
    if (clue.type !== 'trail') continue;
    const age = mine.turn - clue.turn;
    const where = 'on your hex';
    lines.push(age === 0 ? `A ship is ${where} right now.` : `You found a trail ${where}: a ship stood there ${plural(age, 'turn')} ago.`);
    burst(clue, CLUE.trail.color, 200);
    toast(clue, 'a trail: a ship stood here');
  }
  for (const clue of mine.clues) {
    const d = dist(clue, mine.me);
    const age = mine.turn - clue.turn;
    const where = d === 0 ? 'on your hex' : `${plural(d, 'hex')} away`;
    const when = age === 0 ? 'this turn' : `${plural(age, 'turn')} ago`;
    if (clue.type === 'blast') {
      lines.push(`A blast landed ${where}, ${when}.${(clue.wrecks || []).length ? ' It left a wreck.' : ''}`);
      ruin(clue.blast, 100, d <= 4);
      if (d <= 3) addFx('flash', {}, 600, 100);
      toast(clue, 'a blast landed here');
    } else {
      lines.push(`Someone ${CLUE[clue.type].did} ${d === 0 || clue.type === 'feed' ? where : 'from ' + where}, ${when}.`);
      burst(clue, CLUE[clue.type].color, 100);
      toast(clue, { feed: 'a ship fed here', fire: 'the Big Gun was fired from here', jump: 'a ship jumped away from here' }[clue.type]);
    }
  }
  renderToasts();
  if (mine.aliveCount < before && mine.me.alive && own.type !== 'fire') {
    lines.push(`A ship was lost. ${plural(mine.aliveCount, 'ship')} left.`);
  }
  if (!lines.length) lines.push(`Turn ${mine.turn}. Quiet.`);
  G.log = [...lines, ...G.log];
  G.selected = null;
  hover = null;

  // You are gone, but the game is not: let the bots play it out, so the
  // end screen can show how it finished.
  if (!mine.me.alive) {
    while (!state.over && state.turn < 300) {
      const rest = [null, ...bots.map((bot, i) => (state.ships[i + 1].alive ? bot.act() : null))];
      const seen = step(state, rest);
      bots.forEach((bot, i) => bot.observe(seen[i + 1]));
    }
  }
  if (!mine.me.alive || state.over) finish();
  refresh();
}

// ---------- the sheet under the board (rules, end of game) ----------

function openSheet(replaceControls) {
  $('sheet').classList.add('open');
  document.body.classList.toggle('ended', replaceControls);
  resize();
}

function closeSheet() {
  $('sheet').classList.remove('open', 'win');
  document.body.classList.remove('ended');
  if (G) resize();
}

// ---------- end of game ----------

function readRecord() {
  let s = { games: 0, wins: 0, streak: 0, best: 0 };
  try {
    s = { ...s, ...JSON.parse(localStorage.getItem('darkforest.record') || '{}') };
  } catch { /* first game, or storage unavailable */ }
  return s;
}

// Every finished game is kept on this device, newest first, with the code that replays it.
const GAMES_KEPT = 100;
function readGames() {
  try {
    const list = JSON.parse(localStorage.getItem('darkforest.games') || '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

function saveGame(entry) {
  try {
    localStorage.setItem('darkforest.games', JSON.stringify([entry, ...readGames()].slice(0, GAMES_KEPT)));
  } catch { /* storage unavailable or full: this game just won't be kept */ }
}

async function share() {
  const url = `${location.origin}${location.pathname}#g=${G.code || encodeGame(G.state, G.size)}`;
  try {
    await navigator.clipboard.writeText(url);
    $('share').textContent = 'Link copied';
  } catch {
    window.prompt('Copy this link to share the replay', url);
  }
}

function showHistory() {
  const games = readGames();
  const rec = readRecord();
  const row = (g, i) => {
    const when = new Date(g.t).toLocaleString([], { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    const how = g.won ? 'Won' : g.cause === 'starve' ? 'Starved' : 'Destroyed';
    return `<li><a href="#" data-i="${i}">${when} · ${SIZES[g.size] ? SIZES[g.size].name : '?'} · <b>${how}</b> on turn ${g.turns} · ${g.kills}/${g.fired} kills</a></li>`;
  };
  $('sheet').classList.remove('win');
  $('sheet').innerHTML = `
    <h2>Past games</h2>
    <p>${rec.wins} won of ${rec.games} played · best streak ${rec.best}. Tap a game to watch it again.</p>
    <ul class="games">${games.length ? games.map(row).join('') : '<li>No finished games saved on this device yet.</li>'}</ul>
    <button id="close">Close</button>`;
  openSheet(G.over);
  $('close').onclick = () => (G.over ? finish() : closeSheet());
  $('sheet').querySelectorAll('a[data-i]').forEach((el) => {
    el.onclick = (e) => {
      e.preventDefault();
      viewGame(games[Number(el.dataset.i)].code, 'saved');
    };
  });
}

function record(won) {
  const s = readRecord();
  s.games++;
  if (won) {
    s.wins++;
    s.streak++;
    s.best = Math.max(s.best, s.streak);
  } else s.streak = 0;
  try {
    localStorage.setItem('darkforest.record', JSON.stringify(s));
  } catch { /* storage unavailable: the record just won't persist */ }
  return s;
}

function finish() {
  const { state } = G;
  const firstTime = !G.over;
  G.over = true;
  G.review = null;
  const me = state.ships[0];
  if (firstTime) {
    G.result = G.viewing ? readRecord() : record(me.alive);
    buildReplay();
    if (!me.alive && !G.viewing) {
      ruin([me], 0);
      addFx('flash', {}, 700);
    }
  }
  const rec = G.result;

  let title;
  let why;
  if (me.alive) {
    title = 'Last ship alive';
    why = 'You outlasted them. The forest is quiet.';
  } else if (me.cause === 'blast') {
    const killers = state.history[me.diedTurn - 1].actions
      .map((a, i) => ({ a, i }))
      .filter(({ a }) => a && a.type === 'fire' && a.blast.some((b) => key(b) === key(me)));
    title = 'You were destroyed';
    why = `${killers.length ? SHIP_NAMES[killers[0].i] : 'A ship'} found you on turn ${me.diedTurn}.`;
  } else {
    title = 'You starved';
    why = `You ran out of energy on turn ${me.diedTurn}.`;
  }

  const shots = [];
  let kills = 0;
  let fired = 0;
  for (const h of state.history) {
    const a = h.actions[0];
    if (!a || a.type !== 'fire') continue;
    fired++;
    const before = state.history[h.turn - 2];
    let nearest = Infinity;
    h.positions.forEach((p, i) => {
      if (i === 0) return;
      const wasAlive = before ? before.positions[i].alive : true;
      if (wasAlive) for (const b of a.blast) nearest = Math.min(nearest, dist(p, b));
    });
    if (nearest === 0) kills++;
    shots.push(nearest === 0
      ? `Turn ${h.turn}: your shot was a kill.`
      : `Turn ${h.turn}: your blast passed ${plural(nearest, 'hex')} from the nearest ship.`);
  }
  const fate = state.ships.slice(1).map((s) => {
    const name = SHIP_NAMES[s.id];
    if (s.alive) return `${name} survived with ${s.energy} energy.`;
    return `${name} ${s.cause === 'blast' ? 'was destroyed' : 'starved'} on turn ${s.diedTurn}.`;
  });

  if (!me.alive && state.turn > me.diedTurn) {
    const after = plural(state.turn - me.diedTurn, 'turn');
    fate.push(state.winner === null
      ? `The game ran ${after} more. Nobody survived.`
      : `The game ran ${after} more. ${SHIP_NAMES[state.winner]} won on turn ${state.turn}.`);
  }

  const stat = (value, name) => `<div class="stat"><b>${value}</b>${name}</div>`;
  const stats = me.alive
    ? stat(state.turn, 'turns') + stat(`${kills}/${fired}`, 'kills / shots') +
      stat(me.energy, 'energy left') + stat(rec.streak, 'win streak')
    : stat(me.diedTurn, 'turns survived') + stat(`${kills}/${fired}`, 'kills / shots') +
      stat(`${rec.wins}/${rec.games}`, 'games won') + stat(rec.best, 'best streak');
  const badge = me.alive && rec.streak > 1 && rec.streak === rec.best ? '<p class="badge">New best streak</p>' : '';

  $('sheet').classList.toggle('win', me.alive);
  const tag = G.viewing === 'shared' ? '<p class="badge">Shared replay · “you” is the blue ship</p>'
    : G.viewing ? '<p class="badge">Saved game</p>' : '';
  $('sheet').innerHTML = `
    ${tag}<h2>${title}</h2>
    <p>${why}</p>${badge}
    <div class="stats">${stats}</div>
    <ul>${[...shots, ...fate].map((s) => `<li>${s}</li>`).join('')}</ul>
    <button id="again">${me.alive && !G.viewing ? 'Play again' : 'New game'}</button>
    <button id="share" class="alt">Share this replay</button>
    <button id="spast" class="alt">Past games</button>`;
  openSheet(true);
  $('again').onclick = () => newGame();
  $('share').onclick = share;
  $('spast').onclick = showHistory;
  if (firstTime && !G.viewing) {
    saveGame({
      t: Date.now(), size: G.size, won: me.alive, cause: me.cause, turns: me.alive ? state.turn : me.diedTurn,
      kills, fired, code: encodeGame(state, G.size),
    });
  }
}

function showRules() {
  const r = G.state.rules;
  $('sheet').classList.remove('win');
  $('sheet').innerHTML = `
    <h2>How to play</h2>
    <ul>
      <li>You are the blue ship. The bots are hidden on the map and play by the same rules. Last ship alive wins.</li>
      <li>The stars are laid out the same in each third of the board, with one rich star in the middle. Before turn 1 every ship secretly picks a starting hex in the outer ${r.START_BAND} rows. No two ships start on the same hex.</li>
      <li>Every turn you must Move, Jump, Feed or Fire. You cannot stay still. Every turn costs ${r.HUNGER} energy whatever you do. Reach 0 and you starve. Only feeding on a star gives energy.</li>
      <li>A star you feed on is gone, but it <b>grows back</b> ${r.REGROW_TURNS} turns later at half its first size (dashed circle with a countdown). A star caught in a blast never comes back.</li>
      <li><b>Move</b> is silent. <b>Feed</b>, <b>Fire</b> and <b>Jump</b> are loud: a ring spreads from your hex at ${r.RING_SPEED} hexes a turn, and whoever it reaches learns what happened and where, but not who.</li>
      <li>When a ring reaches you, a marker appears (F fed, G gun fired from here, B blast landed here, J jumped away from here) with its age in turns. The shaded zone is where that ship could be by now. Point at or tap any hex to read what you know about it.</li>
      <li><b>Fire</b> costs ${r.FIRE_COST} extra and reaches ${r.GUN_RANGE} hexes in any direction. Nobody can fire during the first ${r.QUIET_TURNS} turns. It destroys the target hex and the ${r.BLAST_LENGTH - 1} hexes behind it as seen from you, with any ship or star on them: the next ${r.BLAST_LENGTH - 1} in line if you fire straight along a row of hexes, otherwise the ${r.BLAST_LENGTH - 1} touching its far side. The target hex is gone for good: nothing can enter it again.</li>
      <li><b>Jump</b> takes you ${r.JUMP_RANGE > 2 ? '2 to ' + r.JUMP_RANGE : 2} hexes in one turn for ${r.JUMP_COST} extra energy. Others hear where you left from, not where you landed. You cannot jump two turns running.</li>
      <li>Every ship leaves a <b>trail</b>. When you stand on a hex another ship stood on in the last ${r.TRAIL_TURNS} turns, you learn how many turns ago (mark T). Older trails have faded.</li>
      <li>A destroyed ship leaves a <b>wreck</b>: a grey star holding its energy, unless it was on the target hex itself.</li>
    </ul>
    <button id="close">Close</button>
    <button id="about" class="alt">About</button>`;
  openSheet(false);
  $('close').onclick = () => (G.over ? finish() : closeSheet());
  $('about').onclick = showAbout;
}

function showAbout() {
  $('sheet').classList.remove('win');
  $('sheet').innerHTML = `
    <h2>Dark Forest</h2>
    <p>Version <b>${VERSION}</b> · build ${BUILD}</p>
    <p>A solo, turn-based game of hiding and hunting among the stars. Everything useful you do gives away where you did it.</p>
    <p>Made by <a href="https://abluestar.com" target="_blank" rel="noopener">abluestar.com</a></p>
    <button id="close">Close</button>`;
  openSheet(G.over);
  $('close').onclick = () => (G.over ? finish() : closeSheet());
}

// ---------- input ----------

function hexFromEvent(e) {
  const box = canvas.getBoundingClientRect();
  const h = hexAt(e.clientX - box.left, e.clientY - box.top);
  return onBoard(h, G.state.rules.BOARD_RADIUS) ? h : null;
}

let down = null;
canvas.addEventListener('pointerdown', (e) => {
  down = { x: e.clientX, y: e.clientY };
});
canvas.addEventListener('pointerup', (e) => {
  if (!down || G.over) return;
  const moved = Math.hypot(e.clientX - down.x, e.clientY - down.y);
  down = null;
  if (moved > 12) return;
  const h = hexFromEvent(e);
  G.selected = h && !(G.selected && key(G.selected) === key(h)) ? h : null;
  if (e.pointerType !== 'mouse') hover = null;
  refresh();
});
canvas.addEventListener('pointermove', (e) => {
  if (e.pointerType !== 'mouse' || G.over) return;
  const h = hexFromEvent(e);
  if ((h && key(h)) === (hover && key(hover))) return;
  hover = h;
  showTip();
});
canvas.addEventListener('pointerleave', () => {
  hover = null;
  showTip();
});

$('move').onclick = () => (G.placing ? begin(G.selected) : play({ type: 'move', ...G.selected }));
$('fire').onclick = () => play({ type: 'fire', ...G.selected });
$('feed').onclick = () => play({ type: 'feed' });
$('jump').onclick = () => play({ type: 'jump', ...G.selected });
$('help').onclick = showRules;
$('review').onclick = () => (G.review ? endReview() : review(1, true));
$('past').onclick = showHistory;
$('ver').onclick = showAbout;
$('debug').onclick = () => {
  showAll = !showAll;
  refresh();
};

$('sizes').innerHTML = SIZES.map((s) => `<button>${s.name}<small>${s.hexes} hexes · ${plural(s.ships - 1, 'bot')}</small></button>`).join('');
document.querySelectorAll('#sizes button').forEach((b, i) => {
  b.onclick = () => newGame(i);
});

window.addEventListener('resize', () => {
  fit();
  resize();
});
fit();
// The board's room changes when rows above or below it appear and go. A
// stale size puts every tap on the wrong hex, worst on the big boards.
new ResizeObserver(() => G && resize()).observe(canvas);
const openLink = () => {
  if (location.hash.startsWith('#g=')) viewGame(location.hash.slice(3), 'shared');
};
window.addEventListener('hashchange', openLink);
const linked = location.hash;
newGame();
resize();
if (linked.startsWith('#g=')) viewGame(linked.slice(3), 'shared');
requestAnimationFrame(frame);
if (new URLSearchParams(location.search).has('debug')) window.G = () => G;
