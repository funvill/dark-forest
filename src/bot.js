// A bot. It is given the same observations as the player and nothing else.
//
// For every other ship it keeps a "track": the set of hexes that ship could
// be standing on. Tracks grow by one hex a turn (ships move 1) and shrink
// when a clue arrives. Clues are anonymous, so the bot guesses which track
// each clue belongs to.

import { key, unkey, dist, ball, neighbors, boardHexes } from './hex.js';
import { Memory } from './memory.js';
import { actionCost, zoneOf, startHexes, gunTargets, blastHexes } from './rules.js';

// Where to start: near food, and not always in the same place.
export function pickStart(setup, rng) {
  const stars = setup.stars.map(([k, energy]) => ({ ...unkey(k), energy }));
  const scored = startHexes(setup.rules, setup.stars).map((h) => {
    let food = 0;
    for (const s of stars) if (dist(s, h) <= 3) food += s.energy / dist(s, h);
    return { h, food };
  });
  scored.sort((a, b) => b.food - a.food);
  return rng.pick(scored.slice(0, Math.max(9, (setup.ships || 3) * 5))).h;
}

export class Bot {
  constructor(view, rng, options = {}) {
    this.no = options.no || {}; // e.g. { jump: true }: used by the simulator to measure what an action is worth
    this.mem = new Memory(view);
    this.rng = rng;
    this.rules = view.rules;
    this.R = view.rules.BOARD_RADIUS;
    this.allKeys = boardHexes(this.R).map(key);
    const starts = startHexes(view.rules, view.stars).map(key);
    this.tracks = [];
    for (let i = 0; i < view.aliveCount - 1; i++) this.tracks.push(new Set(starts));
    // A little personality, fixed for the game.
    this.fireLine = options.fireLine ?? 0.22 + rng() * 0.06; // odds needed before taking a shot
    this.spare = options.spare; // energy beyond the cost of a shot before it goes hunting
    this.margin = options.margin; // energy to keep in hand after a shot, beyond the walk to food
    this.justLoud = false; // my last action gave my position away
    this.goal = null;
  }

  open(h) {
    return !this.mem.scorched.has(key(h));
  }

  grow(track) {
    const out = new Set(track);
    for (const k of track) for (const n of neighbors(unkey(k), this.R)) if (this.open(n)) out.add(key(n));
    return out;
  }

  // Steps from `from` to every hex it can reach, going around scorched hexes.
  steps(from) {
    const seen = new Map([[key(from), 0]]);
    let edge = [from];
    while (edge.length) {
      const next = [];
      for (const h of edge) {
        for (const n of neighbors(h, this.R)) {
          if (seen.has(key(n)) || !this.open(n)) continue;
          seen.set(key(n), seen.get(key(h)) + 1);
          next.push(n);
        }
      }
      edge = next;
    }
    return seen;
  }

  // Narrow whichever track best fits "a ship is somewhere in `zone`".
  assign(zone, taken = new Set()) {
    const zoneKeys = new Set(zone.map(key));
    let best = -1;
    let bestFit = 0;
    this.tracks.forEach((track, i) => {
      if (taken.has(i)) return;
      let hits = 0;
      for (const k of track) if (zoneKeys.has(k)) hits++;
      const fit = hits / track.size;
      if (fit > bestFit) {
        bestFit = fit;
        best = i;
      }
    });
    if (best < 0) {
      // No track fits: one of them was wrong. Restart the vaguest one here.
      this.tracks.forEach((track, i) => {
        if (!taken.has(i) && (best < 0 || track.size > this.tracks[best].size)) best = i;
      });
      if (best < 0) return -1;
      this.tracks[best] = zoneKeys;
      return best;
    }
    this.tracks[best] = new Set([...this.tracks[best]].filter((k) => zoneKeys.has(k)));
    return best;
  }

  observe(obs) {
    const news = this.mem.observe(obs);
    if (!obs.me.alive) return;
    const rules = this.rules;
    const t = obs.turn;

    this.tracks = this.tracks.map((track) => this.grow(track));

    const myBlast = obs.own && obs.own.type === 'fire' ? new Set(obs.own.blast.map(key)) : null;

    // Someone died. Nobody is told who, so work out which track to drop.
    const others = obs.aliveCount - 1;
    if (this.tracks.length > others) {
      if (myBlast && obs.deaths > 0) {
        let hit = 0;
        let most = -1;
        this.tracks.forEach((track, i) => {
          let n = 0;
          for (const k of track) if (myBlast.has(k)) n++;
          if (n > most) {
            most = n;
            hit = i;
          }
        });
        this.tracks.splice(hit, 1);
      }
      while (this.tracks.length > others && this.tracks.length > 1) {
        const merged = new Set([...this.tracks.pop(), ...this.tracks.pop()]);
        this.tracks.push(merged);
      }
      if (others === 0) this.tracks = [];
    } else if (myBlast) {
      // I fired and nobody died: nobody is standing in my blast.
      for (const track of this.tracks) for (const k of myBlast) track.delete(k);
    }

    // No trail from this turn under me: nobody else is on my hex.
    if (obs.trail !== t) for (const track of this.tracks) track.delete(key(obs.me));
    // Nothing can stand on a scorched hex.
    for (const track of this.tracks) for (const k of this.mem.scorched) track.delete(k);

    for (const clue of news) {
      if (clue.type === 'blast') continue; // a blast site says nothing about where its shooter is
      this.assign(zoneOf(rules, clue, t));
    }
    // Jump clear after about half my meals, if the meal was big enough to pay for it.
    this.justLoud = !!obs.own && obs.own.type === 'feed' && obs.own.gained >= 5 && this.rng() < 0.5;

    this.tracks = this.tracks.map((track) => (track.size ? track : new Set(this.allKeys.filter((k) => !this.mem.scorched.has(k)))));
  }

  // Where the ship behind a track is likely to be after its next action: a
  // map from hex to probability. A ship cannot stand still, so from a known
  // hex it is on a neighbour, unless it is on a star (then it probably
  // feeds). Ships head for food, so steps toward the nearest star count more.
  predict(track) {
    const stars = [...this.mem.stars.keys()].map(unkey);
    const food = (h) => stars.reduce((m, s) => Math.min(m, dist(s, h)), 99);
    const out = new Map();
    const add = (k, p) => out.set(k, (out.get(k) || 0) + p);
    const each = 1 / track.size;
    for (const k of track) {
      const h = unkey(k);
      let stay = 0.1; // it might fire
      if (this.mem.stars.has(k)) stay = 0.75;
      const here = food(h);
      const steps = neighbors(h, this.R).filter((n) => this.open(n)).map((n) => ({ n, w: food(n) < here ? 3 : 1 }));
      const sum = steps.reduce((a, b) => a + b.w, 0);
      if (!sum) stay = 1;
      add(k, each * stay);
      for (const { n, w } of steps) add(key(n), (each * (1 - stay) * w) / sum);
    }
    return out;
  }

  // Best single shot from `from` against where the tracked ships will be next turn.
  bestShot(from, next) {
    const rules = this.rules;
    let best = { odds: 0, options: [] };
    for (const h of gunTargets(rules, from)) {
      const blast = blastHexes(rules, from, h);
      let odds = 0;
      for (const track of next) {
        for (const b of blast) odds += track.get(key(b)) || 0;
      }
      if (odds > best.odds + 1e-9) best = { odds, options: [h] };
      else if (odds > 0 && Math.abs(odds - best.odds) < 1e-9) best.options.push(h);
    }
    return best;
  }

  // How likely is it that another ship is near this hex?
  danger(h) {
    let d = 0;
    for (const track of this.tracks) {
      let near = 0;
      for (const k of track) if (dist(unkey(k), h) <= 2) near++;
      d += near / track.size;
    }
    return d;
  }

  // One step along a shortest open path to `target`. Between equally short
  // steps, take the one that lines up the best shot for next turn.
  stepToward(target, next) {
    const me = this.mem.me;
    const toTarget = this.steps(target);
    let best = [];
    let bestScore = Infinity;
    for (const n of neighbors(me, this.R)) {
      if (!this.open(n) || !toTarget.has(key(n))) continue;
      const score = toTarget.get(key(n)) - Math.min(0.9, this.bestShot(n, next).odds);
      if (score < bestScore - 1e-9) {
        bestScore = score;
        best = [n];
      } else if (Math.abs(score - bestScore) < 1e-9) best.push(n);
    }
    if (!best.length) return this.wander();
    const n = this.rng.pick(best);
    return { type: 'move', q: n.q, r: n.r };
  }

  // Keep moving, away from where the others might be.
  wander() {
    const me = this.mem.me;
    let best = [];
    let least = Infinity;
    for (const n of neighbors(me, this.R)) {
      if (!this.open(n)) continue;
      const d = this.danger(n);
      if (d < least - 1e-9) {
        least = d;
        best = [n];
      } else if (Math.abs(d - least) < 1e-9) best.push(n);
    }
    if (!best.length) return { type: 'move', q: me.q, r: me.r }; // walled in: nothing legal to do
    const n = this.rng.pick(best);
    return { type: 'move', q: n.q, r: n.r };
  }

  act() {
    return this.choose();
  }

  choose() {
    const rules = this.rules;
    const me = this.mem.me;
    const E = me.energy;
    const moveCost = actionCost(rules, 'move');
    const fireCost = actionCost(rules, 'fire');
    const fromMe = this.steps(me);
    const stars = [...this.mem.stars.entries()]
      .map(([k, energy]) => ({ ...unkey(k), energy, d: fromMe.get(k) }))
      .filter((s) => s.d !== undefined);
    const nearest = stars.reduce((m, s) => Math.min(m, s.d), Infinity);
    const onStar = this.mem.stars.has(key(me));
    const next = this.tracks.map((track) => this.predict(track));

    // 1. Shoot if the odds are good and I can still eat afterwards.
    if (this.tracks.length) {
      const canAfford = stars.length
        ? E - fireCost >= nearest * moveCost + (this.margin ?? 3)
        : E - fireCost >= 1;
      const line = stars.length ? this.fireLine : this.fireLine / 2; // desperate once food is gone
      // Nobody may fire during the quiet opening.
      if (canAfford && this.mem.turn >= rules.QUIET_TURNS) {
        const shot = this.bestShot(me, next);
        if (shot.odds >= line) {
          const h = this.rng.pick(shot.options);
          return { type: 'fire', q: h.q, r: h.r };
        }
      }
    }

    // 2. Eat. A ship cannot sit still, so leaving a star uneaten only costs
    // energy and risks losing it to someone else.
    if (onStar) return { type: 'feed' };

    // 3. Hunt. With energy to spare and a fair idea where a ship is, close
    // in: a ring heard from nearby is fresh enough to shoot at.
    const hunting = E >= fireCost + (this.spare ?? 5) && this.mem.turn >= rules.QUIET_TURNS - 1;
    if (hunting) {
      let prey = null;
      for (const t of this.tracks) if (t.size <= 30 && (!prey || t.size < prey.size)) prey = t;
      if (prey) {
        let near = null;
        for (const k of prey) {
          const d = fromMe.get(k);
          if (d !== undefined && (!near || d < near.d)) near = { ...unkey(k), d };
        }
        if (near && near.d > 2) return this.stepToward(near, next);
      }
    }

    // 4. Head for food: close, rich, and away from where others might be.
    if (stars.length) {
      let goal = null;
      let bestScore = Infinity;
      for (const s of stars) {
        const reachable = E - s.d * moveCost >= 1;
        const thin = s.energy - s.d * (rules.HUNGER + rules.MOVE_COST) <= 1; // costs about as much to reach as it gives
        const score = s.d - s.energy * 0.3 + this.danger(s) * 4 + (reachable ? 0 : 50) + (thin ? 6 : 0) +
          (this.goal && key(this.goal) === key(s) ? -0.5 : 0);
        if (score < bestScore) {
          bestScore = score;
          goal = s;
        }
      }
      this.goal = goal;
      // Having just given myself away, jump clear. The jump is heard too, but
      // only from the hex they already know about.
      if (!this.no.jump && this.justLoud && this.mem.lastJump !== this.mem.turn && goal.d >= 2 && E - actionCost(rules, 'jump') >= 4) {
        const toGoal = this.steps(goal);
        let best = [];
        let bestD = Infinity;
        for (const h of ball(me, rules.JUMP_RANGE, this.R)) {
          if (dist(h, me) < 2 || !this.open(h) || !toGoal.has(key(h))) continue;
          const d = toGoal.get(key(h));
          if (d < bestD) {
            bestD = d;
            best = [h];
          } else if (d === bestD) best.push(h);
        }
        if (best.length) {
          const h = this.rng.pick(best);
          return { type: 'jump', q: h.q, r: h.r };
        }
      }
      return this.stepToward(goal, next);
    }

    // 5. Nothing left to eat.
    return this.wander();
  }
}
