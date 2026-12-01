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
A hex that holds energy a ship can feed on, exactly once.
_Avoid_: Solar system, planet, system

**Wreck**:
What a ship destroyed by a blast leaves behind: a star on its hex holding the energy it carried.
_Avoid_: Debris, corpse, loot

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
A ship's loud leap of two or more hexes in one turn; its ring starts at the hex it left.
_Avoid_: Dash, warp, fast move

**Probe**:
A silent look at a target hex and its six neighbours, sent alongside a Move; it tells only the ship that sent it whether another ship is there.
_Avoid_: Scan, ping, sonar

**Feed**:
A ship consuming the star on its own hex, gaining its energy and removing the star for good.
_Avoid_: Convert, extract, harvest, consume

**Fire**:
Using the Big Gun on a target hex within range.
_Avoid_: Shoot, attack

**Big Gun**:
The weapon every ship carries; it destroys everything on the target hex and its six neighbours.
_Avoid_: Planet killer, weapon

**Blast**:
The seven hexes destroyed by one firing of the Big Gun.

### Information

**Ring**:
The expanding signal left by a loud action; when it reaches a ship, that ship learns what happened and where, but not who did it. A Fire leaves two (one at the firing ship, one at the centre of its blast), and a Jump's starts where the ship left.
_Avoid_: Information ring, beacon, signal

**Clue**:
What a ship knows once a ring has reached it: an action, a hex, and the turn it happened.
_Avoid_: Event, sighting

**Zone**:
The set of hexes the ship behind a clue could be on now, given how many turns have passed.
_Avoid_: Candidate area, search area

**Scorched**:
Describes a hex that has been inside a blast; it stays passable.
_Avoid_: Destroyed hex

**Loud**:
Describes an action that produces a ring (Feed, Fire, Jump).

**Silent**:
Describes an action that produces no ring (Move, Probe).

**Hunger**:
The energy every ship loses each turn simply by existing.
_Avoid_: Upkeep, decay

**Starve**:
To be eliminated by reaching zero energy.
_Avoid_: Energy death
