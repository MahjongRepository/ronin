## The price of a discard

You discard 7p, and a player in riichi calls ron with this hand, worth 8,000 points. This is called dealing in, and you alone pay for it. Which other tile would have dealt in?

`hand 234567m56p22567s`

- [ ] 3p: 3p 5p 6p is not a sequence, so 3p does not complete this hand.
- [x] 4p: Right. 5p 6p wait for 4p and 7p. During the round this hand is hidden, so you have to judge the danger from what lies on the table.
- [ ] 8p: 5p 6p 8p is not a sequence, so 8p does not complete this hand.

## Signs of danger

A riichi is the clearest warning. But an open hand can be close too, like this one with three called groups. Which discard is the most dangerous here?

`shown 222678p999p` Three groups called by the player on your left

- [ ] 5m: The called groups are all circles. Characters fit this hand less often.
- [x] 5p: Right. An open hand needs a yaku, and having all tiles in the same suit is a yaku. This player seems to be collecting circles.
- [ ] 5s: The called groups are all circles. Bamboo fits this hand less often.

## Go on or fold

To fold is to give up your win and discard only the safest tiles. A simple rule: against a riichi, fold unless you are in tenpai. Another player has declared riichi. What do you do here?

`hand 2568m5679p34558s + 7m` You drew it

- [ ] Go on: You can make three groups here, but a pair and a fourth group are still missing. You are not in tenpai, and any discard on the way there could deal in.
- [x] Fold: Right. You are not in tenpai, and the riichi player already is. Now keep your points.

## Their own discards

Remember furiten: players cannot call ron on a tile they have discarded themselves. So one of your tiles is completely safe against this riichi. Tap it.

> The sideways tile was discarded with the riichi.

`discards 7z1m6p6s'` The riichi player's discards

`tap 2568m5679p34558s + 7m`

- [ ] 2m: They have discarded 1m, but not 2m. Only exactly the same tile is completely safe.
- [ ] 5678m: None of these is among their discards. Any of them could be the winning tile.
- [ ] 57p: They have discarded 6p, not 5p or 7p. Only exactly the same tile is completely safe.
- [x] 6p: Right. It breaks a finished group, but that no longer matters when you fold. It is safe only against this player, not against the others.
- [ ] 9p: 9p is not among their discards, so it could be the winning tile.
- [ ] 34558s: They have discarded 6s, but none of these. Only exactly the same tile is completely safe.

## Passed after the riichi

Look at the other discards too. The player on your left discarded 5s before the riichi, the player on your right 8m after it. Nobody called ron. Which tile is safe?

`discards 7z1m6p6s'3z` The riichi player's discards

`tap 25678m579p34558s + 3m`

- [ ] 23m: Nobody has discarded 2m or 3m since the riichi. Either could be the winning tile.
- [ ] 567m: Nobody has discarded any of these since the riichi. Any of them could be the winning tile.
- [x] 8m: Right. A hand in riichi keeps the same winning tiles. If 8m were one of them, passing on it would have made the riichi player furiten until the end of the round.
- [ ] 579p: Nobody has discarded any of these since the riichi. Any of them could be the winning tile.
- [ ] 34s: Nobody has discarded 3s or 4s since the riichi. Either could be the winning tile.
- [ ] 55s: 5s passed before the riichi. The hand could still change after that, so 5s may be a winning tile now.
- [ ] 8s: Nobody has discarded 8s since the riichi. It could be the winning tile.

## The most dangerous tiles

If you have no safe tile, avoid the most dangerous ones. Winning tiles most often complete a sequence. Which of these tiles fits into the largest number of sequences?

`tap 1m5p9s4z`

- [ ] 1m: 1m fits into only one sequence, 1m 2m 3m.
- [x] 5p: Right. It fits into 3p 4p 5p, 4p 5p 6p and 5p 6p 7p. Middle tiles that nobody has discarded are the most dangerous.
- [ ] 9s: 9s fits into only one sequence, 7s 8s 9s.
- [ ] 4z: North is an honor. It fits into no sequence at all.

## Suji

5p 6p wait for 4p and 7p. But this player has discarded 4p, so with that wait they would be furiten. Which two tiles does the 4p make safer?

> Tiles three numbers apart in one suit, such as 1p 4p 7p, are called suji.

`discards 1z1s4z2m4p'` The riichi player's discards

`tap 1578p`

- [x] 17p: Right. 2p 3p would wait for 1p and 4p, and 5p 6p for 4p and 7p. With 4p discarded, neither pair of neighbors can win by ron.
- [ ] 5p: 3p 4p would wait for 2p and 5p, and 6p 7p for 5p and 8p. They have not discarded 2p, 5p or 8p, so 5p is still dangerous.
- [ ] 8p: 6p 7p would wait for 5p and 8p. Neither has been discarded, so 8p is still dangerous.

## When suji fails

Safer does not mean safe. This is the hand that the same player was hiding. Which tile wins?

`discards 1z1s4z2m4p'` The riichi player's discards

`hand 345678m68p55789s`

- [ ] 4p: 4p 6p 8p is not a sequence. 4p does not complete this hand.
- [ ] 5p: 5p 6p would still need 4p or 7p, and 8p would be left over.
- [x] 7p: Right. 6p 8p wait for the tile between them, so the discarded 4p does not help. Only 1 and 9 are never between two tiles.
- [ ] 9p: 8p 9p would still need 7p, and 6p would be left over.

## Honors

An honor fits into no sequence. It is dangerous mostly when another player holds a pair of it. You hold three different honors. Which is the safest?

`discards 3z1z3z` All honors discarded so far

`tap 137z`

- [ ] 1z: You see two Easts, one discarded and one yours. The other two can be a pair waiting for a third.
- [x] 3z: Right. You see three Wests, two discarded and one yours. Only one is left, so nobody can hold a pair of them.
- [ ] 7z: No red dragon has been discarded. Someone may well hold a pair, and a triplet of dragons is a yaku.

## No safe tile left

Back to the hand you folded. You drew 2p, and none of your tiles is completely safe. Which discard is the least dangerous?

`discards 7z1m6p6s'3z2z` The riichi player's discards

`tap 23567m579p34558s + 2p`

- [ ] 23m: 3m 4m would win on 2m, and 4m 5m on 3m. The discarded 1m prevents neither.
- [ ] 567m: 3m 4m would win on 5m, 4m 5m on 6m, and 5m 6m on 7m. Nothing they have discarded prevents this.
- [ ] 2p: 3p 4p would win on 2p and 5p. They have discarded neither.
- [ ] 57p: 3p 4p would win on 5p, and 8p 9p on 7p. The discarded 6p prevents neither.
- [x] 9p: Right. 9p is suji of the discarded 6p, so 7p 8p cannot win on it by ron. And 9p is never between two tiles.
- [ ] 3s: 3s is suji of the discarded 6s, so it is a good second choice. But 1s 2s or 2s 4s could still wait for it.
- [ ] 4558s: 2s 3s would win on 4s, and 6s 7s on 5s and 8s. The discarded 6s prevents neither.

## Question 1 of 3

You kept folding. The round ends in a draw, and the riichi player shows this hand. Which of your tiles would have dealt in?

`hand 345678m234p2488s`

- [ ] 2m: 2m does not help 2s 4s, and the last group stays unfinished.
- [ ] 5p: 5p does not help 2s 4s, and the last group stays unfinished.
- [x] 3s: Right. 2s 4s wait for 3s. It was suji of the discarded 6s, and still it was the winning tile.
- [ ] 5s: 4s 5s would still need 3s or 6s, and 2s would be left over.

## Question 2 of 3

Another round. Last turn, after this riichi, you discarded 7s, and nobody called ron. Now you draw 4p. Which discard is the safest?

`discards 9p1z2s4m1p'4z` The riichi player's discards

`tap 1356m2338p36788s + 4p`

- [ ] 1m: 1m is suji of the discarded 4m, so it is safer than most. But a pair of 1m could still wait for a third.
- [ ] 356m: 4m is discarded, but 6m 7m would win on 5m, 7m 8m on 6m, and 1m 2m on 3m.
- [ ] 2338p: 1p is discarded, but 1p 3p would win on 2p, 4p 5p on 3p, and 6p 7p on 8p.
- [ ] 4p: 1p is discarded, so 2p 3p cannot win on it by ron. But 5p 6p would wait for 4p and 7p.
- [ ] 3s: 4s 5s would win on 3s and 6s. They have discarded neither.
- [x] 7s: Right. Nobody called ron on your first 7s after the riichi, so the second one is completely safe against this player.
- [ ] 688s: 7s 8s would win on 6s, and 6s 7s on 8s. They have discarded none of these.

## Question 3 of 3

A new round, and another riichi. But this time you are in tenpai, waiting for 3s and 6s. You drew 8m. What is the best discard?

`discards 3z9s1z5m6p2z'` The riichi player's discards

`tap 234567m22p678p45s + 8m`

- [ ] 28m: You stay in tenpai, and both are suji of the discarded 5m. But another discard keeps you in tenpai and is completely safe.
- [ ] 3467m: Without this tile you are no longer in tenpai, and it is not completely safe either.
- [x] 5m: Right. They have discarded 5m themselves, and 2m 3m 4m and 6m 7m 8m keep you in tenpai. A safe discard does not always mean folding.
- [ ] 22p: This is your only pair. Without it you are no longer in tenpai, and 2p is not safe either.
- [ ] 6p: 6p is completely safe, but it breaks a finished group. You would no longer be in tenpai.
- [ ] 78p: Without this tile you are no longer in tenpai, and it is not completely safe either.
- [ ] 45s: 4s 5s wait for your winning tiles. Without them you are no longer in tenpai.

# Recap

- After a ron, only the player who discarded the winning tile pays.
- Against a riichi, fold if you are not in tenpai.
- The riichi player's own discards are completely safe against that player. So is every tile discarded after the riichi without a ron.
- Suji are safer, but never completely safe.
- An honor is safer the more copies of it you can see.
- Middle tiles that nobody has discarded are the most dangerous.
