// Plays bot-against-bot games with no screen and reports what happened.
//   node sim.mjs [games] [KEY=value ...]     e.g. node sim.mjs 2000 GUN_RANGE=4

import { createGame, initialView, step } from './src/rules.js';
import { Bot } from './src/bot.js';
import { makeRng } from './src/hex.js';

const games = Number(process.argv[2]) || 1000;
const overrides = {};
const no = {}; // NO=probe,jump makes seat 0 never use those actions
const wins = [0, 0, 0];
for (const arg of process.argv.slice(3)) {
  const [k, v] = arg.split('=');
  if (k === 'NO') for (const a of v.split(',')) no[a] = true;
  else overrides[k] = JSON.parse(v);
}

const total = {
  turns: 0, fire: 0, hits: 0, move: 0, idle: 0, feed: 0, jump: 0, probe: 0, found: 0, wrecks: 0, wrecksEaten: 0, blastDeaths: 0, starveDeaths: 0,
  draws: 0, noShots: 0, firstShotTurn: 0, firstDeathTurn: 0, withDeath: 0,
};
const lengths = [];

for (let g = 0; g < games; g++) {
  const state = createGame(1000 + g, 3, overrides);
  const bots = state.ships.map((s) => new Bot(initialView(state, s.id), makeRng(g * 7 + s.id), s.id === 0 ? { no } : {}));
  let shots = 0;
  let firstShot = null;
  let firstDeath = null;
  while (!state.over && state.turn < 200) {
    const actions = state.ships.map((s) => (s.alive ? bots[s.id].act() : null));
    const obs = step(state, actions);
    obs.forEach((o, i) => bots[i].observe(o));
    const wreckAt = new Set(state.wrecks);
    for (const w of state.history[state.history.length - 1].wrecks) wreckAt.delete(w.q + ',' + w.r);
    const h = state.history[state.history.length - 1];
    total.wrecks += h.wrecks.length;
    for (const a of h.actions) {
      if (!a) continue;
      if (a.type in total) total[a.type]++;
      if (a.probe) total.probe++;
      if (a.probe && a.probe.found) total.found++;
      if (a.type === 'feed' && wreckAt.has(h.positions[h.actions.indexOf(a)].q + ',' + h.positions[h.actions.indexOf(a)].r)) total.wrecksEaten++;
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
console.log(`  per game           shots ${per(total.fire)}  feeds ${per(total.feed)}  moves ${per(total.move)}  broken actions ${per(total.idle)}`);
console.log(`                     jumps ${per(total.jump)}  probes ${per(total.probe)} (${((100 * total.found) / Math.max(1, total.probe)).toFixed(0)}% find a ship)  wrecks ${per(total.wrecks)}`);
console.log(`  shots that kill    ${((100 * total.blastDeaths) / Math.max(1, total.fire)).toFixed(0)}%`);
console.log(`  deaths per game    by blast ${per(total.blastDeaths)}  by starving ${per(total.starveDeaths)}`);
console.log(`  first shot         turn ${(total.firstShotTurn / Math.max(1, games - total.noShots)).toFixed(1)}`);
console.log(`  first death        turn ${(total.firstDeathTurn / Math.max(1, total.withDeath)).toFixed(1)}`);
console.log(`  games with no shot ${((100 * total.noShots) / games).toFixed(0)}%`);
console.log(`  wins by seat       ${wins.map((w) => ((100 * w) / games).toFixed(1) + '%').join('  ')}` +
  (Object.keys(no).length ? `   (seat 0 never uses: ${Object.keys(no).join(', ')})` : ''));
console.log(`  nobody survives    ${((100 * total.draws) / games).toFixed(0)}%`);

// ROW=1 adds one line that is easy to line up when comparing many settings.
if (process.env.ROW) {
  const o = overrides;
  console.log(['ROW', `fire=${o.FIRE_COST ?? '-'}`, `jump=${o.JUMP_COST ?? '-'}`, `probe=${o.PROBE_COST ?? '-'}`,
    `no=${Object.keys(no).join('+') || '-'}`, `turns=${per(total.turns)}`, `shots=${per(total.fire)}`,
    `kill%=${((100 * total.blastDeaths) / Math.max(1, total.fire)).toFixed(0)}`, `jumps=${per(total.jump)}`,
    `probes=${per(total.probe)}`, `blast=${per(total.blastDeaths)}`, `starve=${per(total.starveDeaths)}`,
    `noshot%=${((100 * total.noShots) / games).toFixed(0)}`, `draw%=${((100 * total.draws) / games).toFixed(0)}`,
    `seat0=${((100 * wins[0]) / games).toFixed(1)}`].join('  '));
}
