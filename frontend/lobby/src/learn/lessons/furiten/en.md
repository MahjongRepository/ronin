## No ron button

Another player discards 8s. It completes your hand, and you have a yaku, but no ron button appears. The reason is one of your own discards. Tap that tile.

`tap discards 4z8s1p9s3z` Your discards

`hand 12399m456p67s555z + 8s` Discarded by another player

- [ ] 4z: You have no North in your hand, so a single North would not complete it. Discarding it blocks nothing.
- [x] 8s: Right. You discarded 8s yourself earlier. You cannot call ron on a tile you have already thrown away.
- [ ] 1p: 4p 5p 6p is already a group. 1p would not complete your hand, so it blocks nothing.
- [ ] 9s: 6s 7s needs 5s or 8s. 9s would not complete your hand, so it blocks nothing.
- [ ] 3z: You have no West in your hand, so a single West would not complete it. Discarding it blocks nothing.

## Furiten

A winning tile is one that completes your hand, even if it would give no yaku. If you have discarded one, you are furiten. Now another player discards 5s, your other winning tile. Can you call ron?

> In a game, the word Furiten is shown on the table while you are furiten.

`discards 4z8s1p9s3z` Your discards

`hand 12399m456p67s555z + 5s` Discarded by another player

- [ ] Yes: You never discarded 5s, but you did discard 8s, and it is a winning tile too. That one discard blocks ron on both.
- [x] No: Right. One winning tile among your discards blocks ron on every winning tile, 5s as well as 8s.

## Find every winning tile

To notice furiten, first find all your winning tiles. This hand has three of them. Tap all three.

`hand 34567m 789p 55s 666z`

- [ ] 1m: 1m needs both 2m and 3m to make a sequence, and you have no 2m.
- [x] 258m: Right. 2m makes 2m 3m 4m and 5m 6m 7m. 5m makes 3m 4m 5m and 5m 6m 7m. 8m makes 3m 4m 5m and 6m 7m 8m.
- [ ] 9m: 9m needs both 7m and 8m to make a sequence, and you have no 8m.
- [ ] 5s: Three 5s would make a triplet, but the hand would have no pair, and two characters would be left over.

## Then check your discards

This is the same hand. Which of your discards makes you furiten?

> A discard counts even if another player called it and took it away.

`tap discards 9s1z5m6p4z9m` Your discards

`hand 34567m789p55s666z`

- [ ] 9s: Your bamboo tiles are a finished pair. 9s is not a winning tile.
- [ ] 1z: You have no East in your hand, so a single East would not complete it. It is not a winning tile.
- [x] 5m: Right. 5m is one of your three winning tiles, so you cannot call ron on 2m, 5m or 8m.
- [ ] 6p: 7p 8p 9p is already a group. 6p is not a winning tile.
- [ ] 4z: You have no North in your hand, so a single North would not complete it. It is not a winning tile.
- [ ] 9m: Your winning tiles are 2m, 5m and 8m. 9m is not one of them.

## Tsumo still wins

Back to the first hand. 8s is among your discards, so you are furiten. On your turn you draw another 8s. What do you do?

`discards 4z8s1p9s3z` Your discards

`hand 12399m456p67s555z + 8s` You drew it

- [x] Tsumo: Right. Furiten blocks only ron. If you draw a winning tile yourself, you win, even with a tile you discarded before.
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

## Passing on a win

Your winning tiles are 3p and 6p. A player discards 3p, but you press Pass instead of Ron. The next player discards 6p. Can you call ron?

> If a discard completes your hand but you have no yaku, that counts as passing too.

`discards 1z9m8p3z` Your discards

`hand 234m45p456s99s555z + 6p` Discarded by another player

- [ ] Yes: Your discards are fine, but you have just passed on 3p. That makes you furiten too, and blocks 6p as well.
- [x] No: Right. Passing on a winning tile also makes you furiten, and that blocks ron on all your winning tiles.

## It ends when you discard

Furiten from passing lasts only until your next discard. Your turn comes. You draw 1m and discard it. Then another player discards 6p. Can you call ron?

`discards 1z9m8p3z1m` Your discards

`hand 234m45p456s99s555z + 6p` Discarded by another player

- [x] Yes: Right. Your discard ended that furiten, and neither 3p nor 6p is among your discards.
- [ ] No: You passed on 3p before your last discard. That discard ended the furiten, and 1m is not a winning tile.

## Passing after riichi

The same hand, but this time you declared riichi with West, the tile turned sideways. Then you passed on 3p and later discarded 1m. Now 6p is discarded. Can you call ron?

`discards 1z9m8p3z'1m` Your discards

`hand 234m45p456s99s555z + 6p` Discarded by another player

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

You have not passed on any tile. Another player discards 4m, and with it you have Tanyao. Can you call ron?

`discards 4z9p1m7z8m` Your discards

`hand 23m34588p234666s + 4m` Discarded by another player

- [ ] Yes: 4m does give you Tanyao, but 1m completes the hand too, and you discarded it. That blocks ron on both.
- [x] No: Right. 1m and 4m are both winning tiles, and you discarded 1m. It counts even though 1m would give you no yaku.

## Question 2 of 3

You declared riichi and then passed on 4m. Two turns later you draw 1m. What do you do?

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
- Passing on a win makes you furiten until your next discard, and after riichi until the end of the round.
- Before riichi, find all your winning tiles and check your discards.
