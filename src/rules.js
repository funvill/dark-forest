// The rules of the game. No drawing, no input, no bot logic.
// See GLOSSARY.md for the vocabulary used here.

import { DIRS, key, unkey, dist, ball, onBoard, boardHexes, makeRng } from './hex.js';

// Every tunable number lives here.
export const RULES = {
  BOARD_RADIUS: 5, // 6 hexes to a side, 91 hexes
  STAR_COUNT: 18, // a multiple of 3: the board is the same seen from each third
  STAR_SIZES: [5, 5, 7, 7, 10], // drawn at random, the same for all three copies of a star
  CENTER_STAR: 15, // one rich star in the middle, the same distance from every third. 0 for none
  MIN_STAR_GAP: 2,
  REGROW_TURNS: 10, // a star that was fed on comes back this many turns later. 0 for never
  REGROW_SHARE: 0.5, // at this much of its first size, every time
  START_BAND: 2, // a ship may start on the edge or the row inside it: the outer two rows
  START_ENERGY: 12,
  HUNGER: 1, // paid every turn, whatever you do
  MOVE_COST: 0, // measured: at 1, starving killed 0.8 ships a game; at 0, 0.16
  JUMP_COST: 2,
  JUMP_RANGE: 2, // a jump is exactly this far when it is 2. A ship cannot jump two turns running
  FIRE_COST: 5,
  GUN_RANGE: 6, // in any direction
  QUIET_TURNS: 3, // nobody can fire during the first turns of the game
  BLAST_LENGTH: 3, // the target hex and the two hexes behind it, away from the shooter
  WRECK_MIN: 4, // a destroyed ship leaves at least this much energy behind
  TRAIL_TURNS: 5, // a trail can be read for this many turns, then it is gone
  RING_SPEED: 3, // hexes per turn; ships move 1
};

// The boards a game can be played on. The first is the default. Stars are
// scaled to keep about one hex in five a star, and bigger boards hold more ships.
export const SIZES = [
  { name: 'Small', hexes: 91, ships: 2, rules: { BOARD_RADIUS: 5, STAR_COUNT: 18 } },
  { name: 'Medium', hexes: 169, ships: 4, rules: { BOARD_RADIUS: 7, STAR_COUNT: 33 } },
  { name: 'Large', hexes: 271, ships: 6, rules: { BOARD_RADIUS: 9, STAR_COUNT: 54 } },
];

// 'idle' is not something a ship can choose. It is what an action that
// breaks the rules turns into, and it costs the same as a Move.
const EXTRA = { fire: 'FIRE_COST', jump: 'JUMP_COST' };
export const actionCost = (rules, type) =>
  rules.HUNGER +
  (type === 'feed' ? 0 : rules.MOVE_COST + (rules[EXTRA[type]] || 0));

// What a star is worth each time it grows back.
export const regrowSize = (rules, first) => Math.floor(first * rules.REGROW_SHARE);

// The hexes a shot destroys: the target, then the hexes behind it as seen
// from the shooter. Fired straight along one of the six lines of the board,
// those are the next hexes on that line. Fired at any other angle, they are
// the two hexes touching the far side of the target. The first is the
// target, and only the target is left scorched.
export function blastHexes(rules, from, target) {
  const dq = target.q - from.q;
  const dr = target.r - from.r;
  const n = dist(from, target);
  if (!n) return [];
  const more = rules.BLAST_LENGTH - 1;
  let behind;
  if (dq === 0 || dr === 0 || dq + dr === 0) {
    behind = Array.from({ length: more }, (_, i) => ({ q: target.q + (dq / n) * (i + 1), r: target.r + (dr / n) * (i + 1) }));
  } else {
    const far = (h) => {
      const a = h.q - from.q;
      const b = h.r - from.r;
      return a * a + b * b + a * b; // straight-line distance, squared
    };
    behind = DIRS.map(([a, b]) => ({ q: target.q + a, r: target.r + b })).sort((x, y) => far(y) - far(x)).slice(0, more);
  }
  return [{ q: target.q, r: target.r }, ...behind].filter((h) => onBoard(h, rules.BOARD_RADIUS));
}

// Every hex a ship at `from` may fire on.
export const gunTargets = (rules, from) =>
  ball(from, rules.GUN_RANGE, rules.BOARD_RADIUS).filter((h) => h.q !== from.q || h.r !== from.r);

// The hexes the ship behind a clue could be on at the end of `turn`.
// A jump is heard from where the ship left, so it could have landed some way off.
export function zoneOf(rules, clue, turn) {
  const reach = turn - clue.turn + (clue.type === 'jump' ? rules.JUMP_RANGE : 0);
  return reach < 0 ? [] : ball(clue, reach, rules.BOARD_RADIUS);
}

const turnThird = (h) => ({ q: -h.q - h.r, r: h.q }); // a third of a turn about the centre

// Lays out the stars. The ships are not on the board yet: see `place`.
export function createGame(seed, shipCount = 3, overrides = {}) {
  const rules = { ...RULES, ...overrides };
  const R = rules.BOARD_RADIUS;
  const rng = makeRng(seed);
  const all = boardHexes(R).filter((h) => h.q || h.r);

  for (let attempt = 0; attempt < 500; attempt++) {
    // Stars come in threes, so no third of the board is richer than another.
    const stars = new Map();
    const starHexes = [];
    const extra = rules.CENTER_STAR ? 1 : 0;
    if (extra) {
      starHexes.push({ q: 0, r: 0 });
      stars.set('0,0', rules.CENTER_STAR);
    }
    for (let tries = 0; starHexes.length < rules.STAR_COUNT + extra && tries < 2000; tries++) {
      const h = rng.pick(all);
      const trio = [h, turnThird(h), turnThird(turnThird(h))];
      const size = rng.pick(rules.STAR_SIZES);
      const clear = trio.every((a, i) =>
        starHexes.every((s) => dist(s, a) >= rules.MIN_STAR_GAP) &&
        trio.every((b, j) => i === j || dist(a, b) >= rules.MIN_STAR_GAP));
      if (!clear) continue;
      for (const a of trio) {
        starHexes.push(a);
        stars.set(key(a), size);
      }
    }
    if (starHexes.length < rules.STAR_COUNT + extra) continue;

    return {
      rules,
      seed,
      rng,
      turn: 0,
      placed: false,
      stars,
      initialStars: new Map(stars), // the first size of every star, and for the end-of-game replay
      regrow: new Map(), // hex key -> the turn a fed-on star comes back
      wrecks: new Set(), // star hexes that are the remains of a ship
      scorched: new Set(), // hexes the Big Gun was aimed at: nothing can enter them again
      burnt: new Set(), // the other hexes a blast went through. Only for show
      trails: new Map(), // hex key -> for each ship, the last turn it stood there
      ships: Array.from({ length: shipCount }, (_, id) => ({
        id,
        q: null,
        r: null,
        energy: rules.START_ENERGY,
        alive: true,
        diedTurn: null,
        cause: null,
        lastJump: null, // the turn it last jumped
        path: [],
      })),
      rings: [], // every loud action, kept for the whole game
      history: [], // one entry per turn, for the end-of-game reveal
      over: false,
      winner: null,
    };
  }
  throw new Error('Could not lay out a board for seed ' + seed);
}

// What everyone can see before choosing where to start.
export const setupView = (state) => ({ rules: state.rules, stars: [...state.stars.entries()], ships: state.ships.length });

// Where a ship may start: near the edge, and not on a star.
export function startHexes(rules, stars) {
  const R = rules.BOARD_RADIUS;
  const has = (k) => (stars instanceof Map ? stars.has(k) : stars.some(([s]) => s === k));
  return boardHexes(R).filter((h) => dist(h, { q: 0, r: 0 }) > R - rules.START_BAND && !has(key(h)));
}

const leaveTrail = (state, ship) => {
  const k = key(ship);
  if (!state.trails.has(k)) state.trails.set(k, state.ships.map(() => null));
  state.trails.get(k)[ship.id] = state.turn;
};

// The latest turn a ship other than `id` stood on `h`, or null. A trail fades.
const trailAt = (state, h, id) => {
  const marks = state.trails.get(key(h));
  let latest = null;
  if (marks) marks.forEach((t, i) => {
    if (i !== id && t !== null && (latest === null || t > latest)) latest = t;
  });
  return latest !== null && state.turn - latest <= state.rules.TRAIL_TURNS ? latest : null;
};

// Every ship secretly picks its starting hex, all at once. A pick that
// breaks the rules is replaced by a legal hex chosen at random. No two ships
// start on the same hex: if picks clash, the later ship is moved to a free one.
export function place(state, picks) {
  const legal = startHexes(state.rules, state.stars);
  const free = new Set(legal.map(key));
  for (const ship of state.ships) {
    const p = picks[ship.id];
    const h = p && free.has(key(p)) ? p : state.rng.pick(legal.filter((x) => free.has(key(x))));
    free.delete(key(h));
    ship.q = h.q;
    ship.r = h.r;
    ship.path = [{ q: h.q, r: h.r }];
    leaveTrail(state, ship);
  }
  state.placed = true;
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
  const open = d >= 0 && onBoard(a, R) && !state.scorched.has(key(a)); // a scorched hex cannot be entered
  switch (a.type) {
    case 'move':
      // Always allowed: a ship that cannot pay for it starves.
      if (d === 1 && onBoard(a, R) && !open) return { type: 'idle', blocked: { q: a.q, r: a.r } }; // it finds out the hard way
      return d === 1 && open ? { type: 'move', q: a.q, r: a.r } : idle;
    case 'jump': {
      // May pass over a scorched hex, but not land on one. Not two turns running.
      const fits = ok && d >= 2 && d <= rules.JUMP_RANGE && ship.lastJump !== state.turn - 1;
      if (fits && !open) return { type: 'idle', blocked: { q: a.q, r: a.r } };
      return fits ? { type: 'jump', q: a.q, r: a.r } : idle;
    }
    case 'feed':
      return state.stars.has(key(ship)) ? { type: 'feed' } : idle;
    case 'fire': // nobody fires during the quiet opening
      return ok && d >= 1 && d <= rules.GUN_RANGE && state.turn > rules.QUIET_TURNS ? { type: 'fire', q: a.q, r: a.r } : idle;
    default:
      return idle;
  }
}

// Play one turn. `actions[id]` is each ship's secret choice.
// Returns one observation per ship: everything that ship is allowed to know.
export function step(state, actions) {
  if (!state.placed) throw new Error('Ships must be placed before the first turn');
  const rules = state.rules;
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
    ship.energy -= actionCost(rules, a.type);
    if (a.type === 'jump') {
      a.from = { q: ship.q, r: ship.r };
      ship.lastJump = turn;
      ring('jump', ship, ship);
    }
    if (a.type === 'move' || a.type === 'jump') {
      ship.q = a.q;
      ship.r = a.r;
    }
    ship.path.push({ q: ship.q, r: ship.r });
    leaveTrail(state, ship); // every hex a ship stands on remembers it
  }

  // 2. Feeding. Ships sharing a star in the same turn split it. A star that
  // was there at the start of the game grows back later; a wreck does not.
  const meals = new Map();
  for (const ship of acting) {
    if (done.get(ship.id).type !== 'feed') continue;
    const k = key(ship);
    if (!meals.has(k)) meals.set(k, []);
    meals.get(k).push(ship);
  }
  for (const [k, eaters] of meals) {
    const share = Math.max(1, Math.floor(state.stars.get(k) / eaters.length));
    const wasWreck = state.wrecks.has(k);
    removeStar(k);
    if (rules.REGROW_TURNS && !wasWreck && regrowSize(rules, state.initialStars.get(k) || 0) > 0) {
      state.regrow.set(k, turn + rules.REGROW_TURNS);
    }
    for (const ship of eaters) {
      ship.energy += share;
      done.get(ship.id).gained = share;
      ring('feed', ship, ship);
    }
  }

  // 3. Fire. All blasts land together, so two ships can kill each other.
  const blasted = new Set();
  const aimed = new Set();
  const blastRings = [];
  for (const ship of acting) {
    const a = done.get(ship.id);
    if (a.type !== 'fire') continue;
    a.blast = blastHexes(rules, ship, a);
    const told = { target: { q: a.q, r: a.r }, blast: a.blast };
    ring('fire', ship, ship, told);
    // The blast itself is also loud, so near misses are heard by their target.
    const blastRing = { type: 'blast', q: a.q, r: a.r, turn, by: ship.id, ...told, wrecks: [], heard: new Set() };
    state.rings.push(blastRing);
    blastRings.push(blastRing);
    a.wrecks = blastRing.wrecks;
    aimed.add(key(a));
    for (const h of a.blast) blasted.add(key(h));
  }
  const deaths = [];
  for (const k of blasted) {
    removeStar(k);
    state.regrow.delete(k); // a star caught in a blast is gone for good
    if (!aimed.has(k)) state.burnt.add(k);
  }
  for (const k of aimed) {
    state.scorched.add(k);
    state.burnt.delete(k);
  }
  // A destroyed ship leaves a wreck: a new star holding what it carried.
  // Everyone who hears the blast learns where the wreck is. Nothing is
  // left of a ship on the target hex itself.
  const wrecks = [];
  for (const ship of acting) {
    const k = key(ship);
    if (!blasted.has(k)) continue;
    ship.alive = false;
    ship.diedTurn = turn;
    ship.cause = 'blast';
    deaths.push(ship.id);
    if (state.scorched.has(k)) continue;
    const energy = Math.max(rules.WRECK_MIN, ship.energy) + (state.wrecks.has(k) ? state.stars.get(k) : 0);
    state.stars.set(k, energy);
    state.wrecks.add(k);
  }
  for (const k of state.wrecks) {
    if (!blasted.has(k)) continue;
    const w = { ...unkey(k), energy: state.stars.get(k) };
    wrecks.push(w);
    for (const b of blastRings) if (b.blast.some((h) => key(h) === k)) b.wrecks.push(w);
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

  // 5. Stars that were fed on long enough ago grow back.
  const regrown = [];
  for (const [k, due] of [...state.regrow]) {
    if (due > turn) continue;
    state.regrow.delete(k);
    if (state.stars.has(k)) continue; // a wreck is lying there
    const star = { ...unkey(k), energy: regrowSize(rules, state.initialStars.get(k)) };
    state.stars.set(k, star.energy);
    regrown.push(star);
  }

  const alive = state.ships.filter((s) => s.alive);
  state.history.push({
    turn,
    actions: state.ships.map((s) => done.get(s.id) || null),
    positions: state.ships.map((s) => ({ q: s.q, r: s.r, alive: s.alive })),
    deaths,
    wrecks,
    regrown,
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
      trail: trailAt(state, ship, ship.id), // and the last turn another ship stood there, if recent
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
          target: r.target, blast: r.blast, wrecks: r.wrecks,
        });
      }
    }
    return obs;
  });
}

export { key, unkey };
