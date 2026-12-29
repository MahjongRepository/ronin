# Ronin Game Rules

Standard Japanese Riichi Mahjong for four players, and for three (sanma), as the Go game server (`backend/game`) plays it. This document records Ronin's choices among rule variants and its decided edge cases; a rule every Riichi reference gives the same way is left out. Its rules are of three kinds:

- Fixed rules: the same in every game. The engine holds them as constants or logic, and no ruleset can change them. Some are still written as "Enabled" or "Allowed" under Ruleset Settings, to record the variant chosen.
- Ruleset settings: the fields of `backend/game/internal/engine/internal/rules.Ruleset`, set by the ruleset a game plays under (Ronin, the default, Tenhou or RRC, each with a four-player and a three-player form, Ronin's two also in a tonpuu form). Only an entry with a field there is a setting. The values shown are Ronin's four-player ones, and the Tenhou, RRC and Sanma sections list where those differ. The text describes a four-player table; the Sanma section says what a three-player table changes.
- Session timing: the decision clocks under Time Controls. They belong to the game session (`backend/game/internal/session`), not to the engine or a ruleset.

---

## Time Controls

Session timing, the same under every ruleset.

- By default, turns and calls (including ron and chankan) each receive 5 seconds of free decision time, then draw from the same 20-second reserve. A custom table and a tournament can change both.
- Pressing Riichi, or opening the choice between several chii, pon or kan, gives the free decision time once more for that decision, at every speed. The reserve is shared, and time already spent past the free time is charged first.
- Outside Turbo, every hand starts with the full reserve, including the first hand and seats temporarily played by AI. Unused time does not carry over.
- A turn answered within 1 second gives 1 second back to the reserve, never above its full size. The server measures the time and allows 0.3 seconds more for the connection's delay. A call, a pass on one included, gives nothing back.
- The server times a decision out 0.5 seconds after the free time and the reserve end, which makes up for the connection's delay on an answer sent just before the clock runs out; a longer delay can still lose it. The allowance is not shown, and time inside it is charged like any other.
- Turbo is a timer a custom table and a tournament can choose, after Tenhou's 光速 (1+5, where the client acts a second after its count ends): 2 seconds of free decision time and a reserve of up to 5 seconds that starts every hand empty, so only quick turns fill it. The dealer's first turn of every hand has 3 seconds more, for that turn alone: what is left of them does not join the reserve. A round result waits up to 5 seconds.
- Elapsed time beyond the free allowance is charged when a decision ends, including a call resolved by another player, or when its second step starts. Reconnecting within a hand preserves the bank and any running deadline.
- A timeout declares a win when one is offered (tsumo on a turn, ron or chankan on a call), so a completed hand is never lost to the clock; otherwise it passes a call and discards on a turn (the drawn tile when there is one). A seat whose player is disconnected is played the same way. To decline a win, the player passes or discards before the time runs out.
- Round-result confirmation and the game-start confirmation (every player confirms the first deal before the dealer draws, or its timeout confirms for them) use separate timers and do not consume the reserve. A round result waits up to 15 seconds, or the table's free decision time when that is longer (5 seconds in turbo), for each result shown: twice that for a double ron, three times for a triple ron that counts as wins.

## Basic Mechanics

How a hand plays. These rules are fixed unless an entry names a ruleset setting; the settings themselves are described under Ruleset Settings.

### Wall & Draws

- Dead wall (wanpai): Exactly 14 tiles maintained at all times. When a player draws a rinshan (replacement) tile after a kan, the last tile of the live wall moves to the dead wall to maintain 14.
- Exhaustive draw: Occurs when the live wall reaches 0 tiles (all non-dead-wall tiles have been drawn).

### Calls & Turn Order

- Call precedence: Ron > Pon/Kan > Chii; among same-type calls, closer counter-clockwise to discarder wins (for chankan, to the kan caller)
- A call resolves once no player still to answer can change the outcome: after a pon, open kan or ron claim only players who can still ron are waited for, and a chii claim waits for any competing pon, open kan or ron. An outranked player keeps its prompt until the call resolves. Multiple ron claims resolve together.
- A player who can both ron and call a meld (chii, pon or kan) on the same discard is offered all of them and may choose either. Calling the meld instead declines the ron, with the same temporary furiten as passing; any other player's ron still takes precedence over the meld.
- Last discard restriction: The final discard of a hand (when no tiles remain in the live wall after the draw) cannot be called for chii, pon, or kan: only ron is allowed.
- Four kans restriction: The replacement discard of a fourth kan that makes a Four Kans abortive draw cannot be called for chii, pon, or kan: only ron is allowed. (No meld arises on the discard declaring a fourth riichi either: the other three players are in riichi and cannot call.)
- No chombo or dead hand: the engine refuses an illegal action (a noten riichi, a false win, an illegal kan, a kuikae discard), so neither can arise.

### Riichi

- Riichi stick value: 1,000 points per stick (a ruleset setting, the same in every ruleset)
- Riichi bet on interrupted declaration: Not paid (void if the discard is ronned, draws a triple ron, or ends the hand in four winds)
- Riichi discard claimed for a meld: Riichi stands. Ippatsu is lost.
- Riichi at exactly 1,000 points: Allowed (player goes to 0 points; game continues unless another player wins and triggers tobi).
- Shakkin riichi (a ruleset setting): Disabled; a riichi needs at least the riichi stick's value in points. When enabled, riichi is allowed at any score, which may then go negative. A table that turns tobi off enables it (Table rules, below).
- Minimum wall tiles for declaration: 4 (a ruleset setting, 3 in sanma)
- After riichi is established, every discard must be the tile just drawn. The player may instead declare a legal win or a permitted concealed kan. The declaration discard itself may be any tile that keeps the hand tenpai.
- Concealed quad during riichi (ankan): allowed only when the tile just drawn is the kan tile (no okurikan: a quad held before the draw cannot be declared) and the kan changes neither the waits nor the structure of the hand, in every ruleset. Applies to concealed kan only: shouminkan is blocked during riichi.
  - Waits: a kan that narrows the waits, breaks tenpai, or quads a tile that is itself a wait is refused. The waits before and after the kan are compared under our karaten rule (Keishiki tenpai, below): a tile whose 4 copies are all in the player's own hand and melds is not a wait.
  - Structure: every reading of the hand, on every wait, must hold the kan tile as a triplet. 111222333m456p5s waiting on 5s cannot quad a drawn 1m, since 123m can be read three times.
  - Yaku: a change in yaku does not block the kan. 1112235678999m waiting on 4m may quad a drawn 1m or 9m, which gives up chuuren poutou.
- Riichi sticks on exhaustive/abortive draw: Remain on the table for the next hand. What happens to them at game end is a ruleset setting (Leftover riichi sticks, below).

### Furiten

- Furiten scope: Based on the player's full discard history: all tiles the player has discarded this hand, regardless of whether another player subsequently claimed them. Only the player's own discards count: tiles in their melds, and tiles they called from others, are not their discards.
- Discard furiten: Permanent while wait includes a previously discarded tile
- Temporary furiten: Triggered when another player's discard, or an added-kan tile open to chankan, completes the player's hand and the player does not win on it: by passing, by calling a meld on it instead, or because Ron was not possible (no yaku, or already furiten). A riichi player gets riichi furiten instead. Resets on player's next discard.
- Riichi furiten: Permanent for the rest of the hand (never clears)
- Furiten riichi declaration: Allowed (player may declare riichi while in furiten; can only win by tsumo)

### Ippatsu

- Any call (chii, pon, or kan) by any player clears Ippatsu for all riichi players.

### Kan (Quads)

- Minimum wall tiles for kan: 1. No kan on the last live tile drawn or on the final discard; a kan with one live tile left (M-League rules, chapter 2, articles 3-4) moves that tile to the dead wall, and the replacement discard is the hand's last discard.
- Kan after pon/chii on same turn: Not allowed (kan requires a drawn tile)
- Consecutive concealed quads: Allowed without discarding between them (each reveals a new Dora indicator immediately)
- Four quads by same player: Play continues (does NOT trigger abortive draw)
- Four quads by different players (2+): Abortive draw (Four Kans, below)

#### Kan Dora Timing

| Quad Type             | Dora Reveal Timing                                                          | On Rinshan Kaihou | On Ron of Discard    |
|-----------------------|-----------------------------------------------------------------------------|-------------------|----------------------|
| Concealed (Ankan)     | Immediately after declaration                                               | Dora applies      | N/A (before discard) |
| Claimed (Daiminkan)   | At the replacement discard, before Ron, or when a further quad stands       | Dora not revealed | Dora applies         |
| Extended (Shouminkan) | At the replacement discard, before Ron, or when a further quad stands       | Dora not revealed | Dora applies         |

Both timings are ruleset settings (Kan dora timing, below); the table shows Ronin's. A quad whose Dora is immediate reveals it as the quad stands, before the replacement draw, like a concealed quad above.

Deferred Dora is revealed by the replacement discard itself, so a Ron on that discard counts it, with its Ura Dora for a Riichi winner.

When the caller declares another quad on the replacement tile instead of discarding it, the deferred indicator is revealed as that quad stands, at its replacement draw (after its Chankan chance passes, so a robbed quad reveals nothing); the new quad's own indicator then follows its type. A Rinshan Kaihou on that later quad counts the earlier quad's Dora, and not the later one's when that quad is extended, since its own Dora stays deferred. This is our ruling: Japanese Wikipedia names the case as an open question of deferred reveal without settling it.

#### Chankan (Robbing a Quad)

- Allowed on extended quads (shouminkan).
- On concealed quads (ankan), only Kokushi Musou may rob: no other hand qualifies.
- The quad is announced to the table before the players who may rob it decide, and a robbed quad stays declared.
- Ippatsu is not cleared by a robbed quad
- Kan dora indicator is NOT flipped for a robbed quad

### Dora Indicators

- Red fives are inherently 1 dora each, independent of indicators. If a dora indicator also points to 5, a red five counts as 2 dora (1 inherent + 1 from indicator).

### Scoring Fundamentals

- Honba: +300 points per counter (a ruleset setting, +200 in sanma). A ron takes it from the discarder; a tsumo takes +100 per counter from each losing player.
- Noten penalty (exhaustive draw only): 3,000 points total (a ruleset setting, 2,000 in Ronin sanma) redistributed (split evenly among noten payers, distributed evenly to tenpai players). No noten payments on abortive draws.
- Keishiki tenpai (形式聴牌): Counts as tenpai for noten payments, except pure karaten (all 4 copies in own hand/melds). Tiles in the player's own melds count toward the 4 copies, whether concealed or called. Waiting for a tile where all 4 copies are visible in others' discards/melds still counts as tenpai.
- Best reading: A hand that reads several ways scores the reading that pays the most; a tie goes to a real yakuman over a counted one, then to the double forms, then to the reading on the given winning tile, then to the higher han, fu and unrounded fu.
- Final points: each player's difference from the target score, in thousands, plus uma, kept to a tenth of a point (for 42,300, 28,100, 18,600 and 11,000: +52.3, +8.1, −21.4, −39.0). First place adds the oka. Whether they are rounded is a ruleset setting (Final points rounding, below).
- Tie-breaking: When players have equal final scores, the player closer counter-clockwise to the starting dealer ranks higher. The starting dealer is chosen by dice from the game seed, so it is not always seat 0. A ruleset may split ties instead (Tied places, below).
- Double and triple ron riichi sticks and honba bonus: split as the ruleset's Multiple ron sticks setting says (below). For chankan the kan caller takes the discarder's role.

### Liability (Pao)

- Applies to: Big Three Dragons, Big Four Winds. Does NOT apply to Suukantsu (Four Quads).
- Trigger: A pon or open kan of the discard that completes the third dragon set or fourth wind set makes its discarder liable. Closed kans count toward the set, but neither a closed kan nor an added kan is ever a trigger.
- The liability is announced to the table at the call that sets it.
- Liability covers the whole hand, including any other yakuman stacked on the liable one (e.g. All Honors).
- Tsumo: Liable player pays the whole hand and the whole honba bonus; the other two pay nothing. Example: dealer Big Three Dragons + All Honors (96,000): liable player pays 96,000.
- Ron off a player other than the liable one: Liable player pays half the hand and the whole honba bonus; the discarder pays the other half. A ruleset may have the discarder pay the honba bonus instead (Pao honba, below). Example: the same dealer hand by ron: liable player pays 48,000, discarder 48,000.
- Ron off the liable player: They pay the full hand value and honba bonus, as an ordinary ron
- Riichi sticks go to the winner as usual. In a double or triple ron each winner is settled separately: liability applies only to the winner it is for, and the liable player pays that winner's honba bonus, if the winner is the one who receives it (unless they are the discarder).

### Dealer Rotation

- Dealer repeats (renchan): On dealer win, dealer tenpai at exhaustive draw, or abortive draw
- Dealer rotates: On a win with no dealer among the winners, or when dealer is noten at exhaustive draw
- Honba counter: Increments by 1 on dealer repeat, exhaustive draw, and abortive draw. Resets to 0 only when the dealer is not among the winners. If dealer wins (even as one of multiple winners in a double or triple ron), honba increments (renchan).

### Extra Wind (Sudden Death)

Applies when no player has reached the winning score threshold at the end of the game's last wind: a hanchan plays on into West, a tonpuu into South. The text describes a hanchan's West; a tonpuu's South follows the same rules, with South-1 to South-4 in place of West-1 to West-4.

- End condition: Once the dealer has rotated, the game ends if any player's score has reached the winning score threshold (checked after every hand result: win, draw, or noten payments).
- Dealer renchan in West round: A repeat takes priority over the threshold. The game ends only if the dealer wins or is tenpai at exhaustive draw and places first with the threshold reached; otherwise renchan applies, even when another player has reached the threshold. An abortive draw always repeats.
- Rotation continues normally through West-1, West-2, West-3, West-4. If no player reaches the threshold by the end of West-4, the game ends and the player closest to the threshold wins (standard tie-breaking applies).

### Yaku Special Cases

- Haitei (Haitei Raoyue, Under the Sea): 1-han, win on last wall tile (tsumo). A kan replacement tile drawn as the live wall empties is Rinshan Kaihou, never Haitei.
- Ryuuiisou (All Green): Yakuman; green tiles only (2, 3, 4, 6, 8 sou and/or hatsu). Hatsu not required.
- Double Riichi: Riichi on very first uninterrupted discard (2 han). Interrupted by any call (chii, pon, kan, including concealed kan) by any player before the declaration. A call on the declaration tile itself comes after it, so the double riichi stands.
- Nagashi Mangan: Treated as special draw; requires all discards are terminals/honors with none claimed. Only opponent's claiming of player's discards invalidates: player may call others' tiles and still qualify. Payment equivalent to mangan tsumo: if non-dealer achieves it, 4,000 from dealer and 2,000 from each non-dealer; if dealer achieves it, 4,000 from each non-dealer. No honba bonus is paid during settlement, but the honba counter increments by 1 for the next hand (same as exhaustive draw). Riichi sticks on the table are not collected (carry to next hand). Dealer rotation follows exhaustive draw rules (dealer keeps seat if tenpai).

---

## Ruleset Settings

A game is set up with a ruleset: Ronin, the default and the one every live game plays, with the changes of its table (Table rules, below), Tenhou or RRC. Each has a
four-player and a three-player (sanma) form, and Ronin's two also come as a tonpuu, which differs in length only. The values shown are Ronin's for four players; the differences are listed at
the end of this section. The settings a ruleset can change are the fields of
`rules.Ruleset`; an entry below with no field there is a fixed rule, the same in every ruleset.

### Game Structure

- Game type: Hanchan (East + South rounds), or Tonpuu (the East round only), chosen in the table settings. The scores, target, uma and every other setting are the same in both. All-last is South 4 in a hanchan and East 4 in a tonpuu
- Number of players: 4 (3 in sanma)
- Starting score: 25,000
- Target score: 30,000
- Winning score threshold: 30,000 (distinct from target score; controls game-end check after primary wind completes)
- Uma: +20/+10/−10/−20 (first to fourth, in thousands of points)
- Oka: Enabled (25,000/30,000): each player contributes (target_score - starting_score) = 5,000 points; total oka of 20,000 goes to 1st place
- Tobi (negative score): Game ends immediately. Tobi threshold: Below 0 points (0 points does not end the game)
- Agariyame (dealer stops in all-last while leading): Enabled and automatic. One setting covers both the dealer's win (agariyame) and the dealer's tenpai at an exhaustive draw (tenpaiyame). From all-last on, a dealer who wins and places first with at least the winning score threshold ends the game. Ties for first follow the final standings. A dealer tenpai at an exhaustive draw stops the game under the same conditions, nagashi mangan with a tenpai dealer included. An abortive draw never stops the game.
- Extra wind: Enabled. A hanchan with no player at the winning score threshold after South 4 plays on into West in sudden death, up to West 4, and a tonpuu after East 4 into South, up to South 4. When disabled, the game ends after all-last.
- Leftover riichi sticks: Awarded to 1st place at game end, in every ruleset. The setting cannot be turned off as the engine stands: the sticks would then belong to no player, and the engine's check of a finished game requires the final scores to sum to the table's total.
- Tied places: Disabled; equal final scores rank by seat (Tie-breaking, above). When enabled, players with equal scores before the leftover sticks share the higher place (1, 1, 3, 4) and split evenly the uma and oka of the places they cover and, when tied for first, the leftover riichi sticks. An indivisible remainder goes one unit at a time (a tenth of a point, or 100 points of sticks) to the tied players closest counter-clockwise to the starting dealer: three leaders splitting 1,000 points get 400, 300 and 300.
- Final points rounding: Disabled; the points sum to zero without adjustment. When enabled, 2nd to 4th place are rounded to a whole point, halves away from zero (+10.5 to +11, −20.5 to −21), and 1st place takes what keeps the total unchanged.

### Yaku Toggles

- Open Tanyao (Kuitan): Allowed
- Ippatsu: Enabled
- Atozuke (gaining yaku upon winning tile claim): Allowed
- Nagashi Mangan: Enabled, as described under Yaku Special Cases above. When disabled, such a river changes nothing: the hand is an ordinary exhaustive draw with noten payments.
- Renhou (Blessing of Man): Disabled. A ron before the first draw scores only the yaku the hand holds. When set to mangan, a non-dealer's ron before their first draw, with no call or kan made, may win with no other yaku and is worth a mangan that adds no other yaku or dora; a hand worth more than a mangan without it scores its own value instead.

### Call Rules

- Chii: Allowed. When disabled, no chii is ever offered.
- Kuikae (swap-calling): Not allowed
  - Same-tile restriction: For the discard immediately after pon or chii, cannot discard the same tile type that was claimed
  - Suji restriction: For the discard immediately after chii, also forbid the tile that would complete a sequence with the two tiles contributed from hand: calling 1m with 23m forbids discarding 4m; calling 4m with 23m forbids 1m. Calling the middle tile (2m with 13m) adds no suji restriction.
  - Red and ordinary fives share a tile type for kuikae.
  - A chii is legal only if at least one legal discard remains after the meld is formed; a chii shape that would leave only kuikae-forbidden tiles is not offered and is rejected. A pon can never leave such a hand.
- Multiple Ron (Double and Triple Ron): Allowed. Two or three players win on the same tile, and the discarder pays each of them. A ruleset may make the third ron an abortive draw instead (Triple Ron, below). When Atamahane (head bump) is enabled, only the player closest counter-clockwise to the discarder wins, and only they receive riichi sticks.
- Multiple ron sticks: every riichi stick on the table, including one a farther winner deposited this hand, and the honba bonus (+300 per counter) go only to the winner closest counter-clockwise to the discarder; the other winners receive the hand value alone. When disabled, every winner receives the honba bonus, each winner who declared riichi this hand takes their own stick back, and the closest winner takes the other sticks.
- Pao honba: the liable player pays the honba bonus on a ron off another player. When set to the discarder, the discarder pays it. For chankan the kan caller takes the discarder's role in both rules.

### Dora

- Omote dora (face-up indicators): Enabled
- Ura Dora: Enabled (revealed on Riichi win; tiles underneath Dora and Kan Dora indicators)
- Red dora (Akadora): 3 (one per suit, #5 tiles)
  - A pon or chii of a five whose hand holds both a red and a plain copy is offered both ways, with the red five and without it; a pon of the red five itself can take only plain copies, so it is offered once.
- Kan dora: Enabled
- Kan dora timing: Immediate for a concealed kan, deferred for an open (claimed or extended) kan, as in the Kan Dora Timing table above. Each kind can be immediate or deferred.
- Kan ura dora: Enabled

### Abortive Draws

- Kyuushu Kyuuhai (player choice): Any player may declare kyuushu kyuuhai with at least nine distinct terminal/honor types among their 14 tiles on their initial turn, before discarding, provided no player has made a chii, pon, or kan (including concealed kan). Other players' ordinary discards do not end eligibility, and the drawn tile counts toward the nine types. It is the player's choice, offered as an action, never automatic.
- Four Winds: All four players discard the same wind on first turn. Any call before the fourth discard, a closed kan included, prevents it. A riichi declared on the fourth wind discard is not established: the hand ends before the bet is taken, so no stick is deposited.
- Four Riichi: Enabled. After fourth riichi succeeds (if no one wins on the discard). A ron on the declaration discard stands, and the fourth riichi stick is not deposited. When disabled, play continues with the fourth stick deposited.
- Four Kans: Four kans declared by two or more players. The fourth kan completes as usual: its declarer draws the replacement tile and may win by rinshan kaihou, or discards. If that discard is ronned, the ron stands; otherwise the hand ends in an abortive draw once the discard passes (it cannot be called for a meld, and any deferred kan dora is revealed first). A fourth kan that is robbed (an added kan by chankan, or a closed kan by kokushi musou) stays declared but reveals no kan dora, and the ron stands. If the replacement discard also declares the fourth riichi, the abort is reported as Four Riichi; a riichi declared on it that is not the fourth deposits its stick before the abortive draw, so the stick stays on the table. One player holding all four kans plays on, and no fifth kan can be declared.
- Triple Ron: Disabled; all three players win (Multiple Ron, above). When enabled, the hand is drawn if three opponents declare Ron on the same discard or rob the same kan (an added kan, or a closed kan robbed by kokushi musou); no score changes. A riichi declared on that discard is void, and no stick is deposited. Being able to ron is not enough: each eligible player is offered the call, and if one of them passes, the other two win by double ron (or head bump when double ron is disabled).

### Yakuman Options

- Double Yakuman hands: Enabled. Kokushi Musou on a 13-sided wait, Suuankou Tanki (pair wait), Junsei Chuuren Poutou (9-sided wait) and Daisuushii (Big Four Winds) each score a double yakuman. When disabled, each scores a single one.
- Multiple yakuman stacking: Allowed (e.g., Daisuushii + Tsuuiisou = triple yakuman)
- Kazoe Yakuman (13+ han): Enabled, a single yakuman only. When disabled, 13+ han without a yakuman yaku is sanbaiman. Dora (including red, kan, and ura dora) count toward the 13-han threshold.
- Maximum yakuman: sextuple (6x), the most a hand can reach (e.g., Tsuuiisou + Daisuushii + Suuankou Tanki + Tenhou). With double yakuman disabled the most is 4x, for the same hand.

### Scoring Options

- Double wind pair: 4 fu (a ruleset may set 2, the same as a single valued pair)
- Chiitoitsu: Fixed 25 fu, 2 han
- Pinfu tsumo: 0 fu (no additional fu for pinfu tsumo)
- Open pinfu: 2 fu (fu added for open pinfu hands)
- Kiriage Mangan (rounded mangan): Disabled. 4-han/30-fu and 3-han/60-fu hands score their exact values (7,700/11,600), not mangan (8,000/12,000).

### Table rules

The host of a four-player custom table and the owner of a tournament can change nine of Ronin's settings: the starting score to
any they type, each of the others to one other value. A three-player table always plays Ronin's own.

| Setting | Ronin | The other value |
|---|---|---|
| Starting score | 25,000 | 10,000 to 100,000 in whole hundreds |
| Uma | +20/+10/−10/−20 | +30/+10/−10/−30 |
| Oka | 20,000, 5,000 from each player | Off |
| Tobi | Below 0 | Off, with riichi at any score (shakkin riichi) |
| Agariyame (tenpaiyame included) | On | Off |
| Extra wind | On | Off: the game ends after all-last |
| Tied places | Ranked by seat | Split |
| Double yakuman | On | Off |
| Triple ron | All three win | Abortive draw |

The starting score and the oka are independent. The target, which only the final points are counted from, is 5,000 above the
start with the oka and the start itself without it. The winning score threshold is 30,000 whatever the oka is, or the start
where that is higher. Under 10,000 the four players hold too few points for anyone to reach
30,000 in a normal game.

The "Tournament" preset starts at 30,000 without an oka, sets all the others but the triple ron to their other value and turns the hints off, for the online tournaments of the Mahjong Portal
(mahjong.click, Регламент онлайн-турниров, as of 26 December 2026); the rest of that regulation is Ronin's own values. It
lists four abortive draws (kyuushu kyuuhai, four winds, four riichi, four kans); a triple ron is not one, so all three win. It
allows a riichi below 1,000 points, which tobi off brings with it, as in a Tenhou lobby without tobi.

### Tenhou

The rules of tenhou.net's hanchan with red fives. The ruleset differs from Ronin's in two settings: double
yakuman is off, with four players or three, and with four players a triple ron is an abortive draw.

Three of Ronin's fixed rules differ from tenhou.net's on purpose. They hold in every ruleset, this one included:

| Rule | Ronin | tenhou.net |
|---|---|---|
| Kokushi Musou robbing a concealed kan | Allowed | Not allowed |
| A wait whose 4 copies the player holds | No wait; copies in the player's melds count | No wait only when the concealed hand holds all 4 |
| Concealed kan in riichi | Must keep the waits and the structure of the hand | Must keep the waits only |

### RRC

The Russian riichi community's rules (Регламент RRC, version 2.0 of 4 July 2026) with no tournament
variation. They differ from Ronin's values above in these settings, and in no other:

| Setting | Ronin | RRC |
|---|---|---|
| Starting score (target 30,000 in both) | 25,000, so an oka of 20,000 | 30,000, so no oka |
| Uma | +20/+10/−10/−20 | +30/+10/−10/−30 |
| Tobi | Below 0 | Off |
| Agariyame (tenpaiyame included) | On | Off |
| Extra wind | On | Off: the game ends after South 4 |
| Shakkin riichi | Off | On: riichi at any score |
| Kan dora for an open kan (immediate for a concealed kan in both) | Deferred | Immediate |
| Multiple ron sticks | Every stick and the honba bonus to the closest winner | Each winner receives the honba bonus and their own riichi stick, the closest the other sticks |
| Pao honba on a ron off another player | The liable player pays | The discarder pays |
| Tied places | Ranked by seat | Split |
| Double yakuman | On | Off |
| Renhou | Off | Mangan |
| Nagashi mangan | On | Off |
| Abortive draws (kyuushu kyuuhai, four winds, four riichi, four kans) | On | Off |

- Tied places: RRC only says the leftover sticks are split equally, and its own scoring software rounds each share down to a whole point (1,000 among three: 333 each, 1 point lost); ronin keeps scores in hundreds and gives the remainder to the tied player closest to the starting dealer instead (400, 300, 300)

### Sanma

Three-player mahjong as the large online platforms play it, with Tenhou's value where they differ. The
lobby offers it as a table of its own (`docs/architecture.md`, Game modes).

Ronin's sanma starts from its four-player values above and changes these settings, and no other. Tenhou's sanma
makes the same changes to Tenhou's, and has no triple ron draw:

| Setting | Ronin, four players | Ronin, sanma |
|---|---|---|
| Starting score | 25,000 | 35,000 |
| Target score and winning score threshold | 30,000 | 40,000, so an oka of 15,000 |
| Uma | +20/+10/−10/−20 | +20/0/−20 |
| Honba | 300 | 200 |
| Noten penalty, in total | 3,000 | 2,000 |
| Minimum wall tiles for a riichi | 4 | 3 |
| Chii | Allowed | Off |
| Setting a North aside (nuki) | Off | Allowed |
| Four winds, four riichi | On | Off |

The RRC regulations have no sanma. The engine's RRC sanma is the RRC's four-player rules with the honba, the minimum
wall for a riichi, chii and nuki of the table above. The start of 35,000, the uma of +15/0/−15 and the noten penalty of 3,000
in total are those of the sanma preset of the Pantheon tournament system. Pantheon sets no target; the engine's is 35,000, its
own choice, so that there is no oka. No live game plays RRC sanma.

A three-player table also changes what follows from the number of seats and the tiles. The text gives Ronin's and Tenhou's
values. RRC sanma differs where the RRC section above does: no abortive draws (four kans after a nuki included), no nagashi
mangan, no extra wind and tied places split. Its noten penalty moves 1,500 where the text says 1,000.

- Seats: East, South and West, in that turn order. The missing North's chair stays empty for the whole game, so the players who started as East and West sit across from each other.
- Tiles: 2m to 8m are not used, which leaves 27 kinds and 108 tiles with two red fives, 5p and 5s. A 1m dora indicator points to 9m; every other indicator points as in a four-player game, a West indicator to North.
- Wall: 14 tiles stay in the dead wall, and 55 live tiles are left after the deal, so a hand that runs to an exhaustive draw has exactly 55 draws, replacement draws included. The wall holds 8 replacement tiles (`docs/rng.md`).
- Tsumo: each of the two opponents pays the share it would pay at a four-player table, and nobody pays the missing player's share (tsumo loss). A 3 han 40 fu tsumo by a non-dealer brings 2,600 from the dealer and 1,300 from the other player. A ron is worth the same as at a four-player table.
- Honba on a tsumo: 100 per counter from each of the two opponents.
- Pao on a tsumo: the liable player pays what the tsumo brings with tsumo loss, 24,000 for a non-dealer's yakuman and 32,000 for the dealer's, and the whole honba bonus.
- Noten penalty: one tenpai player receives 1,000 from each of the others; two tenpai players receive 1,000 each from the third.
- Nagashi mangan: paid as a mangan tsumo with tsumo loss, so a non-dealer receives 4,000 from the dealer and 2,000 from the other player, and the dealer 4,000 from each.
- Length: each wind has three hands. A hanchan is East 1 to 3 and South 1 to 3; with nobody at 40,000 after South 3 it plays on into West, up to West 3. The all-last rules that name South 4 and West 4 above apply from South 3 and to West 3. A tonpuu is East 1 to 3, and plays on into South, up to South 3.
- Three riichi do not end the hand. Kyuushu kyuuhai and four kans by two or more players are the only abortive draws.
- A finished game has three places; a tie goes to the player closest counter-clockwise to the starting dealer, as at a four-player table.

#### Nuki (setting a North aside)

A player may set a North aside as a bonus tile: it lies face up beside the hand for the rest of the hand, the player draws a
replacement tile from the dead wall, and the turn goes on.

- When: on the player's own turn after a draw, while at least one live tile is left. Any North in the hand will do, the dealer's first turn, an open hand and the replacement tile of a kan or of another nuki included. Not right after the player's own pon, which draws no tile.
- In riichi only the North just drawn may be set aside.
- It is never forced. A North can also be kept, discarded, ponned or used in a kan; a set of Norths has no yaku.
- It is neither a call that opens the hand nor a kan: the hand stays closed, the kan count does not change and nuki turns no dora indicator of its own. The North is not a discard, so nagashi mangan and the player's own furiten do not see it, and the player's same-turn furiten lasts until the discard. A player who sets aside a North that would have completed the hand is not furiten for it, in riichi too: the win was theirs to take by tsumo, not one passed on another player's tile.

What happens, in order:

1. The other two players may win on the North by ron. The hand needs a yaku, and no Chankan is scored. Ippatsu still counts. Both may win, and the player who set the North aside pays as the discarder. The hand then ends with no dora turned and no tile drawn.
2. A player who waits on the North and does not win on it, for lack of a yaku too, is in temporary furiten, or riichi furiten after a riichi.
3. With four kans by two or more players on the table, the hand ends here in the Four Kans abortive draw, with no replacement draw.
4. Ippatsu ends for everyone, and the first go-around is broken for everyone: no Tenhou, Chiihou, double riichi or kyuushu kyuuhai.
5. The deferred dora of an open kan made earlier in the turn is turned.
6. The player draws the replacement tile. A win on it scores Rinshan Kaihou, never Haitei, and no kan is needed.

Value: each North set aside is 1 han of North dora, and each dora, kan dora or ura dora indicator that points to North (a West) adds 1 more per North set aside. Like other dora they are no yaku and count nothing in a yakuman. A North kept in the hand is worth something only if an indicator points to it.

Tenpai: a wait with all four copies in the player's own hand or melds is no tenpai, and Norths set aside do not count toward those copies.
