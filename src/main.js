// The screen: drawing, touch, and the turn loop. The player is ship 0.
// Everything shown in normal play comes from the player's Memory. Only the
// "Show all" switch and the end-of-game replay read the true game state.

import { createGame, initialView, step, actionCost, zoneOf } from './rules.js';
import { Bot } from './bot.js';
import { Memory } from './memory.js';
import { VERSION, BUILD } from './version.js';
import { key, unkey, dist, ball, neighbors, boardHexes, onBoard, makeRng } from './hex.js';

const $ = (id) => document.getElementById(id);
$('ver').textContent = `Dark Forest v${VERSION} · ${BUILD}`;
const canvas = $('c');
const ctx = canvas.getContext('2d');
const SQ3 = Math.sqrt(3);
const TAU = Math.PI * 2;
const SHIP_COLORS = ['#4fd8ff', '#ff9b3d', '#e96bff'];
const SHIP_NAMES = ['You', 'Orange', 'Pink'];
const CLUE = {
  feed: { color: '255,196,64', letter: 'F', did: 'fed' },
  fire: { color: '255,90,80', letter: 'G', did: 'fired the Big Gun' },
  blast: { color: '255,90,80', letter: 'B', did: '' },
  jump: { color: '225,232,245', letter: 'J', did: 'jumped' },
  probe: { color: '120,230,170', letter: 'P', did: '' },
};
const ZONE_MAX_AGE = 4;
const MOVE_MS = 240; // how long a turn's animation takes
const REPLAY_STEP_MS = 600;
const REPLAY_HOLD_MS = 3500;

let G = null;
let geo = { size: 20, cx: 0, cy: 0, w: 0, h: 0 };
let showAll = false;
let hover = null;
let fx = []; // short-lived effects: bursts, beams, blasts, sparks
const backdrop = Array.from({ length: 70 }, (_, i) => {
  const r = makeRng(i + 1);
  return { x: r(), y: r(), s: 0.4 + r() * 1.1, p: r() * TAU };
});

const ease = (t) => 1 - Math.pow(1 - Math.min(1, Math.max(0, t)), 3);
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : word.endsWith('x') ? 'es' : 's'}`;

function newGame() {
  const seed = (Date.now() % 1e9) | 0;
  const state = createGame(seed);
  G = {
    state,
    mem: new Memory(initialView(state, 0)),
    bots: state.ships.slice(1).map((s) => new Bot(initialView(state, s.id), makeRng(seed + s.id * 101))),
    selected: null,
    log: ['You are the blue ship. Feed on stars to live. Everything loud gives you away.'],
    over: false,
    turnAt: 0, // when the current turn's animation started
    from: null, // where the player's ship is sliding from
    fresh: new Set(), // clues that arrived this turn
    replay: null,
    probe: null, // the hex you have armed a probe on, to go out with your next Move
  };
  fx = [];
  closeSheet();
  refresh();
}

// ---------- geometry ----------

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

function shot(from, to, color, delay = 0) {
  addFx('beam', { from, to, color }, 350, delay);
  addFx('blast', { h: to }, 800, delay + 200);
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
      const c = center(e.h);
      const rad = geo.size * SQ3 * 1.5 * ease(t);
      const g = ctx.createRadialGradient(c.x, c.y, 0, c.x, c.y, Math.max(1, rad));
      g.addColorStop(0, `rgba(255,240,200,${0.9 * (1 - t)})`);
      g.addColorStop(0.5, `rgba(255,110,60,${0.6 * (1 - t)})`);
      g.addColorStop(1, 'rgba(255,60,40,0)');
      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.arc(c.x, c.y, Math.max(1, rad), 0, TAU);
      ctx.fill();
    } else if (e.type === 'spark') {
      const s = (now - e.t0) / 1000;
      ctx.fillStyle = e.color;
      ctx.globalAlpha = 1 - t;
      ctx.fillRect(e.x + e.vx * s, e.y + e.vy * s + 160 * s * s, 3, 3);
      ctx.globalAlpha = 1;
    } else if (e.type === 'flash') {
      ctx.fillStyle = `rgba(255,60,40,${0.22 * (1 - t)})`;
      ctx.fillRect(0, 0, geo.w, geo.h);
    }
  }
}

// ---------- drawing ----------

function drawBackdrop(now) {
  ctx.clearRect(0, 0, geo.w, geo.h);
  for (const d of backdrop) {
    ctx.fillStyle = `rgba(190,210,255,${0.12 + 0.1 * Math.sin(now / 1400 + d.p)})`;
    ctx.fillRect(d.x * geo.w, d.y * geo.h, d.s, d.s);
  }
}

function drawBoard(scorched) {
  for (const h of boardHexes(G.state.rules.BOARD_RADIUS)) {
    hexPath(h, 0.96);
    ctx.fillStyle = scorched.has(key(h)) ? '#2b1216' : '#0d1522';
    ctx.fill();
    ctx.strokeStyle = '#1b283a';
    ctx.lineWidth = 1;
    ctx.stroke();
  }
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

function drawShip(c, color, alive = true, alpha = 1) {
  const rad = geo.size * 0.4;
  ctx.globalAlpha = alpha;
  if (alive) {
    ctx.shadowColor = color;
    ctx.shadowBlur = 10;
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.moveTo(c.x, c.y - rad);
    ctx.lineTo(c.x + rad * 0.85, c.y + rad * 0.7);
    ctx.lineTo(c.x - rad * 0.85, c.y + rad * 0.7);
    ctx.closePath();
    ctx.fill();
    ctx.shadowBlur = 0;
    ctx.strokeStyle = '#06101a';
    ctx.lineWidth = 2;
    ctx.stroke();
  } else {
    ctx.strokeStyle = color;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(c.x - rad * 0.7, c.y - rad * 0.7);
    ctx.lineTo(c.x + rad * 0.7, c.y + rad * 0.7);
    ctx.moveTo(c.x + rad * 0.7, c.y - rad * 0.7);
    ctx.lineTo(c.x - rad * 0.7, c.y + rad * 0.7);
    ctx.stroke();
  }
  ctx.globalAlpha = 1;
}

function label(text) {
  ctx.textAlign = 'left';
  ctx.textBaseline = 'top';
  ctx.font = '600 13px system-ui';
  ctx.fillStyle = '#9fb0c8';
  ctx.fillText(text, 12, 8);
}

function drawPlay(now) {
  const { state, mem } = G;
  const rules = state.rules;
  const R = rules.BOARD_RADIUS;
  const t = ease((now - G.turnAt) / MOVE_MS); // progress of this turn's animation
  const slow = ease((now - G.turnAt) / 700);

  drawBoard(showAll ? state.scorched : mem.scorched);

  // Zones: where the ship behind each clue could be by now.
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE || clue.type === 'blast') continue;
    const base = 0.26 - age * 0.045;
    const before = new Set(zoneOf(rules, clue, mem.turn - 1).map(key));
    for (const h of zoneOf(rules, clue, mem.turn)) {
      // The newest edge of a zone fades in, so you see it grow.
      const edge = !before.has(key(h)) && age > 0;
      ctx.fillStyle = `rgba(${CLUE[clue.type].color},${edge ? base * slow : base})`;
      hexPath(h, 0.96);
      ctx.fill();
    }
  }

  // Show all: each bot's idea of where the other ships are.
  if (showAll) {
    G.bots.forEach((bot, i) => {
      if (!state.ships[i + 1].alive) return;
      ctx.fillStyle = SHIP_COLORS[i + 1];
      ctx.globalAlpha = 0.55;
      bot.tracks.forEach((track, n) => {
        for (const k of track) {
          const c = center(unkey(k));
          ctx.beginPath();
          ctx.arc(c.x + (i ? 1 : -1) * geo.size * 0.3, c.y + (n ? 1 : -1) * geo.size * 0.3, geo.size * 0.09, 0, TAU);
          ctx.fill();
        }
      });
      ctx.globalAlpha = 1;
    });
  }

  drawStars(showAll ? state.stars : mem.stars, now, showAll ? state.wrecks : mem.wrecks);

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
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE) continue;
    const c = center(clue);
    const style = CLUE[clue.type];
    const pop = G.fresh.has(clue) ? 1 + 0.5 * (1 - slow) : 1;
    ctx.strokeStyle = `rgb(${style.color})`;
    ctx.lineWidth = 2;
    for (const h of clue.area || [clue]) {
      hexPath(h, 0.8 * pop);
      ctx.stroke();
    }
    ctx.fillStyle = `rgb(${style.color})`;
    ctx.font = `700 ${Math.round(geo.size * 0.5)}px system-ui`;
    ctx.fillText(style.letter + age, c.x, c.y - geo.size * 0.48);
  }

  // Probes that found nothing: those hexes were empty that turn.
  for (const probe of mem.probes) {
    const age = mem.turn - probe.turn;
    if (probe.found || age > 1) continue;
    ctx.strokeStyle = `rgba(120,230,170,${age ? 0.25 : 0.55})`;
    ctx.lineWidth = 1.5;
    ctx.setLineDash([2, 4]);
    for (const h of probe.area) {
      hexPath(h, 0.8);
      ctx.stroke();
    }
    ctx.setLineDash([]);
    const c = center(probe);
    ctx.fillStyle = `rgba(120,230,170,${age ? 0.4 : 0.8})`;
    ctx.font = `700 ${Math.round(geo.size * 0.42)}px system-ui`;
    ctx.fillText('empty', c.x, c.y);
  }
  if (G.probe) {
    ctx.strokeStyle = 'rgba(120,230,170,0.9)';
    ctx.lineWidth = 2;
    ctx.setLineDash([4, 5]);
    ctx.lineDashOffset = -now / 40;
    for (const h of ball(G.probe, rules.BLAST_RADIUS, R)) {
      hexPath(h, 0.86);
      ctx.stroke();
    }
    ctx.setLineDash([]);
  }

  // Where you can step, and what the selected hex would do.
  const me = state.ships[0];
  const pulse = 0.22 + 0.1 * Math.sin(now / 350);
  for (const n of neighbors(me, R)) {
    hexPath(n, 0.9);
    ctx.strokeStyle = `rgba(79,216,255,${pulse})`;
    ctx.lineWidth = 1.5;
    ctx.stroke();
  }
  const sel = G.selected;
  if (sel) {
    const d = dist(me, sel);
    if (d <= rules.GUN_RANGE && d > rules.BLAST_RADIUS) {
      for (const h of ball(sel, rules.BLAST_RADIUS, R)) {
        hexPath(h, 0.9);
        ctx.strokeStyle = 'rgba(255,90,80,0.7)';
        ctx.lineWidth = 1.5;
        ctx.stroke();
      }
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

  state.ships.forEach((ship, i) => {
    if (i === 0) drawShip(G.from ? between(G.from, ship, t) : center(ship), SHIP_COLORS[0]);
    else if (showAll) drawShip(center(ship), SHIP_COLORS[i], ship.alive);
  });
}

// ---------- the end-of-game replay ----------

function buildReplay() {
  const { state } = G;
  const R = state.rules.BOARD_RADIUS;
  const stars = new Map(state.initialStars);
  const scorched = new Set();
  const wrecks = new Set();
  const frames = [{ stars: new Map(stars), scorched: new Set(), wrecks: new Set() }];
  for (const h of state.history) {
    h.actions.forEach((a, i) => {
      if (!a) return;
      if (a.type === 'feed') {
        stars.delete(key(h.positions[i]));
        wrecks.delete(key(h.positions[i]));
      }
      if (a.type === 'fire') {
        for (const b of ball(a, state.rules.BLAST_RADIUS, R)) {
          stars.delete(key(b));
          wrecks.delete(key(b));
          scorched.add(key(b));
        }
      }
    });
    for (const w of h.wrecks) {
      stars.set(key(w), w.energy);
      wrecks.add(key(w));
    }
    frames.push({ stars: new Map(stars), scorched: new Set(scorched), wrecks: new Set(wrecks) });
  }
  const won = state.ships[0].alive;
  // Negative start: the clock opens inside the final-result beat.
  G.replay = { frames, start: performance.now() + (won ? 2600 : 1800), lastTurn: 0, won };
}

const positionAt = (i, turn) =>
  turn === 0 ? { ...G.state.ships[i].path[0], alive: true } : G.state.history[turn - 1].positions[i];

function drawReplay(now) {
  const { state, replay } = G;
  const turns = state.history.length;
  const cycle = turns * REPLAY_STEP_MS + REPLAY_HOLD_MS;
  const clock = (((now - replay.start) % cycle) + cycle) % cycle;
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
      if (a.type === 'fire') shot(at, a, SHIP_COLORS[i], 150);
      if (a.type === 'jump') burst(a.from, CLUE.jump.color, 0);
      if (a.probe) burst(a.probe, CLUE.probe.color, 150);
    });
  }
  if (holding && replay.lastTurn !== -1) {
    replay.lastTurn = -1;
    if (replay.won) confetti(state.ships[0]);
  }

  const frame = replay.frames[p > 0.6 ? turn : turn - 1] || replay.frames[turn];
  drawBoard(frame.scorched);
  drawStars(frame.stars, now, frame.wrecks);

  // Trails up to this moment.
  state.ships.forEach((ship, i) => {
    const off = (i - 1) * geo.size * 0.14;
    ctx.strokeStyle = SHIP_COLORS[i];
    ctx.lineWidth = 3;
    ctx.globalAlpha = 0.7;
    ctx.beginPath();
    for (let n = 0; n <= turn; n++) {
      let c = center(positionAt(i, n));
      if (n === turn && n > 0) c = between(positionAt(i, n - 1), positionAt(i, n), p);
      if (n) ctx.lineTo(c.x + off, c.y + off);
      else ctx.moveTo(c.x + off, c.y + off);
    }
    ctx.stroke();
    ctx.globalAlpha = 1;
  });

  // On the final beat, show every shot that was taken.
  if (holding) {
    for (const ring of state.rings) {
      if (ring.type !== 'fire') continue;
      const a = center(ring);
      const b = center(ring.target);
      ctx.strokeStyle = SHIP_COLORS[ring.by];
      ctx.lineWidth = 1.5;
      ctx.setLineDash([3, 5]);
      ctx.beginPath();
      ctx.moveTo(a.x, a.y);
      ctx.lineTo(b.x, b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      hexPath(ring.target, 0.5);
      ctx.stroke();
    }
  }

  state.ships.forEach((ship, i) => {
    const here = positionAt(i, turn);
    const before = turn > 0 ? positionAt(i, turn - 1) : here;
    if (!before.alive) return drawShip(center(here), SHIP_COLORS[i], false, 0.6);
    const dying = !here.alive;
    if (dying && p > 0.6) return drawShip(center(here), SHIP_COLORS[i], false);
    drawShip(between(before, here, p), SHIP_COLORS[i], true);
    if (holding && here.alive && state.winner === i) {
      const c = center(here);
      ctx.strokeStyle = `rgba(255,215,106,${0.5 + 0.4 * Math.sin(now / 250)})`;
      ctx.lineWidth = 2.5;
      ctx.beginPath();
      ctx.arc(c.x, c.y, geo.size * (0.75 + 0.08 * Math.sin(now / 250)), 0, TAU);
      ctx.stroke();
    }
  });

  label(holding ? `Final result · turn ${turns}` : `Replay · turn ${turn} of ${turns}`);
}

function frame(now) {
  if (G) {
    drawBackdrop(now);
    if (G.over && G.replay) drawReplay(now);
    else drawPlay(now);
    drawFx(now);
  }
  requestAnimationFrame(frame);
}

// ---------- what a hex means (hover on desktop, tap on a phone) ----------

function describe(h) {
  const { mem, state } = G;
  const rules = state.rules;
  const me = mem.me;
  const lines = [];
  const ago = (n) => (n === 0 ? 'this turn' : `${plural(n, 'turn')} ago`);
  const d = dist(h, me);
  if (d === 0) lines.push('<b>Your ship.</b>');

  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (age > ZONE_MAX_AGE || !(clue.area || [clue]).some((c) => key(c) === key(h))) continue;
    const far = age + (clue.type === 'jump' ? rules.JUMP_RANGE : 0);
    const here = clue.type === 'probe' ? 'in these hexes' : 'here';
    const reach = far === 0 ? 'It is still there.' : `It can be up to ${plural(far, 'hex')} from here now.`;
    if (clue.type === 'feed') lines.push(`<b>F${age}</b> A ship fed ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'fire') lines.push(`<b>G${age}</b> A ship fired the Big Gun from ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'jump') lines.push(`<b>J${age}</b> A ship jumped away from ${here} ${ago(age)}. ${reach}`);
    if (clue.type === 'probe') lines.push(`<b>P${age}</b> Your probe found a ship ${here} ${ago(age)}. ${age ? `It can be up to ${plural(age, 'hex')} outside them now.` : ''}`);
    if (clue.type === 'blast') lines.push(`<b>B${age}</b> A blast landed here ${ago(age)}.`);
  }
  let zones = 0;
  for (const clue of mem.clues) {
    const age = mem.turn - clue.turn;
    if (clue.type === 'blast' || age > ZONE_MAX_AGE || (clue.area || [clue]).some((c) => key(c) === key(h))) continue;
    if (zoneOf(rules, clue, mem.turn).some((z) => key(z) === key(h))) zones++;
  }
  if (zones) lines.push(`Inside ${plural(zones, 'zone')}: a ship you heard could be here.`);

  const star = mem.stars.get(key(h));
  if (star) lines.push(mem.wrecks.has(key(h))
    ? `Wreck of a destroyed ship. Feeding here gives ${star} energy, once.`
    : `Star. Feeding here gives ${star} energy, once.`);
  for (const probe of mem.probes) {
    if (!probe.found && mem.turn - probe.turn <= 1 && probe.area.some((c) => key(c) === key(h))) {
      lines.push(`Your probe found no ship here ${ago(mem.turn - probe.turn)}.`);
    }
  }
  if (mem.scorched.has(key(h))) lines.push('Scorched by a blast. Still passable.');

  for (const loud of mem.ownLoud) {
    if (key(loud) === key(h) && mem.turn - loud.turn <= ZONE_MAX_AGE) {
      const what = loud.type === 'feed' ? 'You fed here' : loud.type === 'jump' ? 'You jumped from here' : 'You fired from here';
      lines.push(`${what} ${ago(mem.turn - loud.turn)}. Its ring has travelled ${rules.RING_SPEED * (mem.turn - loud.turn)} hexes.`);
    }
  }

  if (d > 0) {
    let where = `${plural(d, 'hex')} from you`;
    if (d === 1) where += ' · you can move here';
    else if (d <= rules.JUMP_RANGE) where += ' · you can jump here';
    else if (d <= rules.GUN_RANGE) where += ' · in gun range';
    else where += ' · out of gun range';
    lines.push(`<i>${where}</i>`);
  }
  return lines;
}

function showTip() {
  const tip = $('tip');
  const h = hover || G.selected;
  if (!h || G.over) return (tip.style.display = 'none');
  tip.innerHTML = describe(h).map((l) => `<div>${l}</div>`).join('');
  tip.style.display = 'block';
  const c = center(h);
  const w = tip.offsetWidth;
  const ht = tip.offsetHeight;
  const x = Math.min(geo.w - w - 6, Math.max(6, c.x - w / 2));
  let y = c.y - geo.size * 1.2 - ht;
  if (y < 6) y = c.y + geo.size * 1.2;
  tip.style.left = x + 'px';
  tip.style.top = y + 'px';
}

// ---------- the action bar ----------

function options() {
  const { state, mem } = G;
  const rules = state.rules;
  const me = mem.me;
  const sel = G.selected;
  const can = (type) => !G.over && me.energy >= actionCost(rules, type);
  const d = sel ? dist(me, sel) : -1;
  return {
    move: !G.over && d === 1, // always allowed: a ship that cannot pay for it starves
    fire: can('fire') && d > rules.BLAST_RADIUS && d <= rules.GUN_RANGE, // never inside your own blast
    jump: can('jump') && d >= 2 && d <= rules.JUMP_RANGE,
    probe: !G.over && (!!G.probe || (d >= 1 && d <= rules.GUN_RANGE && me.energy >= actionCost(rules, 'move') + rules.PROBE_COST)),
    feed: !G.over && mem.stars.has(key(me)),
  };
}

function refresh() {
  const { state, mem } = G;
  const rules = state.rules;
  $('turn').textContent = state.turn;
  $('energy').textContent = Math.max(0, mem.me.energy);
  $('energy').classList.toggle('low', mem.me.energy <= 3);
  $('alive').textContent = G.over ? state.ships.filter((s) => s.alive).length : mem.aliveCount;
  $('debug').classList.toggle('on', showAll);

  const opt = options();
  const sel = G.selected;
  const star = mem.stars.get(key(mem.me));
  const d = sel ? dist(mem.me, sel) : -1;
  const notes = {
    move: opt.move ? `−${actionCost(rules, 'move') + (G.probe ? rules.PROBE_COST : 0)} · silent` : G.probe ? 'tap next to you' : 'tap a hex',
    jump: opt.jump ? `−${actionCost(rules, 'jump')} · loud` : `2–${rules.JUMP_RANGE} hexes`,
    probe: G.probe ? 'armed · now move' : opt.probe ? `−${rules.PROBE_COST} · silent` : `range ${rules.GUN_RANGE}`,
    fire: opt.fire
      ? `−${actionCost(rules, 'fire')} · loud`
      : d > rules.GUN_RANGE ? 'out of range' : d >= 0 && d <= rules.BLAST_RADIUS ? 'too close' : `range ${rules.GUN_RANGE}`,
    feed: star ? `+${star - rules.HUNGER} · loud` : 'on a star',
  };
  for (const id of ['move', 'jump', 'probe', 'fire', 'feed']) {
    $(id).disabled = !opt[id];
    $(id).querySelector('small').textContent = notes[id];
  }
  $('move').classList.toggle('go', opt.move);
  $('fire').classList.toggle('go', opt.fire && !opt.move && !opt.jump && !G.probe);
  $('probe').classList.toggle('armed', !!G.probe);
  $('feed').classList.toggle('go', opt.feed && !sel);

  $('log').innerHTML = G.log.slice(0, 3).map((l) => `<div>${l}</div>`).join('');
  showTip();
}

function play(action) {
  if (G.over) return;
  const { state, mem, bots } = G;
  const was = { q: mem.me.q, r: mem.me.r };
  if (G.probe && action.type === 'move') action = { ...action, probe: G.probe };
  G.probe = null;
  const actions = [action, ...bots.map((bot, i) => (state.ships[i + 1].alive ? bot.act() : null))];
  const obs = step(state, actions);
  bots.forEach((bot, i) => bot.observe(obs[i + 1]));
  const mine = obs[0];
  const before = mem.aliveCount;
  const known = mem.clues.length;
  mem.observe(mine);
  G.fresh = new Set(mem.clues.slice(known));
  G.from = was;
  G.turnAt = performance.now();

  const lines = [];
  const own = mine.own;
  if (own.type === 'feed') {
    lines.push(`You fed and gained ${own.gained}. Your ring is spreading.`);
    burst(mine.me, '255,196,64');
    burst(mine.me, '255,255,255', 150);
  }
  if (own.type === 'fire') {
    lines.push(mine.deaths ? 'You fired. A ship died this turn.' : 'You fired. Nobody died. They will hear it.');
    shot(mine.me, own, SHIP_COLORS[0]);
    if (mine.deaths) burst(own, '255,255,255', 400);
    for (const w of own.wrecks || []) lines.push(`It left a wreck worth ${w.energy} energy.`);
  }
  if (own.type === 'jump') {
    lines.push('You jumped. They will hear where you left from, not where you landed.');
    burst(own.from, CLUE.jump.color);
  }
  if (own.probe) {
    lines.push(own.probe.found ? 'Your probe found a ship (P mark).' : 'Your probe found nothing there.');
    addFx('beam', { from: was, to: own.probe, color: 'rgb(120,230,170)' }, 400);
    burst(own.probe, CLUE.probe.color, 150);
  }
  for (const clue of mine.clues) {
    const d = dist(clue, mine.me);
    const age = mine.turn - clue.turn;
    const where = d === 0 ? 'on your hex' : `${plural(d, 'hex')} away`;
    const when = age === 0 ? 'this turn' : `${plural(age, 'turn')} ago`;
    if (clue.type === 'blast') {
      lines.push(`A blast landed ${where}, ${when}.${(clue.wrecks || []).length ? ' It left a wreck.' : ''}`);
      addFx('blast', { h: clue }, 800, 100);
      if (d <= 3) addFx('flash', {}, 600, 100);
    } else {
      lines.push(`Someone ${CLUE[clue.type].did} ${d === 0 || clue.type === 'feed' ? where : 'from ' + where}, ${when}.`);
      burst(clue, CLUE[clue.type].color, 100);
    }
  }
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

function record(won) {
  let s = { games: 0, wins: 0, streak: 0, best: 0 };
  try {
    s = { ...s, ...JSON.parse(localStorage.getItem('darkforest.record') || '{}') };
  } catch { /* first game, or storage unavailable */ }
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
  const me = state.ships[0];
  if (firstTime) {
    G.result = record(me.alive);
    buildReplay();
    if (!me.alive) {
      addFx('blast', { h: me }, 900);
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
      .filter(({ a }) => a && a.type === 'fire' && dist(a, me) <= state.rules.BLAST_RADIUS);
    title = 'You were destroyed';
    why = `${SHIP_NAMES[killers[0].i]} found you on turn ${me.diedTurn}.`;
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
      if (wasAlive) nearest = Math.min(nearest, dist(p, a));
    });
    if (nearest <= state.rules.BLAST_RADIUS) kills++;
    shots.push(nearest <= state.rules.BLAST_RADIUS
      ? `Turn ${h.turn}: your shot was a kill.`
      : `Turn ${h.turn}: your shot landed ${plural(nearest, 'hex')} from the nearest ship.`);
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
  $('sheet').innerHTML = `
    <h2>${title}</h2>
    <p>${why}</p>${badge}
    <div class="stats">${stats}</div>
    <ul>${[...shots, ...fate].map((s) => `<li>${s}</li>`).join('')}</ul>
    <button id="again">${me.alive ? 'Play again' : 'New game'}</button>`;
  openSheet(true);
  $('again').onclick = newGame;
}

function showRules() {
  const r = G.state.rules;
  $('sheet').classList.remove('win');
  $('sheet').innerHTML = `
    <h2>How to play</h2>
    <ul>
      <li>You are the blue ship. Two bots are hidden on the map and play by the same rules. Last ship alive wins.</li>
      <li>Every turn you must Move, Jump, Feed or Fire. You cannot stay still. Every turn costs ${r.HUNGER} energy whatever you do, and firing costs ${r.FIRE_COST} more. Reach 0 and you starve. Only feeding on a star gives energy, and each star can be eaten once.</li>
      <li><b>Move</b> is silent. <b>Feed</b>, <b>Fire</b> and <b>Jump</b> are loud: a ring spreads from your hex at ${r.RING_SPEED} hexes a turn, and whoever it reaches learns what happened and where, but not who.</li>
      <li>When a ring reaches you, a marker appears (F fed, G gun fired from here, B blast landed here, J jumped away from here) with its age in turns. The shaded zone is where that ship could be by now. Point at or tap any hex to read what you know about it.</li>
      <li><b>Fire</b> reaches ${r.GUN_RANGE} hexes and destroys the target hex and its neighbours, including stars. It lands this turn, after everyone has moved.</li>
      <li><b>Jump</b> takes you 2 to ${r.JUMP_RANGE} hexes in one turn for ${r.JUMP_COST} extra energy. Others hear where you left from, not where you landed.</li>
      <li><b>Probe</b>: tap a hex in gun range, tap Probe to arm it, then Move. For ${r.PROBE_COST} extra energy you learn whether a ship is on that hex or its neighbours. Nobody hears it.</li>
      <li>A destroyed ship leaves a <b>wreck</b>: a grey star holding its energy. Everyone who hears the blast learns where it is.</li>
    </ul>
    <button id="close">Close</button>`;
  openSheet(false);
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

$('move').onclick = () => play({ type: 'move', ...G.selected });
$('fire').onclick = () => play({ type: 'fire', ...G.selected });
$('feed').onclick = () => play({ type: 'feed' });
$('jump').onclick = () => play({ type: 'jump', ...G.selected });
$('probe').onclick = () => {
  G.probe = G.probe ? null : G.selected;
  G.selected = null;
  refresh();
};
$('help').onclick = showRules;
$('debug').onclick = () => {
  showAll = !showAll;
  refresh();
};

window.addEventListener('resize', resize);
newGame();
resize();
requestAnimationFrame(frame);
if (new URLSearchParams(location.search).has('debug')) window.G = () => G;
