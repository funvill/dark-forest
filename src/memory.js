// What one ship remembers. Built only from observations, so the player's
// screen and the bots know exactly the same kinds of things.

import { key, ball } from './hex.js';

export class Memory {
  constructor(view) {
    this.rules = view.rules;
    this.id = view.id;
    this.me = view.me;
    this.turn = 0;
    this.stars = new Map(view.stars); // stars this ship believes still exist
    this.wrecks = new Map(); // which of those stars are wrecks, and the turn each appeared
    this.scorched = new Set();
    this.clues = []; // rings that have reached this ship, and its own probes that found something
    this.probes = []; // every probe this ship has sent
    this.ownLoud = []; // this ship's own loud actions
    this.aliveCount = view.aliveCount;
  }

  observe(obs) {
    const R = this.rules.BOARD_RADIUS;
    this.turn = obs.turn;
    this.me = obs.me;
    this.aliveCount = obs.aliveCount;

    // News can arrive out of order: a wreck is not removed by word of
    // something that happened before the wreck existed.
    const remove = (k, turn) => {
      if (this.wrecks.has(k) && this.wrecks.get(k) >= turn) return;
      this.stars.delete(k);
      this.wrecks.delete(k);
    };
    const blast = (target, turn, wrecks) => {
      for (const h of ball(target, this.rules.BLAST_RADIUS, R)) {
        this.scorched.add(key(h));
        remove(key(h), turn);
      }
      for (const w of wrecks || []) {
        if (this.wrecks.has(key(w)) && this.wrecks.get(key(w)) > turn) continue;
        this.stars.set(key(w), w.energy);
        this.wrecks.set(key(w), turn);
      }
    };

    const own = obs.own;
    if (own && own.type === 'feed') {
      this.ownLoud.push({ type: 'feed', q: obs.me.q, r: obs.me.r, turn: obs.turn });
      this.stars.delete(key(obs.me));
      this.wrecks.delete(key(obs.me));
    }
    if (own && own.type === 'fire') {
      this.ownLoud.push({ type: 'fire', q: obs.me.q, r: obs.me.r, turn: obs.turn });
      blast(own, obs.turn, own.wrecks);
    }
    if (own && own.type === 'jump') {
      this.ownLoud.push({ type: 'jump', q: own.from.q, r: own.from.r, turn: obs.turn });
    }
    if (own && own.probe) {
      const p = own.probe;
      const probe = { type: 'probe', q: p.q, r: p.r, turn: obs.turn, found: p.found, area: ball(p, this.rules.BLAST_RADIUS, R) };
      this.probes.push(probe);
      if (p.found) this.clues.push(probe); // a ship is in there: treat it like any other clue
    }

    for (const clue of obs.clues) {
      this.clues.push(clue);
      if (clue.type === 'feed') remove(key(clue), clue.turn);
      if (clue.type === 'fire') blast(clue.target, clue.turn, null);
      if (clue.type === 'blast') blast(clue.target, clue.turn, clue.wrecks);
    }

    // Standing on a hex shows the truth about it.
    if (obs.me.alive) {
      if (obs.here) this.stars.set(key(obs.me), obs.here);
      else {
        this.stars.delete(key(obs.me));
        this.wrecks.delete(key(obs.me));
      }
    }
  }
}
