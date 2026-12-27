## The tiles

There are 34 different tiles, four of each. Three suits run from 1 to 9; the seven honors have no numbers. Tap any tile to see its name.

- 123456789m Characters (m): {tile}: characters
- 123456789p Circles (p): {tile}: circles
- 123456789s Bamboo (s): {tile}: bamboo
- 1234567z Honors: {tile}: honor tile

## Sequence

A sequence is three numbers in a row, all in one suit. Tap the three tiles that make one.

`tap 189m456p / 6s123z`

- [ ] 189m: Numbers do not wrap around. 1 never follows 9, so 8m 9m 1m is not a sequence.
- [x] 456p: Right. 4p 5p 6p are three circles in a row.
- [ ] 6s: 6s is bamboo. Only circles can join 4p and 5p in a sequence.
- [ ] 123z: Only number tiles can form a sequence. These are honors.

## Triplet

A triplet is three identical tiles. Tap the three tiles that make one.

`tap 5m3345p5999s`

- [ ] 5m5p5s: The number is the same, but the suits differ. These are three different tiles.
- [ ] 33p: Two identical tiles are a pair. A triplet needs a third 3p.
- [ ] 4p: 4p fits the sequence 3p 4p 5p, but a triplet needs identical tiles.
- [x] 999s: Right. Honors can make triplets too.

## A complete hand

A group is a sequence or a triplet. A pair is two identical tiles. Most winning hands have four groups and a pair. Tap the pair.

`tap 44678m345p / 567s777z`

- [x] 44m: Right. 4m 4m is the pair, and the other 12 tiles are the four groups.
- [ ] 678m: This is one of the four groups, a sequence.
- [ ] 345p: This is one of the four groups, a sequence.
- [ ] 567s: This is one of the four groups, a sequence.
- [ ] 777z: This is one of the four groups, a triplet of red dragons.

## One tile away

This hand needs one more tile to win. That is called Tenpai. Which tiles complete it? There are two.

`hand 44678m345p / 67s777z`

- [ ] 4m: Three 4m would make a triplet, but the hand would have no pair, and 6s 7s would still be unfinished.
- [ ] 2p: 3p 4p 5p is already a group. 2p adds nothing to it.
- [x] 58s: Right. 5s makes 5s 6s 7s, and 8s makes 6s 7s 8s.
- [ ] 9s: 6s 7s needs the tile right before or right after it. 9s is one too far.

## Draw and discard

On your turn you draw one tile, then discard one. You drew 1p. Which discard keeps you in Tenpai?

`tap 44678m345p / 67s777z + 1p`

- [ ] 44m: This is your only pair. Without it the hand is not in Tenpai.
- [ ] 678m: This is a finished group. Keep it.
- [ ] 345p: This is a finished group. Keep it.
- [ ] 67s: 6s 7s is waiting for 5s or 8s. Without it there is no tile to win on.
- [ ] 777z: This is a finished group. Keep it.
- [x] 1p: Right. 1p fits nothing, and the hand still waits for 5s and 8s.

## Tsumo and Ron

Call Ron to win on another player's discard, Tsumo to win on a tile you draw yourself. Another player discards 8s. Which call wins?

> A win also needs a yaku, a scoring pattern. Here it is the three red dragons.

`hand 44678m345p / 67s777z + 8s` Discarded by another player

- [x] Ron: Right. The discard completes 6s 7s 8s, so you win by Ron.
- [ ] Tsumo: Tsumo is for a winning tile you draw yourself. This one is another player's discard.

## Two special hands

Two hands win without four groups. Just learn to recognize them.

### Chiitoitsu (seven pairs)

Seven different pairs.

`hand 2255m3388p / 1166s44z`

### Kokushi Musou (thirteen orphans)

Every 1, 9 and honor, and a second copy of one.

`hand 19m19p19s12z / 345677z`

## Question 1 of 3

Which tile completes this hand?

`hand 234567m678p / 555z9s`

- [ ] 78s: The four groups are ready. You need a second 9s for the pair.
- [x] 9s: Right. The four groups are ready, and a second 9s makes the pair.

## Question 2 of 3

You drew West. Which discard keeps you in Tenpai?

`tap 234m44678p / 78s666z + 3z`

- [ ] 234m: This is a finished group. Keep it.
- [ ] 44p: This is your only pair. Without it the hand is not in Tenpai.
- [ ] 678p: This is a finished group. Keep it.
- [ ] 78s: 7s 8s is waiting for 6s or 9s. Without it there is no tile to win on.
- [ ] 666z: This is a finished group. Keep it.
- [x] 3z: Right. West fits nothing, and the hand still waits for 6s and 9s.

## Question 3 of 3

You draw the tile that completes your hand. What do you call?

`hand 234m44678p / 78s666z + 9s` You drew it

- [ ] Ron: Ron is for another player's discard. You drew this tile yourself.
- [x] Tsumo: Right. You drew it yourself, so it is Tsumo.

# Recap

- Four groups and a pair make a winning hand.
- A group is a sequence or a triplet.
- One tile away from winning is Tenpai.
- Ron wins on a discard, Tsumo on a tile you draw.
- Every win also needs a yaku.
