// A whole game written as a short piece of text, so it can go in a link or
// be saved and watched again. It holds the board (size and seed), where each
// ship started, and every action every ship took. Playing those actions
// through the rules again rebuilds the game exactly.

import { key, boardHexes } from './hex.js';
import { SIZES, createGame, place, step } from './rules.js';

const VERSION = 'v1'; // changes when the rules change in a way that old codes cannot survive
const LETTER = { move: 'm', jump: 'j', fire: 'f' };
const TYPE = { m: 'move', j: 'jump', f: 'fire' };
const two = (n) => n.toString(36).padStart(2, '0');

export function encodeGame(state, size) {
  const index = new Map(boardHexes(state.rules.BOARD_RADIUS).map((h, i) => [key(h), i]));
  const at = (h) => two(index.get(key(h)));
  const starts = state.ships.map((s) => at(s.path[0])).join('');
  let acts = '';
  for (const turn of state.history) {
    for (const a of turn.actions) {
      if (!a || a.type === 'idle') acts += '-'; // dead, or an action that broke the rules
      else if (a.type === 'feed') acts += 'e';
      else acts += LETTER[a.type] + at(a);
    }
  }
  return [VERSION, size, state.seed.toString(36), starts, acts].join('.');
}

// Returns { state, size }, or throws if the code cannot be read.
export function rebuildGame(code) {
  const [version, sizeText, seedText, starts = '', acts = ''] = String(code).split('.');
  const size = Number(sizeText);
  const seed = parseInt(seedText, 36);
  if (version !== VERSION || !SIZES[size] || Number.isNaN(seed)) {
    throw new Error('This replay was made by a different version of the game and cannot be shown.');
  }
  const state = createGame(seed, SIZES[size].ships, SIZES[size].rules);
  const hexes = boardHexes(state.rules.BOARD_RADIUS);
  const hex = (text) => hexes[parseInt(text, 36)] || null;
  place(state, state.ships.map((_, i) => hex(starts.slice(i * 2, i * 2 + 2))));
  let p = 0;
  while (p < acts.length && !state.over) {
    const actions = state.ships.map(() => {
      const c = acts[p++];
      if (c === 'e') return { type: 'feed' };
      if (!TYPE[c]) return null;
      const h = hex(acts.slice(p, p + 2));
      p += 2;
      return h ? { type: TYPE[c], q: h.q, r: h.r } : null;
    });
    step(state, actions);
  }
  if (!state.history.length) throw new Error('This replay has no turns in it.');
  return { state, size };
}
