// The rules of the game. No drawing, no input, no bot logic.
// See GLOSSARY.md for the vocabulary used here.

import { key, unkey, dist, ball, onBoard, boardHexes, makeRng } from './hex.js';

// Every tunable number lives here.
export const RULES = {
  BOARD_RADIUS: 5, // 6 hexes to a side, 91 hexes
  STAR_COUNT: 14,
  STAR_SIZES: [5, 5, 7, 7, 10], // drawn at random. Smaller stars (3/5/8) starved most ships before any hunt began
  MIN_STAR_GAP: 2,
  MIN_START_DISTANCE: 5,
  START_ENERGY: 12, // raised from 10 with the dearer gun, to hold starving down
  HUNGER: 1, // paid every turn, whatever you do
  MOVE_COST: 0, // measured: at 1, starving killed 0.8 ships a game; at 0, 0.16
  JUMP_COST: 2, // measured: at 2 a bot that jumps still wins about 2 points more; at 3 it is no better off
  JUMP_RANGE: 3,
  PROBE_COST: 1, // on top of the Move it rides along with. Measured: as an action of its own, at any cost, it made bots lose
  FIRE_COST: 5, // measured: each point costs about 0.3 shots a game and adds about 0.1 starvings
  GUN_RANGE: 6, // the probe reaches as far as the gun
  BLAST_RADIUS: 1, // the probe looks at the same seven hexes a blast would destroy
  WRECK_MIN: 4, // a destroyed ship leaves at least this much energy behind
  RING_SPEED: 3, // hexes per turn; ships move 1
};

// 'idle' is not something a ship can choose. It is what an action that
// breaks the rules turns into, and it costs the same as a Move.
const EXTRA = { fire: 'FIRE_COST', jump: 'JUMP_COST' };
export const actionCost = (rules, type) =>
  rules.HUNGER +
  (type === 'feed' ? 0 : rules.MOVE_COST + (rules[EXTRA[type]] || 0));

// The hexes the ship behind a clue could be on at the end of `turn`.
// A jump is heard from where the ship left, so it could have landed some way
// off. A probe's clue covers the hexes it looked at (`area`).
export function zoneOf(rules, clue, turn) {
  const reach = turn - clue.turn + (clue.type === 'jump' ? rules.JUMP_RANGE : 0);
  if (reach < 0) return [];
  const seen = new Map();
  for (const c of clue.area || [clue]) {
    for (const h of ball(c, reach, rules.BOARD_RADIUS)) seen.set(key(h), h);
  }
  return [...seen.values()];
}

export function createGame(seed, shipCount = 3, overrides = {}) {
  const rules = { ...RULES, ...overrides };
  const R = rules.BOARD_RADIUS;
  const rng = makeRng(seed);
  const all = boardHexes(R);

  for (let attempt = 0; attempt < 500; attempt++) {
    // Stars
    const stars = new Map();
    const starHexes = [];
    for (let tries = 0; starHexes.length < rules.STAR_COUNT && tries < 2000; tries++) {
      const h = rng.pick(all);
      if (starHexes.every((s) => dist(s, h) >= rules.MIN_STAR_GAP)) {
        starHexes.push(h);
        stars.set(key(h), rng.pick(rules.STAR_SIZES));
      }
    }

    // Ships: one per equal slice of the board, away from the centre,
    // far from each other, each with food within reach.
    const starts = [];
    const offset = rng() * Math.PI * 2;
    for (let i = 0; i < shipCount; i++) {
      const options = all.filter((h) => {
        if (stars.has(key(h)) || dist(h, { q: 0, r: 0 }) < 3) return false;
        const x = h.q + h.r / 2;
        const y = h.r * 0.866;
        const angle = (Math.atan2(y, x) - offset + Math.PI * 4) % (Math.PI * 2);
        if (Math.floor(angle / ((Math.PI * 2) / shipCount)) !== i) return false;
        if (!starts.every((s) => dist(s, h) >= rules.MIN_START_DISTANCE)) return false;
        return starHexes.some((s) => dist(s, h) <= 3);
      });
      if (!options.length) break;
      starts.push(rng.pick(options));
    }
    if (starts.length < shipCount) continue;

    return {
      rules,
      seed,
      turn: 0,
      stars,
      initialStars: new Map(stars), // for the end-of-game replay
      wrecks: new Set(), // star hexes that are the remains of a ship
      scorched: new Set(),
      ships: starts.map((h, id) => ({
        id,
        q: h.q,
        r: h.r,
        energy: rules.START_ENERGY,
        alive: true,
        diedTurn: null,
        cause: null,
        path: [{ q: h.q, r: h.r }],
      })),
      rings: [], // every loud action, kept for the whole game
      history: [], // one entry per turn, for the end-of-game reveal
      over: false,
      winner: null,
    };
  }
  throw new Error('Could not lay out a board for seed ' + seed);
}

// What a ship knows before the first turn. The star map is public.
export function initialView(state, id) {
  const me = state.ships[id];
  return {
    rules: state.rules,
    id,
    me: { q: me.q, r: me.r, energy: me.energy, alive: true },
    stars: [...state.stars.entries()],
    aliveCount: state.ships.length,
  };
}

function cleanAction(state, ship, action) {
  const rules = state.rules;
  const R = rules.BOARD_RADIUS;
  // Every ship must Move, Jump, Feed or Fire each turn. There is no standing still.
  const a = action || {};
  const idle = { type: 'idle' };
  const d = a.q === undefined ? -1 : dist(ship, a);
  const ok = d >= 0 && onBoard(a, R) && ship.energy >= actionCost(rules, a.type);
  switch (a.type) {
    case 'move': {
      // Always allowed: a ship that cannot pay for it starves.
      if (d !== 1 || !onBoard(a, R)) return idle;
      const move = { type: 'move', q: a.q, r: a.r };
      // A probe rides along with a Move. Its range is measured from where the ship starts.
      const p = a.probe;
      const far = p ? dist(ship, p) : -1;
      if (p && onBoard(p, R) && far >= 1 && far <= rules.GUN_RANGE &&
          ship.energy >= actionCost(rules, 'move') + rules.PROBE_COST) {
        move.probe = { q: p.q, r: p.r };
      }
      return move;
    }
    case 'jump':
      return ok && d >= 2 && d <= rules.JUMP_RANGE ? { type: 'jump', q: a.q, r: a.r } : idle;
    case 'feed':
      return state.stars.has(key(ship)) ? { type: 'feed' } : idle;
    case 'fire':
      return ok && d <= rules.GUN_RANGE ? { type: 'fire', q: a.q, r: a.r } : idle;
    default:
      return idle;
  }
}

// Play one turn. `actions[id]` is each ship's secret choice.
// Returns one observation per ship: everything that ship is allowed to know.
export function step(state, actions) {
  const rules = state.rules;
  const R = rules.BOARD_RADIUS;
  state.turn += 1;
  const turn = state.turn;
  const acting = state.ships.filter((s) => s.alive);
  const done = new Map();

  // A loud action leaves a ring.
  const ring = (type, at, ship, more = {}) => {
    state.rings.push({ type, q: at.q, r: at.r, turn, by: ship.id, heard: new Set(), ...more });
  };
  const removeStar = (k) => {
    state.stars.delete(k);
    state.wrecks.delete(k);
  };

  // 1. Everyone pays, then everyone moves. A jump is heard from where it left.
  for (const ship of acting) {
    const a = cleanAction(state, ship, actions[ship.id]);
    done.set(ship.id, a);
    ship.energy -= actionCost(rules, a.type) + (a.probe ? rules.PROBE_COST : 0);
    if (a.type === 'jump') {
      a.from = { q: ship.q, r: ship.r };
      ring('jump', ship, ship);
    }
    if (a.type === 'move' || a.type === 'jump') {
      ship.q = a.q;
      ship.r = a.r;
    }
    ship.path.push({ q: ship.q, r: ship.r });
  }

  // 2. Feeding. Ships sharing a star in the same turn split it.
  const meals = new Map();
  for (const ship of acting) {
    if (done.get(ship.id).type !== 'feed') continue;
    const k = key(ship);
    if (!meals.has(k)) meals.set(k, []);
    meals.get(k).push(ship);
  }
  for (const [k, eaters] of meals) {
    const share = Math.max(1, Math.floor(state.stars.get(k) / eaters.length));
    removeStar(k);
    for (const ship of eaters) {
      ship.energy += share;
      done.get(ship.id).gained = share;
      ring('feed', ship, ship);
    }
  }

  // 3. Fire. All blasts land together, so two ships can kill each other.
  const blasted = new Set();
  const blastRings = [];
  for (const ship of acting) {
    const a = done.get(ship.id);
    if (a.type !== 'fire') continue;
    ring('fire', ship, ship, { target: { q: a.q, r: a.r } });
    // The blast itself is also loud, so near misses are heard by their target.
    const blastRing = {
      type: 'blast', q: a.q, r: a.r, turn, by: ship.id,
      target: { q: a.q, r: a.r }, wrecks: [], heard: new Set(),
    };
    state.rings.push(blastRing);
    blastRings.push(blastRing);
    a.wrecks = blastRing.wrecks;
    for (const h of ball(a, rules.BLAST_RADIUS, R)) blasted.add(key(h));
  }
  const deaths = [];
  for (const k of blasted) {
    state.scorched.add(k);
    removeStar(k);
  }
  // A destroyed ship leaves a wreck: a new star holding what it carried.
  // Everyone who hears the blast learns where the wreck is.
  const wrecks = [];
  for (const ship of acting) {
    if (!blasted.has(key(ship))) continue;
    ship.alive = false;
    ship.diedTurn = turn;
    ship.cause = 'blast';
    deaths.push(ship.id);
    const k = key(ship);
    const energy = Math.max(rules.WRECK_MIN, ship.energy) + (state.wrecks.has(k) ? state.stars.get(k) : 0);
    state.stars.set(k, energy);
    state.wrecks.add(k);
  }
  for (const k of state.wrecks) {
    if (!blasted.has(k)) continue;
    const w = { ...unkey(k), energy: state.stars.get(k) };
    wrecks.push(w);
    for (const b of blastRings) if (dist(b, w) <= rules.BLAST_RADIUS) b.wrecks.push(w);
  }

  // 4. Starvation.
  for (const ship of acting) {
    if (ship.alive && ship.energy <= 0) {
      ship.alive = false;
      ship.diedTurn = turn;
      ship.cause = 'starve';
      deaths.push(ship.id);
    }
  }

  // 5. Probes. Silent: only the ship that sent it learns anything, and only
  // whether some other ship is in those seven hexes once everyone has moved.
  for (const ship of acting) {
    const a = done.get(ship.id);
    if (!a.probe) continue;
    a.probe.found = state.ships.some((s) => s.alive && s.id !== ship.id && dist(s, a.probe) <= rules.BLAST_RADIUS);
  }

  const alive = state.ships.filter((s) => s.alive);
  state.history.push({
    turn,
    actions: state.ships.map((s) => done.get(s.id) || null),
    positions: state.ships.map((s) => ({ q: s.q, r: s.r, alive: s.alive })),
    deaths,
    wrecks,
  });
  if (alive.length <= 1) {
    state.over = true;
    state.winner = alive.length ? alive[0].id : null;
  }

  // 6. Hand each ship what it is allowed to know.
  return state.ships.map((ship) => {
    const obs = {
      turn,
      me: { q: ship.q, r: ship.r, energy: ship.energy, alive: ship.alive },
      own: done.get(ship.id) || null,
      clues: [],
      here: state.stars.get(key(ship)) || 0, // a ship always sees the star it is standing on
      aliveCount: alive.length,
      deaths: deaths.length,
    };
    if (!ship.alive) return obs;
    for (const r of state.rings) {
      if (r.by === ship.id || r.heard.has(ship.id)) continue;
      if (rules.RING_SPEED * (turn - r.turn) >= dist(ship, r)) {
        r.heard.add(ship.id);
        obs.clues.push({
          type: r.type, q: r.q, r: r.r, turn: r.turn,
          target: r.target, wrecks: r.wrecks,
        });
      }
    }
    return obs;
  });
}

export { key, unkey };
