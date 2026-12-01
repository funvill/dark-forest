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
  START_ENERGY: 10,
  HUNGER: 1, // paid every turn, whatever you do
  MOVE_COST: 1,
  FIRE_COST: 3,
  DECOYS: 2, // each ship carries this many for the whole game
  DECOY_COST: 0, // measured: any energy cost made bots that used decoys lose more often
  DECOY_RANGE: 3, // how far away the star you flare can be
  GUN_RANGE: 6,
  BLAST_RADIUS: 1,
  RING_SPEED: 3, // hexes per turn; ships move 1
};

export const actionCost = (rules, type) =>
  rules.HUNGER +
  (type === 'move' ? rules.MOVE_COST : type === 'fire' ? rules.FIRE_COST : 0);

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
      scorched: new Set(),
      ships: starts.map((h, id) => ({
        id,
        q: h.q,
        r: h.r,
        energy: rules.START_ENERGY,
        decoys: rules.DECOYS,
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
    me: { q: me.q, r: me.r, energy: me.energy, alive: true, decoys: me.decoys },
    stars: [...state.stars.entries()],
    aliveCount: state.ships.length,
  };
}

// A decoy rides along with a Move or a Wait: it costs energy but not the turn.
function cleanDecoy(state, ship, action, base) {
  const rules = state.rules;
  const d = action && action.decoy;
  if (!d || ship.decoys < 1 || (base.type !== 'move' && base.type !== 'wait')) return base;
  if (!onBoard(d, rules.BOARD_RADIUS) || !state.stars.has(key(d))) return base;
  const far = dist(ship, d);
  if (far < 1 || far > rules.DECOY_RANGE) return base;
  if (ship.energy < actionCost(rules, base.type) + rules.DECOY_COST) return base;
  return { ...base, decoy: { q: d.q, r: d.r } };
}

function cleanAction(state, ship, action) {
  const rules = state.rules;
  const R = rules.BOARD_RADIUS;
  const a = action || { type: 'wait' };
  const wait = { type: 'wait' };
  if (ship.energy < actionCost(rules, a.type)) return wait;
  switch (a.type) {
    case 'move':
      return onBoard(a, R) && dist(ship, a) === 1 ? { type: 'move', q: a.q, r: a.r } : wait;
    case 'feed':
      return state.stars.has(key(ship)) ? { type: 'feed' } : wait;
    case 'fire':
      return onBoard(a, R) && dist(ship, a) <= rules.GUN_RANGE ? { type: 'fire', q: a.q, r: a.r } : wait;
    default:
      return wait;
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

  // 1. Everyone pays, then everyone moves.
  for (const ship of acting) {
    const a = cleanDecoy(state, ship, actions[ship.id], cleanAction(state, ship, actions[ship.id]));
    done.set(ship.id, a);
    ship.energy -= actionCost(rules, a.type) + (a.decoy ? rules.DECOY_COST : 0);
    if (a.type === 'move') {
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
    state.stars.delete(k);
    for (const ship of eaters) {
      ship.energy += share;
      done.get(ship.id).gained = share;
      state.rings.push({ type: 'feed', q: ship.q, r: ship.r, turn, by: ship.id, heard: new Set() });
    }
  }

  // 3. Decoys. A decoy makes a star flare as if a ship had fed on it. The
  // ring it sends is indistinguishable from a real Feed, and the star survives.
  for (const ship of acting) {
    const a = done.get(ship.id);
    if (!a.decoy) continue;
    ship.decoys -= 1;
    state.rings.push({ type: 'feed', q: a.decoy.q, r: a.decoy.r, turn, by: ship.id, fake: true, heard: new Set() });
  }

  // 4. Fire. All blasts land together, so two ships can kill each other.
  const blasted = new Set();
  for (const ship of acting) {
    const a = done.get(ship.id);
    if (a.type !== 'fire') continue;
    state.rings.push({
      type: 'fire', q: ship.q, r: ship.r, turn, by: ship.id,
      target: { q: a.q, r: a.r }, heard: new Set(),
    });
    // The blast itself is also loud, so near misses are heard by their target.
    state.rings.push({
      type: 'blast', q: a.q, r: a.r, turn, by: ship.id,
      target: { q: a.q, r: a.r }, heard: new Set(),
    });
    for (const h of ball(a, rules.BLAST_RADIUS, R)) blasted.add(key(h));
  }
  const deaths = [];
  for (const k of blasted) {
    state.scorched.add(k);
    state.stars.delete(k);
  }
  for (const ship of acting) {
    if (blasted.has(key(ship))) {
      ship.alive = false;
      ship.diedTurn = turn;
      ship.cause = 'blast';
      deaths.push(ship.id);
    }
  }

  // 5. Starvation.
  for (const ship of acting) {
    if (ship.alive && ship.energy <= 0) {
      ship.alive = false;
      ship.diedTurn = turn;
      ship.cause = 'starve';
      deaths.push(ship.id);
    }
  }

  const alive = state.ships.filter((s) => s.alive);
  state.history.push({
    turn,
    actions: state.ships.map((s) => done.get(s.id) || null),
    positions: state.ships.map((s) => ({ q: s.q, r: s.r, alive: s.alive })),
    deaths,
  });
  if (alive.length <= 1) {
    state.over = true;
    state.winner = alive.length ? alive[0].id : null;
  }

  // 6. Hand each ship what it is allowed to know.
  return state.ships.map((ship) => {
    const obs = {
      turn,
      me: { q: ship.q, r: ship.r, energy: ship.energy, alive: ship.alive, decoys: ship.decoys },
      own: done.get(ship.id) || null,
      clues: [],
      here: state.stars.get(key(ship)) || 0, // a ship always sees the star it is standing on
      aliveCount: alive.length,
      deaths: deaths.length,
    };
    if (!ship.alive) return obs;
    for (const ring of state.rings) {
      if (ring.by === ship.id || ring.heard.has(ship.id)) continue;
      if (rules.RING_SPEED * (turn - ring.turn) >= dist(ship, ring)) {
        ring.heard.add(ship.id);
        obs.clues.push({ type: ring.type, q: ring.q, r: ring.r, turn: ring.turn, target: ring.target });
      }
    }
    return obs;
  });
}

export { key, unkey };
