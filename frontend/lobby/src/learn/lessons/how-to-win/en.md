## The tiles

There are 34 different tiles, four of each. Three suits run from 1 to 9. Winds and dragons, the honors, have no numbers. Tap any tile to see its name.

- 123456789m Characters (man, m): {tile}: characters
- 123456789p Circles (pin, p): {tile}: circles
- 123456789s Bamboo (sou, s): {tile}: bamboo
- 1234567z 4 winds, 3 dragons: {tile}: honor tile

## Your turn

A game is a series of rounds. In each one, four players race to win. You hold a hand of 13 tiles. Each turn you draw one and, unless you win, discard one. Tap the drawn tile, set apart on the right.

`tap 258m13477p26s146z + 9m`

- [ ] 258m13477p26s146z: These 13 tiles are your hand. The drawn tile lies a little apart, on the right.
- [x] 9m: Right. You now have 14 tiles. If they do not win, discard one to return to 13.

## Pair

A pair is two identical tiles. Tap the two tiles that make one.

`tap 6m689p66s23z`

- [ ] 6m6p: The number is the same, but the suits differ. These are two different tiles.
- [ ] 89p: These numbers are neighbors. A pair needs the same tile twice.
- [x] 66s: Right. 6s and 6s are the same tile.
- [ ] 23z: South and West are both winds, but they are two different tiles.

## Triplet

A triplet is three identical tiles. Tap the three tiles that make one.

`tap 44m567p56777z`

- [ ] 44m: This is a pair. A triplet needs a third 4m.
- [ ] 567p: These are three different tiles. A triplet needs the same tile three times.
- [ ] 56z: White and green are different dragons. A triplet needs the same tile three times.
- [x] 777z: Right. These are three red dragons. Any three identical tiles make a triplet.

## Sequence

A sequence is three numbers in a row, all in one suit. Tap the three tiles that make one.

`tap 189m456p6s123z`

- [ ] 189m: Numbers do not wrap around. 1 never follows 9, so 8m 9m 1m is not a sequence.
- [x] 456p: Right. 4p 5p 6p are three circles in a row.
- [ ] 6s: 6s is bamboo. Only circles can join 4p and 5p in a sequence.
- [ ] 123z: Only number tiles can form a sequence. These are honors.

## A complete hand

Sequences and triplets are groups. Most winning hands are four groups and a pair, 14 tiles in all. Tap the pair that leaves four groups.

`tap 345m 88m 567p 234s 777z`

- [ ] 345m: This is one of the four groups, a sequence.
- [x] 88m: Right. 8m 8m is the pair. The other 12 tiles are the four groups: three sequences and a triplet.
- [ ] 567p: This is one of the four groups, a sequence.
- [ ] 234s: This is one of the four groups, a sequence.
- [ ] 777z: Two of these would make a pair, but the third would be left alone. All three are a triplet.

## Yaku

The shape alone does not win. You also need a yaku, a special pattern or condition. Here it is the triplet of dragons. Tap it.

`tap 34588m567p234s777z`

- [ ] 345m: This sequence completes the shape, but it is not a yaku.
- [ ] 88m: The pair completes the shape, but it is not a yaku.
- [ ] 567p: This sequence completes the shape, but it is not a yaku.
- [ ] 234s: This sequence completes the shape, but it is not a yaku.
- [x] 777z: Right. A triplet of any dragon is a yaku, so this hand can win.

## One tile away

Take out 2s. The hand is now one tile short of a complete shape. That is tenpai. Two different tiles would each complete it. Tap both.

`hand 345m 88m 567p 34s 777z`

- [ ] 8m: Three 8m would make a triplet, but the hand would have no pair, and 3s 4s would still be unfinished.
- [ ] 8p: You could make 6p 7p 8p, but then 5p is left over, and 3s 4s is still unfinished.
- [x] 25s: Right. 2s makes 2s 3s 4s, and 5s makes 3s 4s 5s. Either one is enough.
- [ ] 6s: 3s 4s needs the tile right before or right after it. 6s is one too far.

## Draw and discard

You drew 1p, and it does not win. You may discard any of the 14 tiles. Which discard keeps you in tenpai?

`tap 34588m567p34s777z + 1p`

- [ ] 345m: This is a finished group. Keep it.
- [ ] 88m: This is your only pair. Without it the hand is not in tenpai.
- [ ] 567p: This is a finished group. Keep it.
- [ ] 34s: 3s 4s is waiting for 2s or 5s. Without it there is no tile to win on.
- [ ] 777z: This is a finished group. Keep it.
- [x] 1p: Right. 1p fits nothing, and the hand still waits for 2s and 5s.

## Ron and tsumo

Call ron to win on another player's discard, tsumo to win on a tile you draw yourself. Another player discards 5s. Which call wins?

`hand 34588m567p34s777z ^ 5s` Discarded by another player

- [x] Ron: Right. The discard completes 3s 4s 5s, so you win by ron.
- [ ] Tsumo: Tsumo is for a winning tile you draw yourself. This one is another player's discard.

## The start of a round

Your first hand is usually far from tenpai. Keep pairs and tiles that can still become a sequence, and first discard those that fit nothing. Tap the two that fit nothing.

`tap 3488m2467p3578s3z + 4z`

- [ ] 34m: 3m and 4m are neighbors. 2m or 5m would make a sequence.
- [ ] 88m: This is a pair. It may stay your pair, or a third 8m would make it a triplet.
- [ ] 2467p: 2p and 4p need 3p between them. 6p and 7p need 5p or 8p.
- [ ] 3578s: 3s and 5s need 4s between them. 7s and 8s need 6s or 9s.
- [x] 34z: Right. Honors never make a sequence. You already have a pair, so a single West or North would need two more of the same for a triplet. Single honors are usually the first to go.

## When no tile is alone

Later every tile has a partner, and something still has to go. 3s 4s can be finished by 2s or 5s, but 2p 4p only by 3p. Tap the two tiles to give up.

`tap 23488m24678p347s + 8s`

- [ ] 234m: This is a finished group. Keep it.
- [ ] 88m: This is your only pair. Keep it.
- [x] 24p: Right. Only 3p fits between them, while 3s 4s and 7s 8s can each take two different tiles. Discard one now and the other on a later turn.
- [ ] 678p: This is a finished group. Keep it.
- [ ] 3478s: 3s 4s can take 2s or 5s, and 7s 8s can take 6s or 9s. Two chances are better than one. Keep all four.

## Question 1 of 3

Which tile completes this hand?

`hand 234567m678p9s555z`

- [ ] 78s: The four groups are ready. You need a second 9s for the pair.
- [x] 9s: Right. The four groups are ready, and a second 9s makes the pair.

## Question 2 of 3

You were not in tenpai before you drew 8s. Which discard leaves you in tenpai?

`tap 234m44678p7s4666z + 8s`

- [ ] 234m: This is a finished group. Keep it.
- [ ] 44p: This is your only pair. Keep it.
- [ ] 678p: This is a finished group. Keep it.
- [ ] 78s: 7s and 8s belong together: 6s or 9s would finish the group. Keep both.
- [x] 4z: Right. North fits nothing. 8s joins 7s, and the hand now waits for 6s and 9s.
- [ ] 666z: This is a finished group. Keep it.

## Question 3 of 3

On your next turn you draw 9s. What do you call?

`hand 234m44678p78s666z + 9s` You drew it

- [ ] Ron: Ron is for another player's discard. You drew this tile yourself.
- [x] Tsumo: Right. 9s completes the hand, and you drew it yourself, so it is tsumo.

# Recap

- Most winning hands are four groups and a pair.
- Sequences and triplets are both groups.
- Every win also needs a yaku.
- One tile short of a complete shape is tenpai.
- At the start, keep pairs and tiles close in number, and discard single honors first. Then give up two numbers that only one tile can make into a sequence.
- Ron wins on a discard, tsumo on a tile you draw.
