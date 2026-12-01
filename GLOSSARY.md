# Dark Forest

A solo, turn-based hidden-movement game in which the player and bots hunt each other across a star map, where every useful action gives away where it happened.

## Language

### The board

**Ship**:
The single vessel that carries a whole species; each side has exactly one, and losing it is elimination.
_Avoid_: Generation ship, arc ship, player (when you mean the vessel)

**Bot**:
A computer-controlled side that plays under the same rules and with the same knowledge limits as the player.
_Avoid_: AI, enemy, opponent, other player

**Star**:
A hex that holds energy a ship can feed on. Stars are laid out identically in each third of the board, with one richer star at the centre.
_Avoid_: Solar system, planet, system

**Wreck**:
What a ship destroyed by a blast leaves behind, unless it was on the target hex: a star on its hex holding the energy it carried.
_Avoid_: Debris, corpse, loot

**Regrow**:
What a star does a fixed number of turns after being fed on: it returns at half its first size. A star caught in a blast, and a wreck, never regrow.
_Avoid_: Respawn, refill, recharge (that is a jump)

**Placement**:
Each ship's secret choice of starting hex, in the outer two rows of the board, made by all ships at once before the first turn. No two ships start on the same hex.
_Avoid_: Spawn, deployment, setup

**Energy**:
The one resource; a ship spends it to exist, move and fire, and gains it only by feeding.
_Avoid_: Mass, resources, fuel

### Actions

**Turn**:
One round in which every surviving ship must secretly choose one action (Move, Jump, Feed or Fire) and all actions resolve at once. A ship cannot stay still.
_Avoid_: Round, generation

**Move**:
A ship's silent step to an adjacent hex.

**Jump**:
A ship's loud leap of two hexes in one turn; its ring starts at the hex it left. A ship cannot jump on two turns running.
_Avoid_: Dash, warp, fast move

**Feed**:
A ship consuming the star on its own hex, gaining its energy and removing the star until it regrows.
_Avoid_: Convert, extract, harvest, consume

**Fire**:
Using the Big Gun on a target hex within range. Not allowed during the quiet opening.
_Avoid_: Shoot, attack

**Big Gun**:
The weapon every ship carries; it destroys everything on the target hex and the two hexes behind it.
_Avoid_: Planet killer, weapon

**Quiet opening**:
The first few turns of a game, during which no ship may fire.
_Avoid_: Truce, ceasefire, grace period

**Blast**:
The hexes destroyed by one firing of the Big Gun: the target and the two behind it as seen from the firing ship. Fired straight along a row of hexes, those are the next two in the row; otherwise they are the two touching the target's far side.

### Information

**Ring**:
The expanding signal left by a loud action; when it reaches a ship, that ship learns what happened and where, but not who did it. A Fire leaves two (one at the firing ship, one at the centre of its blast), and a Jump's starts where the ship left.
_Avoid_: Information ring, beacon, signal

**Clue**:
What a ship knows about another ship's past position: an action heard from a ring, or a trail, each with a hex and the turn it happened.
_Avoid_: Event, sighting

**Zone**:
The set of hexes the ship behind a clue could be on now, given how many turns have passed.
_Avoid_: Candidate area, search area

**Trail**:
The mark a ship leaves on every hex it stands on; a ship that stands on that hex within a few turns learns how many turns ago another ship was there, but not which. After that the trail has faded.
_Avoid_: Track (that is a bot's guess), footprint, path

**Scorched**:
Describes a hex the Big Gun was aimed at; no ship can enter it again.
_Avoid_: Destroyed hex, wall

**Burnt**:
Describes a hex a blast passed through that was not its target; it stays passable.

**Loud**:
Describes an action that produces a ring (Feed, Fire, Jump).

**Silent**:
Describes an action that produces no ring (Move).

**Hunger**:
The energy every ship loses each turn simply by existing.
_Avoid_: Upkeep, decay

**Starve**:
To be eliminated by reaching zero energy.
_Avoid_: Energy death
