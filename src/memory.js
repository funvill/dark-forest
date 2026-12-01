// What one ship remembers. Built only from observations, so the player's
// screen and the bots know exactly the same kinds of things.

import { key } from './hex.js';
import { regrowSize } from './rules.js';

export class Memory {
  constructor(view) {
    this.rules = view.rules;
    this.id = view.id;
    this.me = view.me;
    this.turn = 0;
    this.stars = new Map(view.stars); // stars this ship believes still exist
    this.first = new Map(view.stars); // the size each star started at. Public, and it never changes
    this.regrow = new Map(); // hex key -> the turn this ship expects a fed-on star back
    this.wrecks = new Map(); // which of those stars are wrecks, and the turn each appeared
    this.scorched = new Set(); // hexes nothing can enter
    this.burnt = new Set(); // the rest of each blast. Only for show
    this.clues = []; // rings that have reached this ship, and trails it has found
    this.ownLoud = []; // this ship's own loud actions
    this.lastJump = null; // the turn this ship last jumped: it cannot jump the turn after
    this.aliveCount = view.aliveCount;
  }

  observe(obs) {
    const rules = this.rules;
    this.turn = obs.turn;
    this.me = obs.me;
    this.aliveCount = obs.aliveCount;
    const added = []; // the clues this observation brought

    // News can arrive out of order: a wreck is not removed by word of
    // something that happened before the wreck existed.
    const remove = (k, turn) => {
      if (this.wrecks.has(k) && this.wrecks.get(k) >= turn) return false;
      this.stars.delete(k);
      this.wrecks.delete(k);
      return true;
    };
    // A star that was fed on at `turn` comes back later. A wreck does not.
    const fedOn = (k, turn) => {
      const wasWreck = this.wrecks.has(k);
      if (!remove(k, turn) || wasWreck) return;
      if (rules.REGROW_TURNS && regrowSize(rules, this.first.get(k) || 0) > 0) this.regrow.set(k, turn + rules.REGROW_TURNS);
    };
    const blast = (shot, turn, wrecks) => {
      for (const h of shot.blast) {
        remove(key(h), turn);
        this.regrow.delete(key(h)); // gone for good
        if (!this.scorched.has(key(h))) this.burnt.add(key(h));
      }
      this.scorched.add(key(shot.target));
      this.burnt.delete(key(shot.target));
      for (const w of wrecks || []) {
        if (this.wrecks.has(key(w)) && this.wrecks.get(key(w)) > turn) continue;
        this.stars.set(key(w), w.energy);
        this.wrecks.set(key(w), turn);
      }
    };

    const own = obs.own;
    // Tried to enter a scorched hex it had not heard about: now it knows.
    if (own && own.blocked) this.scorched.add(key(own.blocked));
    if (own && own.type === 'feed') {
      this.ownLoud.push({ type: 'feed', q: obs.me.q, r: obs.me.r, turn: obs.turn });
      fedOn(key(obs.me), obs.turn);
    }
    if (own && own.type === 'fire') {
      this.ownLoud.push({ type: 'fire', q: obs.me.q, r: obs.me.r, turn: obs.turn });
      blast({ target: own, blast: own.blast }, obs.turn, own.wrecks);
    }
    if (own && own.type === 'jump') {
      this.ownLoud.push({ type: 'jump', q: own.from.q, r: own.from.r, turn: obs.turn });
      this.lastJump = obs.turn;
    }
    // A trail: another ship stood on this hex on that turn.
    if (obs.me.alive && obs.trail !== null && obs.trail !== undefined &&
        !this.clues.some((c) => c.type === 'trail' && c.turn === obs.trail && key(c) === key(obs.me))) {
      const clue = { type: 'trail', q: obs.me.q, r: obs.me.r, turn: obs.trail };
      this.clues.push(clue);
      added.push(clue);
    }

    for (const clue of obs.clues) {
      this.clues.push(clue);
      added.push(clue);
      if (clue.type === 'feed') fedOn(key(clue), clue.turn);
      if (clue.type === 'fire') blast(clue, clue.turn, null);
      if (clue.type === 'blast') blast(clue, clue.turn, clue.wrecks);
    }

    // Stars this ship expects back by now.
    for (const [k, due] of [...this.regrow]) {
      if (due > obs.turn) continue;
      this.regrow.delete(k);
      if (!this.stars.has(k) && !this.scorched.has(k)) this.stars.set(k, regrowSize(rules, this.first.get(k)));
    }

    // Standing on a hex shows the truth about it.
    if (obs.me.alive) {
      if (obs.here) this.stars.set(key(obs.me), obs.here);
      else {
        this.stars.delete(key(obs.me));
        this.wrecks.delete(key(obs.me));
      }
    }
    return added;
  }
}
