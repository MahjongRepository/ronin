# Game randomness

This document explains how a game gets its random results: the wall of each round, the first dealer
and the seats of the players.

- `backend/game/internal/engine/internal/rng` in the Go engine holds the seed. From the seed it makes the
  order of the seats, the first dealer, and the shuffle and dice of each round.
- `backend/game/internal/engine/internal/wall` splits the shuffled tiles into the live wall and the dead wall.
- The session (`backend/game/internal/session`) creates the seed and gives the players their
  seats. It does this through the seed functions of the engine facade.
- `make measure-wall` measures the results with `backend/game/cmd/measurewall`.

## One seed per game

Each game starts with a seed: 96 random bytes (768 bits) from the operating system (Go's
`crypto/rand`). When the seed is shown or parsed, it is written as 192 hex characters. Everything
the engine draws at random is computed from this seed: the walls, the dice, the first dealer and
the seat order. The replay file stores the 96 bytes, so the game can be replayed from them.

The session's own random choices do not come from the seed and are not reproducible from it: they
use the server process's randomness and decide no tile, dealer or seat
(`backend/game/internal/session/AGENTS.md`, The discard hold and Hand order concealment).

The seed is secret while the game runs. After the game it is public, in the replay. Anyone can then
compute every wall from the seed and compare it with the log.

## The word stream

The engine never reads random values from the seed directly. Each use has its own stream of 64-bit
words:

```
SHAKE256( domain || seed || extra )
```

The parts are joined as bytes: the domain as ASCII text, then the 96 seed bytes, then the extra
bytes. Each word is the next 8 bytes of the output, read as a little-endian unsigned integer. The
domain is a fixed text, different for each use, so two uses never get the same words:

| use | domain | extra |
|---|---|---|
| wall and dice of a round | `ronin-wall-shake256-v1:` | the round number, 4 bytes, little-endian |
| first dealer | `ronin-dealer-shake256-v1:` | none |
| seating | `ronin-seat-shake256-v1:` | none |
| salt of a round's wall hash | `ronin-wall-salt-shake256-v1:` | the round number, 4 bytes, little-endian |

The salt is not read as words: it is the first 16 bytes of its stream (see The wall hash).

The round number starts at 0 and goes up by one after every hand, also after a renchan (a hand
where the dealer stays). So every hand reads a different stream. The seed is secret and random, so nobody can
predict the words. This is why the seed must stay secret until the game ends.

## Uniform numbers

To get a number from 0 to n-1, the engine uses rejection sampling: it reads a word, skips it and
reads the next one while the word is above `2^64 - 1 - (2^64 mod n)`, and returns `word mod n`. So
every number from 0 to n-1 has exactly the same chance, which plain `word mod n` does not give.

A die is such a number for n = 6, plus 1. A pair of dice reads its first die, then its second.

## The wall of a round

There are 136 tile ids: four copies of each of the 34 tile types. Ids 16, 52 and 88 are the red
fives. The engine starts from the ids in order, 0 to 135, and shuffles them with the Fisher-Yates
method: for each position `i` from 0 to 134, it picks a uniform number `r` from 0 to `135 - i` and
swaps the tiles at `i` and `i + r`. Because the picks are uniform, every order of the tiles has
the same chance. After the shuffle, the engine rolls two dice from the same stream.

The shuffled list forms a ring of 68 stacks. Stack `k` has `shuffled[2k]` on top and
`shuffled[2k+1]` under it. Seat `s` owns stacks `17s` to `17s+16`. The dice choose where the ring
is broken, like at a real table. With dice sum `d` and the round's dealer at seat `D`:

```
t = (D + d - 1) mod 4            the seat whose wall is broken, counted from the dealer
b = ((t + 1) * 17 - d) mod 68    the break: d stacks from the right end of that seat's 17
```

- **Dead wall:** the seven stacks `b`, `b+1`, ..., `b+6` (mod 68). The first two are the rinshan
  stacks, drawn in the order top of the first, bottom of the first, top of the second, bottom of
  the second. The next five are the dora stacks: the top of the first one is the dora indicator of
  the round, and each kan dora is the top of the next stack. The ura dora indicator of a stack is
  its bottom tile.
- **Live wall:** the other 61 stacks, going the other way from the break: `b-1`, `b-2`, ...,
  `b-61` (mod 68), each stack top first, then bottom. That is 122 tiles in draw order.
- **Deal:** from the front of the live wall, four tiles to each seat in turn, starting with the
  dealer, three times, and then one tile to each seat. The dealer's first draw is the next tile.
- **Rinshan draw:** each one also takes the last tile of the live wall out of play, so the dead
  wall keeps 14 tiles.

## The wall hash

Each round has a hash that fixes its wall at the deal:

```
wall hash = SHA-256( wall code || salt )
```

- **Wall code:** the whole wall before the deal as ASCII text, two characters per tile: `1m` to
  `9m`, `1p` to `9p`, `1s` to `9s`, `1z` to `7z` (East, South, West, North, White, Green, Red), and
  `0m`, `0p`, `0s` for the red fives. The order is the live wall in draw order, the four rinshan
  tiles in draw order, then the five dora stacks, each top then bottom. That is 272 characters for
  four players and 216 for three.
- **Salt:** the first 16 bytes of the salt stream, written as 32 lowercase hex characters. Without
  it, a player could test guessed walls against the hash. It says nothing about the seed.
- **Hash:** the salt text follows the wall code directly, with no separator and no newline. The
  result is written as 64 lowercase hex characters.

The wall and the salt are secret until the game ends, like the seed. Anyone who has them can check
the hash with an ordinary SHA-256 tool. The length of the wall code is fixed for each number of
players, so the one hash fixes both the wall and the salt. The engine reports the wall it is about
to deal, and the hash is made from that wall, not from the seed, so it also fits a test game that
plays fixed walls.
`backend/game/internal/engine/wall_proof.go` holds the three functions.

## The first dealer

The dealer stream copies the two-throw rule of a real table. Seat 0 throws two dice, and the sum
chooses a temporary dealer. That seat throws again, and the second sum chooses the first dealer.
A sum counts seats from the thrower, the thrower being 1, in seat order:

```
thrower      = (first sum - 1) mod 4
first dealer = (thrower + second sum - 1) mod 4
```

The stream gives the four dice in the order they are thrown. Like at a real table, this is a
little uneven on purpose: out of 1296 possible results, the four seats get 326, 324, 322 and 324.
Each seat is within 0.16 percentage points of 25%. In a game with random seating the seats are
shuffled too, so each player still has a 25% chance to be the first dealer. In a game with
`fixed_seats` the first listed player is always the first dealer (see Seating).

## Seating

The seat stream shuffles the four seats with the same Fisher-Yates method. The players get the
first seats of the result, in the order the players are listed. AI players get the other seats.
This decides the seats of a live game. A replay records the name at each seat, and the replay
loader puts each name back in its recorded seat. So the seating rule is not part of the replay
format.

A game created with `fixed_seats` (used for tournament tables) does not read the seat stream. The
players sit in the order they are listed, starting at the seat of the first dealer from the seed:
the first player is East, the next is South, then West and North. The first dealer still comes
from the dealer stream. The replay records the name at each seat like in any other game, so it
does not store a seating mode.

## Three players (sanma)

A three-player game uses the same seed, word stream, uniform numbers and dice. What differs is the
tile set, the number of seats and the domains below, so one seed gives a three-player game and a
four-player game that share no wall, dealer or seating:

| use | domain | extra |
|---|---|---|
| wall and dice of a round | `ronin-sanma-wall-shake256-v1:` | the round number, 4 bytes, little-endian |
| first dealer | `ronin-sanma-dealer-shake256-v1:` | none |
| seating | `ronin-sanma-seat-shake256-v1:` | none |

- **Tiles:** 2m to 8m are not used, so there are 108 tile ids: 0 to 3 (1m) and 32 to 135 (9m, pin,
  sou and honours). An id means the same tile as in a four-player game. The red fives are ids 52
  and 88. The shuffle starts from these ids in order, then the two dice are rolled.
- **Break:** the shuffled list forms a ring of 54 stacks, and seat `s` owns stacks `18s` to
  `18s+17`. With dice sum `d` and the round's dealer at seat `D`:

  ```
  t = (D + d - 1) mod 3
  b = ((t + 1) * 18 - d) mod 54
  ```

- **Dead wall:** the seven stacks from `b`, with the same roles as in a four-player game.
- **Live wall:** the other 47 stacks, going the other way from the break, 94 tiles. The deal takes
  39 of them in the same way, for three seats, and leaves 55.
- **Rinshan draw:** there can be eight. Each one takes the last tile of the live wall out of play.
  The first four draws take the tiles of the two rinshan stacks. The fifth to eighth draws take the
  tiles that earlier rinshan draws took out of the live wall, the oldest first. So the dead wall
  always keeps 14 tiles, and a hand has at most 55 draws, the rinshan draws among them.
- **First dealer:** the same two throws, counted over three seats:

  ```
  thrower      = (first sum - 1) mod 3
  first dealer = (thrower + second sum - 1) mod 3
  ```

  This has no bias: each seat gets 432 of the 1296 possible results.
- **Seating:** the seat stream shuffles the three seats with the same Fisher-Yates method.
- **Salt:** the domain is the same as in a four-player game.

`make measure-wall` measures four-player walls only.

## Versioning

Every replay stores `RNG_VERSION` (`shake256-v1`, the Go engine's `rng.Version`) and the rules
profile of its game. The two together say how the seed becomes the walls and the first dealer: the
rules profile gives the number of players, and so the tiles and the domains. A replay depends
on how the seed becomes the walls and the first dealer, so any change to that needs a new version.
The replay loader rejects other versions, so an old replay can only be loaded by the code that
recorded it. A change to the seating alone needs no new version, because a replay uses its recorded
names. `RNG_VERSION` does not cover the salt of the wall hash either: the salt changes no wall and no
dealer.

## How much randomness there is

| quantity | bits |
|---|---|
| orderings of 136 labelled tiles | 772.6 |
| walls that look different (copies of a type are the same, red fives differ) | 622.7 |
| seed | 768 |

For one round, the seed has more bits than there are different walls, so the seed size does not
limit which walls are possible. For a whole game, all rounds come from one seed, so not every
combination of walls over all rounds is possible. This is true for any generator that uses a seed.
Nobody can notice it in play, and a longer seed would not change it.

The seed proves that the game matches the seed. The wall hash of a round proves that its wall was
fixed at the deal: a server that changed a tile later could not show a wall and a salt that give the
same hash. Neither proves that the server did not choose the seed on purpose. To prove that, the
players would have to add randomness of their own, and they do not.

## Measured results

`make measure-wall` samples games through these functions and compares each statistic with its
expected value. The default run (5000 games of 4 rounds, so 20000 walls, experiment seed 0, about
half a second) reports this for `shake256-v1`:

| statistic | observed | expected |
|---|---|---|
| tile id by wall position, worst of 18496 cells, tail × cells | 0.57 | warn below 0.001 |
| adjacent tiles of the same type per wall | 3.001 | 3.000 |
| same-type pairs in a 13-tile hand | 1.731 | 1.733 |
| honours in a 13-tile hand | 2.682 | 2.676 |
| red fives in a 13-tile hand | 0.286 | 0.287 |
| positions with the same tile id in consecutive rounds | 1.008 | 1.000 |
| mean shanten of a 13-tile hand, engine / control | 3.582 / 3.574 | equal within noise |
| mean shanten of the dealer's 14 tiles, engine / control | 3.160 / 3.158 | equal within noise |
| dice, first-dealer seats, seat permutations | all ok | exact |
| identical walls in consecutive rounds | 0 of 15000 | 0 |

Shanten is how many tiles a hand is away from tenpai (ready): 0 is tenpai, and -1 is a complete
hand. These are the starting-hand shanten counts of the same run (80000 13-tile hands and 20000
dealer hands on each side):

| shanten | 13 tiles, engine | 13 tiles, control | dealer's 14, engine | dealer's 14, control |
|---|---|---|---|---|
| -1 (complete) | | | 0 | 0 |
| 0 (tenpai) | 6 | 6 | 10 | 18 |
| 1 | 477 | 510 | 473 | 464 |
| 2 | 7447 | 7669 | 3819 | 3888 |
| 3 | 28950 | 28887 | 8866 | 8766 |
| 4 | 31950 | 31859 | 5699 | 5730 |
| 5 | 10490 | 10419 | 1106 | 1110 |
| 6 | 680 | 650 | 27 | 24 |

The table is a short form of the report, which has one row per check and a status on each row:

- **ok:** the check ran and found nothing.
- **warn:** a statistical warning. For a family of cells (for example tile id by wall position),
  the chance of its most extreme cell, multiplied by the number of cells, is below 0.001. For a
  mean, it is further from its expected or control value than the same 0.1% allows.
- **insufficient:** too little data to judge, so the row is not checked: a cell with fewer than 10
  expected hits, or a mean over fewer than 30 games or 20 events. This is common in small runs and
  is not a warning.
- **degenerate:** the values have no spread at all, but do not match the expected value. It counts
  as a warning.

If the generator is correct, each family of checks warns with a chance of at most 0.1%. So a
warning is a reason to run again with another `--experiment-seed`. It does not mean that a bug was
found, and it is never a gate: the run still exits 0. A structural failure is different. The
report's `structure` line counts walls that do not hold every tile once, deals that are not the
front of the live wall, and a game that does not come out the same when it is generated again.
Any of these is a bug, and the run exits 1.

To test a change: save a run with `--json`, change the code, then run again with `--baseline` and
a different experiment seed.

The sampler takes its engine seeds and its control shuffle from a Go copy of Python's
`random.Random`, seeded with fixed strings, so the same arguments always measure the same walls and
hands and print the same report. `backend/game/cmd/measurewall/testdata/python_report.txt` keeps the report of
one small run (200 games of 3 rounds, experiment seed 5), written by a Python implementation of the
same measurement, and the `measurewall` tests check that the sampler still prints it.

## Comparison with a naive shuffle

A common wrong shuffle swaps each position `i` from 0 to 135 with a random position from the whole
wall, not from `i` to 135, so its orders are not equally likely. The same measurement over it
(the shuffle is not in the repo) gives:

| statistic | engine, 20000 walls | naive, 20000 walls | naive, 100000 walls |
|---|---|---|---|
| tile id by position, worst cell z | 4.0, ok | 6.7, warn | 11.7, warn |
| tile type by position, worst cell z | 3.4, ok | 10.6, warn | 19.4, warn |
| adjacent tiles of the same type per wall (3.000) | 3.001 | 3.039 | 3.039, warn |
| same-type pairs in a 13-tile hand (1.733) | 1.731 | 1.740 | 1.746, warn |
| mean shanten of a 13-tile hand, vs control | 3.582 vs 3.574 | 3.568 vs 3.574 | 3.571 vs 3.581, warn |

The naive shuffle fails the position checks at the default size, while its effect on hands, a few
hundredths of a shanten, shows only at 100000 walls. This is why the measurement checks tile
positions and not only hand quality.

## Where the expected values come from

All expected values come from one model: a uniformly random order of the 136 tiles, and fair dice.
None of them come from the engine itself.

- **Tile by position, dora type, seat permutation:** uniform, because every position and seat is
  treated the same.
- **Adjacent same-type tiles:** a wall has 135 pairs of neighbouring tiles. Each pair has the same
  type with a chance of 3/135 (the three other copies among the other 135 tiles), so 3.0 per wall.
- **Same-type pairs in a hand:** C(13, 2) × 3/135 = 1.733.
- **Honours and red fives in a hand:** 13 × 28/136 = 2.676 and 13 × 3/136 = 0.287.
- **Consecutive rounds:** two independent walls have the same tile at a position with a chance of
  1/136, so 1.0 of the 136 positions.
- **Dice:** 1/6 for each face. The sums follow the triangle 1, 2, ..., 6, ..., 2, 1 out of 36.
- **First dealer:** the two-throw rule, counted over all 1296 pairs of throws.
- **Shanten:** there is no formula, so the reference runs the same shanten calculator over hands
  from Python's `random.shuffle` (copied into the sampler). This compares the engine's shuffle with
  an independent shuffle.
