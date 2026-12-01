// A bot. It is given the same observations as the player and nothing else.
//
// For every other ship it keeps a "track": the set of hexes that ship could
// be standing on. Tracks grow by one hex a turn (ships move 1) and shrink
// when a clue arrives. Clues are anonymous, so the bot guesses which track
// each clue belongs to.

import { key, unkey, dist, ball, neighbors, boardHexes } from './hex.js';
import { Memory } from './memory.js';
import { actionCost, zoneOf } from './rules.js';

export class Bot {
  constructor(view, rng, options = {}) {
    this.no = options.no || {}; // e.g. { probe: true }: used by the simulator to measure what an action is worth
    this.mem = new Memory(view);
    this.rng = rng;
    this.rules = view.rules;
    this.R = view.rules.BOARD_RADIUS;
    this.allKeys = boardHexes(this.R).map(key);
    const far = boardHexes(this.R)
      .filter((h) => dist(h, view.me) >= view.rules.MIN_START_DISTANCE)
      .map(key);
    this.tracks = [];
    for (let i = 0; i < view.aliveCount - 1; i++) this.tracks.push(new Set(far));
    // A little personality, fixed for the game.
    this.fireLine = 0.26 + rng() * 0.1; // odds needed before taking a shot
    this.probeLine = this.fireLine * 0.45; // odds worth a probe first
    this.justLoud = false; // my last action gave my position away
    this.goal = null;
  }

  grow(track) {
    const out = new Set(track);
    for (const k of track) for (const n of neighbors(unkey(k), this.R)) out.add(key(n));
    return out;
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
    this.mem.observe(obs);
    if (!obs.me.alive) return;
    const rules = this.rules;
    const t = obs.turn;

    this.tracks = this.tracks.map((track) => this.grow(track));

    const myBlast =
      obs.own && obs.own.type === 'fire'
        ? new Set(ball(obs.own, rules.BLAST_RADIUS, this.R).map(key))
        : null;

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

    for (const clue of obs.clues) {
      if (clue.type === 'blast') continue; // a blast site says nothing about where its shooter is
      this.assign(zoneOf(rules, clue, t));
    }

    // My probe: either a ship is in those hexes, or none is.
    if (obs.own && obs.own.probe) {
      const looked = ball(obs.own.probe, rules.BLAST_RADIUS, this.R);
      if (obs.own.probe.found) this.assign(looked);
      else for (const track of this.tracks) for (const h of looked) track.delete(key(h));
    }
    this.justLoud = !!obs.own && obs.own.type === 'feed' && this.rng() < 0.5; // jump clear after about half my meals

    this.tracks = this.tracks.map((track) => (track.size ? track : new Set(this.allKeys)));
  }

  // Best single shot against where the tracked ships will be next turn.
  bestShot() {
    const me = this.mem.me;
    const rules = this.rules;
    let best = { odds: 0, options: [] };
    for (const track of this.tracks) {
      const next = this.grow(track);
      for (const h of ball(me, rules.GUN_RANGE, this.R)) {
        if (dist(h, me) <= rules.BLAST_RADIUS) continue; // never shoot myself
        let hits = 0;
        for (const b of ball(h, rules.BLAST_RADIUS, this.R)) if (next.has(key(b))) hits++;
        const odds = hits / next.size;
        if (odds > best.odds + 1e-9) best = { odds, options: [h] };
        else if (Math.abs(odds - best.odds) < 1e-9) best.options.push(h);
      }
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

  stepToward(target) {
    const me = this.mem.me;
    const options = neighbors(me, this.R);
    let best = [];
    let bestD = Infinity;
    for (const n of options) {
      const d = dist(n, target);
      if (d < bestD) {
        bestD = d;
        best = [n];
      } else if (d === bestD) best.push(n);
    }
    const n = this.rng.pick(best);
    return { type: 'move', q: n.q, r: n.r };
  }

  act() {
    this.probe = null;
    const a = this.choose();
    // A probe rides along with whatever Move I was going to make anyway.
    return a.type === 'move' && this.probe ? { ...a, probe: this.probe } : a;
  }

  choose() {
    const rules = this.rules;
    const me = this.mem.me;
    const E = me.energy;
    const stars = [...this.mem.stars.entries()].map(([k, energy]) => ({ ...unkey(k), energy }));
    const moveCost = actionCost(rules, 'move');
    const fireCost = actionCost(rules, 'fire');
    const nearest = stars.reduce((m, s) => Math.min(m, dist(s, me)), Infinity);
    const onStar = this.mem.stars.has(key(me));

    // 1. Shoot if the odds are good and I can still eat afterwards.
    if (this.tracks.length) {
      const canAfford = stars.length
        ? E - fireCost >= nearest * moveCost + 1
        : E - fireCost >= 1;
      const line = stars.length ? this.fireLine : this.fireLine / 2; // desperate once food is gone
      if (canAfford) {
        const shot = this.bestShot();
        if (shot.odds >= line) {
          const h = this.rng.pick(shot.options);
          return { type: 'fire', q: h.q, r: h.r };
        }
        // Not sure enough to shoot, but close: look first. A probe is silent.
        if (!this.no.probe && shot.odds >= this.probeLine && E - rules.PROBE_COST >= nearest * moveCost + fireCost) {
          this.probe = this.rng.pick(shot.options);
        }
      }
    }

    // 2. Eat. A ship cannot sit still, so leaving a star uneaten only costs
    // energy and risks losing it to someone else.
    if (onStar) return { type: 'feed' };

    // 3. Head for food: close, rich, and away from where others might be.
    if (stars.length) {
      let goal = null;
      let bestScore = Infinity;
      for (const s of stars) {
        const d = dist(s, me);
        const reachable = E - d * moveCost >= 1;
        const score = d - s.energy * 0.3 + this.danger(s) * 4 + (reachable ? 0 : 50) +
          (this.goal && key(this.goal) === key(s) ? -0.5 : 0);
        if (score < bestScore) {
          bestScore = score;
          goal = s;
        }
      }
      this.goal = goal;
      // Having just given myself away, jump clear. The jump is heard too, but
      // only from the hex they already know about.
      if (!this.no.jump && this.justLoud && dist(goal, me) >= 2 && E - actionCost(rules, 'jump') >= 4) {
        let best = [];
        let bestD = Infinity;
        for (const h of ball(me, rules.JUMP_RANGE, this.R)) {
          if (dist(h, me) < 2) continue;
          const d = dist(h, goal);
          if (d < bestD) {
            bestD = d;
            best = [h];
          } else if (d === bestD) best.push(h);
        }
        const h = this.rng.pick(best);
        return { type: 'jump', q: h.q, r: h.r };
      }
      return this.stepToward(goal);
    }

    // 4. Nothing left to eat. Keep moving, away from where the others might be.
    let best = [];
    let least = Infinity;
    for (const n of neighbors(me, this.R)) {
      const d = this.danger(n);
      if (d < least - 1e-9) {
        least = d;
        best = [n];
      } else if (Math.abs(d - least) < 1e-9) best.push(n);
    }
    const n = this.rng.pick(best);
    return { type: 'move', q: n.q, r: n.r };
  }
}
