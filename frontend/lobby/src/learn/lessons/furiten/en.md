## Find every winning tile

The tiles that complete a hand are its winning tiles. This hand has three. Tap all three.

> A tile that completes the hand is a winning tile even if it would give no yaku.

`hand 34567m 789p 55s 666z`

- [ ] 1m: 1m needs both 2m and 3m to make a sequence, and you have no 2m.
- [x] 258m: Right. 2m makes 2m 3m 4m and 5m 6m 7m. 5m makes 3m 4m 5m and 5m 6m 7m. 8m makes 3m 4m 5m and 6m 7m 8m.
- [ ] 9m: 9m needs both 7m and 8m to make a sequence, and you have no 8m.
- [ ] 5s: Three 5s would make a triplet, but the hand would have no pair, and two characters would be left over.

## Furiten

This is the same hand. You cannot always call ron: if even one of your winning tiles is among your discards, ron is forbidden. This is called furiten. Now another player discards 2m, but you cannot call ron. Which of your discards is the reason? Tap it.

> A discard counts even if another player called it and took it away.

`tap discards 5s1z5m6p4z9m` Your discards

`hand 34567m789p55s666z ^ 2m` Discarded by another player

- [ ] 5s: Your two 5s are already the pair, and a third would not complete the hand. It is not a winning tile.
- [ ] 1z: You have no East in your hand, so a single East would not complete it. It is not a winning tile.
- [x] 5m: Right. 5m is a winning tile too, and you discarded it. So you cannot call ron on 2m, 5m or 8m. That is furiten.
- [ ] 6p: 7p 8p 9p is already a group. 6p is not a winning tile.
- [ ] 4z: You have no North in your hand, so a single North would not complete it. It is not a winning tile.
- [ ] 9m: Your winning tiles are 2m, 5m and 8m. 9m is not one of them.

## Tsumo still wins

This hand waits for 5s and 8s. 8s is among your discards, so you are furiten. On your turn you draw another 8s. What do you do?

`discards 4z8s1p9s3z` Your discards

`hand 12399m456p67s555z + 8s` You drew it

- [x] Tsumo: Right. Furiten blocks only ron. You drew 8s yourself, and you even have two yaku: Menzen Tsumo and the three white dragons. So you win, even though you discarded 8s before.
- [ ] Discard 8s: You would throw away a win. Furiten blocks only ron, and you drew this tile yourself.

## Getting out of furiten

Suppose you drew 4s instead. You can now change your winning tiles. Which discard keeps you in tenpai and ends furiten?

`discards 4z8s1p9s3z` Your discards

`tap 12399m456p67s555z + 4s`

- [ ] 123m: This is a finished group. Keep it.
- [ ] 99m: This is your only pair. Without it the hand is not in tenpai.
- [ ] 456p: This is a finished group. Keep it.
- [ ] 6s: 4s and 7s are too far apart to make a sequence. The hand is no longer in tenpai.
- [x] 7s: Right. 4s 6s needs 5s, now your only winning tile. You never discarded 5s, so you can call ron on it.
- [ ] 555z: This is a finished group, and it is your yaku. Keep it.
- [ ] 4s: You stay in tenpai, but 6s 7s still needs 5s or 8s, and 8s is among your discards. You are still furiten.

## Temporary furiten

Furiten can also be temporary. It starts when another player's discard completes your hand and you do not call ron. It ends as soon as you discard a tile on your turn. Your winning tiles are 3p and 6p. Another player discarded 3p, but you passed on the win. Right after that the next player discards 6p. Can you call ron?

> It also starts when you could not call ron because your hand had no yaku.

`discards 1z9m8p3z` Your discards

`hand 234m45p456s99s555z ^ 6p` Discarded by another player

- [ ] Yes: Neither 3p nor 6p is among your discards, but you have just passed on 3p. Until you discard a tile, you cannot call ron on 6p either.
- [x] No: Right. You passed on 3p and have not discarded since. You are in temporary furiten, so you cannot call ron on 3p or 6p.

## When it ends

The same round goes on. You passed on the win with 3p, and now it is your turn: you draw 1m and discard it. Then another player discards 6p. Can you call ron?

`discards 1z9m8p3z1m` Your discards

`hand 234m45p456s99s555z ^ 6p` Discarded by another player

- [x] Yes: Right. You discarded a tile, so the temporary furiten is over. And neither 3p nor 6p is among your discards.
- [ ] No: You passed on 3p before you discarded 1m. That discard ended the temporary furiten, and 1m is not a winning tile.

## Passing after riichi

The same hand, but this time you declared riichi with West, the tile turned sideways. Then another player discarded 3p, but you passed on the win, and later you discarded 1m. Now 6p is discarded. Can you call ron?

`discards 1z9m8p3z'1m` Your discards

`hand 234m45p456s99s555z ^ 6p` Discarded by another player

- [ ] Yes: Without riichi, discarding 1m would have ended furiten. After riichi it does not end, so only tsumo can win.
- [x] No: Right. If you pass on a winning tile after riichi, you are furiten until the end of the round. Only tsumo can win.

## Before you declare riichi

After riichi you cannot change your winning tiles, so check your discards first. Which discard leaves you in tenpai and not furiten?

`discards 1z3m9s5z` Your discards

`tap 457m34599p12367s + 8s`

- [x] 4m: Right. 5m 7m needs 6m, and 6m is not among your discards. After riichi you can win by ron or tsumo.
- [ ] 5m: 4m and 7m are too far apart to make a sequence. The hand is not in tenpai.
- [ ] 7m: 4m 5m needs 3m or 6m. Two winning tiles look better, but 3m is among your discards, so you could not call ron on either.
- [ ] 345p: This is a finished group. Keep it.
- [ ] 99p: This is your only pair. Without it the hand is not in tenpai.
- [ ] 123s: This is a finished group. Keep it.
- [ ] 678s: This is a finished group. Keep it.

## Question 1 of 3

You have not passed on a win. Another player discards 4m, and with it you have Tanyao. Can you call ron?

`discards 4z9p1m7z8m` Your discards

`hand 23m34588p234666s ^ 4m` Discarded by another player

- [ ] Yes: 4m does give you Tanyao, but 1m completes the hand too, and you discarded it. That blocks ron on both.
- [x] No: Right. 1m and 4m are both winning tiles, and you discarded 1m. It counts even though 1m would give you no yaku.

## Question 2 of 3

You declared riichi. Then another player discarded 4m, but you passed on the win and did not call ron. Two turns later you draw 1m. What do you do?

`discards 2z9p6z'1s5z` Your discards

`hand 23678m345p22s789s + 1m` You drew it

- [x] Tsumo: Right. After passing in riichi you are furiten until the end of the round, but furiten never blocks tsumo.
- [ ] Discard 1m: You are furiten, but that blocks only ron. 1m completes 1m 2m 3m, and you drew it yourself.

## Question 3 of 3

You drew 9s, and now you want to declare riichi. Which discard leaves you in tenpai and not furiten?

`discards 9m1z5z1s2z` Your discards

`tap 234m123678p378s1z + 9s`

- [ ] 234m: This is a finished group. Keep it.
- [ ] 123p: This is a finished group. Keep it.
- [ ] 678p: This is a finished group. Keep it.
- [ ] 3s: You would need a second East for the pair, but East is among your discards. You would be furiten.
- [ ] 789s: This is a finished group. Keep it.
- [x] 1z: Right. The four groups are ready, and a second 3s makes the pair. You have not discarded 3s.

# Recap

- You are furiten if even one of your winning tiles is among your discards.
- Furiten blocks ron on all your winning tiles, but never tsumo.
- To get out of it, change your winning tiles.
- Passing on a win puts you in temporary furiten until your next discard. If you pass after riichi, you are furiten until the end of the round.
- Before riichi, find all your winning tiles and check your discards.
