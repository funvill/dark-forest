# Dark Forest

A solo, turn-based hidden-movement game for a phone browser. You and two
bots each fly one ship across a small star map. Ships must feed on stars
to live, feeding is loud, and anything loud tells the others where you
were. Last ship alive wins.

This is a from-scratch prototype built to answer one question: within a
ten-minute game, do you get a kill you worked out from clues, and a
moment of feeling hunted?

## Play

No build step. Serve the folder and open it:

```
python -m http.server 8377
```

Then visit http://localhost:8377 (or your computer's address on the same
Wi-Fi from a phone). Tap **Rules** in the game for how to play, and
**Show all** to see the bots and what they believe.

## Tune

Every rule number is in `RULES` at the top of `src/rules.js`. To see what
a change does across thousands of bot-against-bot games:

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
- `src/main.js`, `index.html` - the screen.
- `sim.mjs` - headless simulator.
- `GLOSSARY.md` - the game's vocabulary.
- `docs/adr/` - decisions worth remembering.
- `archive/v0.2-react/` - the previous React and three.js build.
