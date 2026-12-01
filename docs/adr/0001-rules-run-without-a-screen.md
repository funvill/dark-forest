# Rules and bots run without a screen

The first build (see `archive/v0.2-react`) put a third of its code into
rendering before there was an opponent or a way to win, so nobody could
tell whether the rules were fun. In this rewrite the rules and the bots
are plain JavaScript modules with no drawing or touch code in them, and
the screen is a thin layer on top. That lets `sim.mjs` play thousands of
bot-against-bot games from the command line, so rule numbers are tuned
against measured results (game length, how often the gun is fired, how
games end) before a person plays.

## Consequences

- Bots receive only the observations the rules hand to every ship. They
  hold no reference to the game state, so they cannot peek, and a bot's
  kill is always something the player could have deduced too.
- The player's screen uses the same observations and the same memory of
  clues as the bots do.
- Anything that needs the true state (the "show everything" switch, the
  end-of-game reveal) lives in the screen layer only.
