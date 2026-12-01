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
    this.scorched = new Set();
    this.clues = []; // rings that have reached this ship
    this.ownLoud = []; // this ship's own loud actions
    this.aliveCount = view.aliveCount;
  }

  observe(obs) {
    const R = this.rules.BOARD_RADIUS;
    this.turn = obs.turn;
    this.me = obs.me;
    this.aliveCount = obs.aliveCount;

    const scorch = (target) => {
      for (const h of ball(target, this.rules.BLAST_RADIUS, R)) {
        this.scorched.add(key(h));
        this.stars.delete(key(h));
      }
    };

    const own = obs.own;
    // A decoy's ring starts at the star, not the ship.
    if (own && own.decoy) this.ownLoud.push({ type: 'decoy', q: own.decoy.q, r: own.decoy.r, turn: obs.turn });
    if (own && own.type !== 'move' && own.type !== 'wait') {
      this.ownLoud.push({ type: own.type, q: obs.me.q, r: obs.me.r, turn: obs.turn });
      if (own.type === 'feed') this.stars.delete(key(obs.me));
      if (own.type === 'fire') scorch(own);
    }
    for (const clue of obs.clues) {
      this.clues.push(clue);
      if (clue.type === 'feed') this.stars.delete(key(clue));
      if (clue.type === 'fire' || clue.type === 'blast') scorch(clue.target);
    }
    // Standing on a hex shows the truth about it, which exposes a decoy.
    if (obs.me.alive) {
      if (obs.here) this.stars.set(key(obs.me), obs.here);
      else this.stars.delete(key(obs.me));
    }
  }
}
