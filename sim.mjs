// Plays bot-against-bot games with no screen and reports what happened.
//   node sim.mjs [games] [KEY=value ...]     e.g. node sim.mjs 2000 GUN_RANGE=4

import { createGame, initialView, step } from './src/rules.js';
import { Bot } from './src/bot.js';
import { makeRng } from './src/hex.js';

const games = Number(process.argv[2]) || 1000;
const overrides = {};
let noDecoySeat = -1; // NODECOY=0 makes seat 0 never use a decoy
const wins = [0, 0, 0];
for (const arg of process.argv.slice(3)) {
  const [k, v] = arg.split('=');
  if (k === 'NODECOY') noDecoySeat = Number(v);
  else overrides[k] = JSON.parse(v);
}

const total = {
  turns: 0, fire: 0, hits: 0, decoy: 0, feed: 0, blastDeaths: 0, starveDeaths: 0,
  draws: 0, noShots: 0, firstShotTurn: 0, firstDeathTurn: 0, withDeath: 0,
};
const lengths = [];

for (let g = 0; g < games; g++) {
  const state = createGame(1000 + g, 3, overrides);
  const bots = state.ships.map((s) => new Bot(initialView(state, s.id), makeRng(g * 7 + s.id), { neverDecoy: s.id === noDecoySeat }));
  let shots = 0;
  let firstShot = null;
  let firstDeath = null;
  while (!state.over && state.turn < 200) {
    const actions = state.ships.map((s) => (s.alive ? bots[s.id].act() : null));
    const obs = step(state, actions);
    obs.forEach((o, i) => bots[i].observe(o));
    const h = state.history[state.history.length - 1];
    for (const a of h.actions) {
      if (!a) continue;
      if (a.type in total) total[a.type]++;
      if (a.decoy) total.decoy++;
      if (a.type === 'fire') {
        shots++;
        firstShot ??= state.turn;
      }
    }
    if (h.deaths.length) firstDeath ??= state.turn;
  }
  for (const s of state.ships) {
    if (s.cause === 'blast') total.blastDeaths++;
    if (s.cause === 'starve') total.starveDeaths++;
  }
  total.turns += state.turn;
  lengths.push(state.turn);
  if (state.winner === null) total.draws++;
  else wins[state.winner]++;
  if (!shots) total.noShots++;
  else total.firstShotTurn += firstShot;
  if (firstDeath) {
    total.firstDeathTurn += firstDeath;
    total.withDeath++;
  }
}

lengths.sort((a, b) => a - b);
const per = (n) => (n / games).toFixed(2);
console.log(`${games} games, 3 bots`, overrides);
console.log(`  turns per game     avg ${per(total.turns)}  median ${lengths[games >> 1]}  ` +
  `10%-90% ${lengths[Math.floor(games * 0.1)]}-${lengths[Math.floor(games * 0.9)]}`);
console.log(`  per game           shots ${per(total.fire)}  decoys ${per(total.decoy)}  feeds ${per(total.feed)}`);
console.log(`  shots that kill    ${((100 * total.blastDeaths) / Math.max(1, total.fire)).toFixed(0)}%`);
console.log(`  deaths per game    by blast ${per(total.blastDeaths)}  by starving ${per(total.starveDeaths)}`);
console.log(`  first shot         turn ${(total.firstShotTurn / Math.max(1, games - total.noShots)).toFixed(1)}`);
console.log(`  first death        turn ${(total.firstDeathTurn / Math.max(1, total.withDeath)).toFixed(1)}`);
console.log(`  games with no shot ${((100 * total.noShots) / games).toFixed(0)}%`);
console.log(`  wins by seat       ${wins.map((w) => ((100 * w) / games).toFixed(1) + '%').join('  ')}` +
  (noDecoySeat >= 0 ? `   (seat ${noDecoySeat} never uses decoys)` : ''));
console.log(`  nobody survives    ${((100 * total.draws) / games).toFixed(0)}%`);
