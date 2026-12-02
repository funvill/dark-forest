# Dark Forest

A solo, turn-based game of hiding and hunting among the stars, made for a
phone browser. You fly one ship against bots that play by the same rules
and know only what you could know. Ships must feed on stars to live,
feeding is loud, and anything loud tells the others where you were. Last
ship alive wins.

![A replay of a game on the Medium board](docs/demo-medium.gif)

*The replay of a 26-turn game on the Medium board, at double speed. Blue
wins with three kills. Single lines are moves, double lines are jumps,
dotted lines are shots, and the burning hexes are where the Big Gun was
aimed.*

**Play it:** https://blog.abluestar.com/dark-forest/

## How it plays

- **Pick a board.** Small has 1 bot, Medium has 3 and Large has 5. The
  stars are laid out the same in each third of the board, with one rich
  star in the middle.
- **Pick where to start.** Every ship secretly chooses a hex in the outer
  two rows.
- **Every turn you must Move, Jump, Feed or Fire.** You cannot stand
  still, and every turn costs energy. Run out and you starve.
- **Move** is silent. **Feed**, **Fire** and **Jump** are loud: a ring
  spreads from the hex and tells every ship it reaches what happened and
  where, but not who did it.
- **The Big Gun** destroys the hex you aim at and the two hexes behind
  it. The hex you aimed at is gone for good, so every shot reshapes the
  board. Nobody can fire in the first three turns.
- **Trails.** Stand on a hex another ship stood on in the last five
  turns and you learn how long ago it was there.
- **Stars grow back** ten turns after being fed on, at half their size,
  unless a blast caught them.
- **Wrecks.** A destroyed ship leaves a star holding the energy it
  carried.

Tap **Rules** in the game for the full list, and `GLOSSARY.md` for what
each word means.

## Around the game

- **Clues at the top of the board.** Whatever another ship gives away
  appears as a short line with its turn and tile. The last three stay on
  screen; tap one to look back at that turn.
- **Replay.** During a game, replay it from turn 1 as you saw it. After
  a game, the replay shows every ship. Both can be paused, stepped and
  sped up.
- **Share.** The end screen copies a link that holds the whole game.
  Anyone who opens it watches the same replay.
- **Past games.** Every finished game is kept on the device and can be
  watched again.
- **Show all** shows the bots and what they believe, for when you want
  to see how they think.

## Run it yourself

No build step. Serve the folder and open it:

```
python -m http.server 8377
```

Then visit http://localhost:8377 (or your computer's address on the same
Wi-Fi from a phone).

## Tune

Every rule number is in `RULES` at the top of `src/rules.js`, and the
three boards are in `SIZES` just below it. To see what a change does
across thousands of bot-against-bot games:

```
node sim.mjs 2000
node sim.mjs 2000 GUN_RANGE=4 FIRE_COST=2 BLAST_LENGTH=4
node sim.mjs 2000 NO=jump          # seat 0 never jumps; compare wins by seat
node sim.mjs 500 SHIPS=6 BOARD_RADIUS=9 STAR_COUNT=54   # the Large board
```

## Layout

- `src/rules.js` - the rules. No drawing, no bot logic.
- `src/bot.js` - the bot. Sees only what the rules hand every ship.
- `src/memory.js` - what one ship remembers; shared by bots and the screen.
- `src/code.js` - writes a whole game as short text, for share links and saved games.
- `src/main.js`, `index.html` - the screen.
- `sim.mjs` - headless simulator.
- `GLOSSARY.md` - the game's vocabulary.
- `docs/adr/` - decisions worth remembering.
- `docs/demo-medium.gif` - the animation above.
- `archive/v0.2-react/` - the previous React and three.js build.
