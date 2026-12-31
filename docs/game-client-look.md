# Game client look

This document describes the intended look of the v2 game client's board: what a player sees, how it is composed and
why. The owner's decisions in the core (what may cover what, what is never marked, fixed places) stand until the owner
changes them. Everything else, its descriptions, proportions and layout rules, gives way where it contradicts common
sense or the mobile references: change the document together with the code. Where an `AGENTS.md` or the visual check
disagrees with a decision here, fix that one. A change is accepted by the owner's eye on real screenshots, never by
matching this text. `docs/game-rules.md` is the authority on which situations exist; this document says how each is
shown.

How to read it: every board task reads the core (everything before Zones), then only the section of the zone it touches.

Sizes are constants per viewport: `boardGeometry` computes every length from the board's box and the facts in
`frontend/game_v2/src/entities/table/lib/board-constants.ts`. This document names a constant where a size is a decision
and repeats no value the code holds. A **convention** is how riichi players read tiles on a table (World Riichi
Championship and European Mahjong Association rules) and is not ours to change. A **decision** was made deliberately
after comparing the established online clients, which disagree on most of them.
Anything else describes the current form.

## Principles

- **A map before tiles.** The board is a table with four seat zones a player perceives, not tiles on a void. Every tile
  has an obvious owner and every seat a fixed place for its identity.
- **A parallel oblique view, no camera.** The table is seen from above and a little in front; nothing tapers toward the
  viewer, so a resize never changes how it is seen. Depth comes from the tile bodies alone, which are generated
  (`entities/tile/lib/tile-body.ts`, `npm run bodies`) and never drawn by the stylesheet: one light at the screen's
  top-left for every seat, every lying tile's thick edge toward the screen's bottom. A tile nearer the screen's bottom
  paints over the edge of the one behind it, so no edge lies on a face. Tiles lying together cast one soft shadow and
  need no outline.
- **Composed for ordinary play.** The anchor is a mid-round state with real decisions on screen (States). Dense states
  stay legible but never reshape it.
- **One composition on every screen.** Far seat at the top, side seats at the sides, identities in the same places,
  decisions by the hand, on the smallest phone and on a desktop. No opponent's hand or meld ever stands over the
  player's own hand.
- **The player's next task is the most prominent thing on screen.** At rest the hand dominates; during an offer the
  offer leads; over a result the result leads. Table information stays scannable underneath.
- **Show what is known, never what is guessed.** The board draws the state the server supplied: no invented draw, no
  decremented wall, no deposited stick, no indicator before the event that reveals it. A local countdown is an estimate;
  the server's move is the fact.
- **Pace first.** Motion never blocks input, delays game state or invents a hidden tile's identity.
- **Landscape only** (decision), every game page: the live game, the replay, the board's settings, a broken page.
  A portrait viewport under 768px wide sees the rotate
  panel in the page's place, which says that play goes on (a replay's offers the game history). Where a phone's browser
  can turn the page itself (Android), a live game's panel offers a tap that opens it in full screen, in landscape,
  which also takes the system's bars and its gesture handle off the hand. Where it cannot (iPhone), the panel has the OK
  that starts the game. The panel's buttons stand at the screen's
  foot, in the thumb's reach, and never move as the turn's countdown comes and goes. A wider viewport, such as
  a tall desktop window, keeps the page. A phone's board ignores the bottom safe inset (the owner's decision), so the
  hand sits on the screen's edge. The page mechanics are `frontend/game_v2/src/styles/AGENTS.md`'s.

## Three tiers

Every element belongs to one tier, named before its place is chosen, by what a player loses when it is covered.

- **Furniture**: the table itself. The felt, the zones' tint, the name plates. Anything may cover it, and nothing moves,
  shrinks or keeps room clear to keep it in view.
- **Table**: what a player reads to play. The tiles, the centre, the dora. Furniture never covers it; one table piece
  over another is a layout fault, except the overlaps listed below.
- **Task**: what a player must act on or must not miss. The decisions and their timer, the notices, a result, the game
  end's panel. It stands whole over the tiers below.

The test for a new element: if a tile lay over it, could the player make a wrong move or miss what happened? No makes it
furniture.

### What may cover what

Owner decisions. None is fixed by adding a gap, moving a control or displacing layout.

- The call and pass buttons and the timer may cover the own river and the plates on every board, and on a phone also
  the right seat's strip, its melds and set-aside Norths included. They never cover another seat's
  river tile. Covering the own river hides nothing a prompt needs: a call's source is never in the player's own river
  and the server never offers ron in furiten.
- A sticker card stands above the tiles for its few seconds, under the controls and popups.
- Notices float: they reserve no track, bar, slot or tile, and stand on a panel where one reaches them.
- The waits by a plate, their Furiten label and the pointed tile's panel stand above the tiles and below the task
  controls, reserving no room.
- A callout may cover anything for its moment, an action source included (size over a clear source), but no face of the
  own hand, which takes the taps, and a riichi's never its own riichi tile.
- A river of 21 or more discards, which real play almost never lays, renders in full but may run under other elements or
  clip. Nothing shrinks or moves for it and nothing tests it.

### Never marked

- No marker of any kind (ring, pointer, colour, outline, glow) on the latest discard, on a called discard or on an
  action source. The latest discard is told only by the small gap it lies apart by (Rivers).
- No tsumogiri mark in live play: rivers keep as few tile states as possible, so the latest discard and the riichi tile
  are found at a glance. A replay marks tsumogiri behind its own switch.
- A tile is never outlined except by keyboard focus.
- The seat in turn has one cue, the bar on the centre's edge: no badge mark, no "Your turn" label, no line under the
  hand. An opponent's strip is not a turn cue.

### Fixed places

For one viewport and one set of melds, no draw, discard, offer, riichi or callout changes a table tile's size, the
hand's start or a laid meld's place. Badges, an opponent's full hand reach, the decisions, the timer, the notices and a
replay's controls never move with tile counts or with what a stop shows. No call or kan resizes a meld: every meld is as
long as a pon, and each seat's take one size per viewport, at which four fit beside its hand; only a window too tight for
that at the face floor refits them. A strip reserves its full
reach whatever it holds, and nothing else stands in that reach but a phone's decisions over the right strip. A sanma
seat's place for its set-aside Norths is fixed too, empty or full, and no other tile stands in it.

### Colour and material

- Colour marks an actionable or meaningful state and tile identity (a red five), and nothing else. No state is told by
  colour alone.
- One accent, only for the player's own action (the primary control, a win, the riichi toggle, a focused tile). The turn
  cue is green, not the accent. Red among a badge's states is reserved for away.
- The felt is a deep, slightly warm green, calm and flat. Faces are warm grey ivory, separated from it by value; backs
  are the classic butter yellow, separated by hue, greener and less luminous than the amber accent so a strip of backs
  never reads as a control.
- Text, marks and glyphs keep 4.5:1 at rest, a held-back face included. The transient blue match tint and a replay's red
  deal-in tint may take a glyph under it.
- Floors are safety limits, never sizes to design to: 40px tap targets, the own tile's tap floor on a phone
  (`PHONE_OWN_TAP_FLOOR`, 32x42), the meld face floor (`FACE_FLOOR`), 10px text.

## Composition (decisions)

```
+------------+------------------------------------------------+------------+
| dora       |   [top melds] [top hand] [top name]            | leave, cog |
| round      | l               [top river]                 r  |            |
|            | e                                           i  | right name |
| left name  | f       [left river] [centre] [right river] g  |            |
|            | t                                           h  |            |
|            |   [toasts]      [bottom river]              t  |            |
| furiten    |   [own name]     [kan][pon][chi][pass][timer]  |            |
| switches   |   [OWN HAND ...................... ][melds]    |            |
+------------+------------------------------------------------+------------+
  left bar   table: own row between the side lanes         right bar
```

The diagram shows the rings, the corners and the bars, not exact placements.

- **A walled table without its wall.** The side strips stand at the table's edges, the top strip along its top between
  them, the own row along its bottom between the side lanes. The table is as wide as a full own hand and both lanes,
  centred. Walls are not drawn on the board; the wall count in the centre stands for them and turns red when few tiles
  are left. Only a replay's wall panel draws the wall, where the reader opens it (Replay).
- **Core**: the centre and the four rivers in their pinwheel, compact and centred, sized by the height.
- **Perimeter**: each opponent's strip on its side. A side hand stays close to its river so it reads as the river's
  owner, with no wide empty felt between them.
- **Foreground**: the own hand and its melds at the board's bottom. Nothing is reserved over it, and the decisions take
  no room of their own: they stand in a band along the own row's top, over the bottom river (Decisions).
- **Side bars**: extra width goes to the bars beside the table, never to felt inside it. A bar holds controls and
  notices, never a tile. Left: the dora card at the top, the furiten mark over the play switches at the foot. Right: the
  cog and the leave button at the top, the sticker button at the foot. The felt covers only the table.
- **Two scales.** The river tile sizes every river, the centre and the opponents' hands and melds. The own tile is
  larger, so the own hand is the table's largest thing. Off a phone it is capped (`OWN_BY_RIVER_OFF_PHONE`) because the
  own row stands between the side strips, and a wider row pushes the side hands away from their rivers; the own melds
  are one river tile, secondary to the hand. On a phone the own tile leads the solve, since touch needs it large, and
  gives up at most `PHONE_OWN_GIVEN_FOR_RIVER` px where that buys the rivers a larger tile. The river tile never falls
  as the window grows.
- **Zones.** The foreground is plain felt; the side fields carry a faint tint and the top field a fainter one, their
  edges running from the centre's corners. No line is drawn. The tints show ownership and clip nothing: a long river may
  cross one.
- **Orientation.** A seat's tiles and the score facing it are turned toward that seat as on a real table, every river
  reading left to right from its own seat. A side seat's name turns with its seat; the top name, notices, callouts and
  controls stay upright.

### A table of three

Decision: sanma plays on the same board. Every player keeps the chair of the wind they started the game in, and the
chair of the missing North stays vacant, one side for the whole game: the left one for the player who started as East,
the top for South, the right for West. It follows the viewpoint, live, observing and in a replay. The vacant side draws
nothing at all: no strip, river, plate, tint, score or turn cue, nothing for a screen reader and nothing to press. No
other place moves or grows into it, so a player of both games finds everything where it was, and a result leaves the
same side of its seats empty.

Winds and turn order run round the three players, places on the screen round the four chairs: West's next player sits
past the vacant chair, at the top. A called tile lies toward the side its feeder sits at, as at a table of four, so
East and West feed each other from across.

- **Set-aside Norths.** Decision: they lie by their owners' plates by default. Each seat's lie side by side in a rack on
  the field side of its plate, turned toward the owner: over the own plate, beside a side seat's, under the top one. The
  rest of the board is a table of four's, so the hands and melds keep its sizes. A rack is a fixed place holding all four
  at three quarters of the river tile, and gives way, two by two or under its plate, only where its row has no room. The
  buttons of a ron on the right seat's North hide at most its first one; other calls may cover that rack, and on a phone
  the own one, but a desktop replay's controls, which stay, never do. The waits by a plate start past the Norths laid.
- They take the match tint, the deal-in tint and the dora shine as a meld's tiles do, and no mark of their own, also
  while a ron on one is offered (Never marked).
- **In the corner instead.** Decision: with the Board setting "Set-aside Norths by the player's name" off, a seat's Norths are its
  rightmost meld, whenever they were set aside: one upright tile at the far end of its line, past its oldest meld, at its
  melds' size and turned toward the owner. A second North lies on the first, and from then on a small label counts them
  (×2 to ×4) in the tile's own top left corner, turned with the tile toward its owner.
- That place is held from the round's start, empty or full, so neither a North nor a call moves or resizes anything laid.
- That North stands in the corner at its owner's right, which the lines leave free, never a gap short of it. On a desktop the
  own one lies at the board's edge, its melds beside it, under the right strip, whose hand starts above it; the side
  seats' lie at their lanes' ends. A cog and a leave button on the felt make way for the right seat's: they stand beside the lane where
  the top strip leaves them the room, else over that North. On a phone the side seats' lie at their lines' ends with
  their melds, the lines let down to just over the own row. A phone's felt widens a little into its rails for the own
  ones. The top hand slides toward the right strip as far as its line needs.
- Every opponent's hand and melds then take one tile, the largest that holds four melds and the Norths at every seat: the river
  tile less a twentieth on a wide desktop, up to a sixth less on a phone or in a squarish window. The rivers keep theirs,
  since they are read the most, and the own hand and melds give up a tenth at most. Only on the shortest phones, where
  the face floor does not fit, do a side seat's melds shrink past it.

### Proportions

The sizing rule is `boardGeometry`'s, its results per viewport pinned in
`frontend/game_v2/tests/entities/table/lib/board-geometry.test.ts`. Every opponent hand and meld is exactly the river
tile or within two pixels of it, except at a table of three with the Norths in the corner, which makes room for them, and in a tight box: there a strip's melds are smaller, then close their gaps, to fit
beside the hand's full reach, and the concealed hand keeps its size and place (`strip-layout.ts`). The centre is a rectangle at least as wide
as a six-tile discard row. A board is a phone's under `PHONE_HEIGHT`. The few derived ratios the visual check holds at
the reference viewports are `DERIVED` in `frontend/game_v2/scripts/visual-check/surfaces/board-layout.ts`; this document keeps
no table of them.

### States

The anchor is *East 2, turn 10*: every seat with 8 to 12 discards, one seat with a meld, one opponent in riichi,
ordinary names, one AI player, at three checkpoints: the own turn with a drawn tile, a call offer with its countdown,
and the own riichi declaration. The board is designed around these. Dense states (twenty-discard rivers, four melds a
seat, five dora, long names, several offers at once, the dense results) must stay legible, in order and owned. A state
worth looking at is a storybook story.

### Viewports

Support tiers (decision). The primary sizes are desktops at least 1100px wide and phones from 667x375 in landscape; look
trade-offs are decided for them. A phone's display is boxed shorter by its browser's bars, and the board must still lay
out whole and tappable there. A narrower desktop window is best-effort: free of overlaps and every control reachable,
with no tuning of its own. The reference viewports, where the anchor is looked at, are the 667x375 floor, a notch
phone in landscape (844x390) and 1440x900. The supported browsers and the targeted visual check are
`frontend/game_v2/AGENTS.md`'s (Conventions, Visual check).

### Automated checks

The visual check protects the measurable floor: nothing required hidden, clipped or overflowing, the floors and the
contrast under Colour and material, overlaps by tier, and the held proportions. Clarity, hierarchy and coherence are
judged by eye. A visual failure that can be measured may earn a check; a judgement is never turned into a pixel rule. A
face unreadable at river scale is reported, not redrawn.

### Out of scope

Not built, by decision: avatars, titles and identity decoration beyond the badge; hints that judge the
hand for the player (shanten counts and, in a live game, safe tiles); a
forced auto-discard after idleness (the server's timeout and the AI stand-in cover an absent player); a replay speed
control; a per-round ledger at the game's end. The client is localized (ja, en, ru) under `docs/i18n.md`; this document
names its English text.

## Zones

### Board shapes

- **A window taller than its table needs** never spreads the table over the spare height: the table keeps its aspect,
  centred, framed by the surround on all four sides.
- **A barless desktop.** Where the width binds the river tile and standing the controls over the table reaches a larger
  tile, the felt runs edge to edge: the counters at the table's top-left corner, the cog, the leave button at its left, on the surround over the
  table's top right corner, as the sticker button is under its foot, or at the right lane's top where the surround cannot hold it, the
  switches and the furiten mark at the left lane's foot, or, where the lane's foot cannot hold them (a squarish
  window), the switches' letter column over the own row's start, under the left river's wrapped last row, with the own
  plate and the furiten mark over it beside the column's foot; a replay's status then stands in the free pocket left of
  the top river, never the switches. There they may stand over the left plate, which is furniture.
- **A phone in landscape** keeps the composition on a bounded felt between two rails of the surround, which hold what a
  desktop's bars hold. Where a browser's box is too short for the side lines above the own row, the lanes stand beside
  the own row instead. The felt holds still as the browser's bars come and go.

### Surface

The surround is a flat cool blue-black under a sparse wallpaper of faint tiles. The felt meets it with a soft shadow and
no drawn line. Its grain is one small static image, never a runtime filter, so a low-end phone paints it once. The
settings' Board tab picks the table and back colours, the tile faces, a table pattern and a table image. A pattern is
one faint ink picked against the table colour, so it never competes with a tile. The surround stays as it is whatever
the player picks.

### Centre

A charcoal panel after a parlour's automatic table: four score rails round a slightly darker well, in flat colours, the
rails parted by a thin seam at each corner except on a phone. Each seat's wind and score stand on the rail facing it,
turned to that seat, all four at the same emphasis and centred between the seam and the outer edge, whether the turn's
bar shows or not. Every wind has the same square, and the dealer's is filled red. Kanji winds are set in a Japanese
Gothic face; the round's name keeps the page's language whatever script the winds take. In the well the round name,
large, over the wall count, the honba and the riichi sticks on the table, the draws left leading that line; a wall
running out turns its count red and underlines it, so the state is not told by colour alone. The centre carries no
labels; the Help panel explains the counters. Through a round's result the scores and the riichi sticks stay as they
were before its payments, matching the sticks drawn on the table, in live play, a watched game and a replay: they change
with the next deal or the final standings.

- **Turn cue.** A green bar along the whole edge of the panel on the side of the seat in turn, a shape the riichi stick
  never takes.
- **Riichi stick.** Convention: a seat's accepted stick lies on its side of the centre. Decision: inside the well, along
  its seam, between that side's score and the middle, its room kept while it is absent, so the gap between the centre
  and the rivers stays free. It appears only once the declaration discard has passed without a ron, never when a ron or
  an abortive draw ends the hand on that discard; during the call window riichi is read from the sideways tile and the
  callout.
- **Score differences.** Hovering a badge shows the other seats' scores as signed differences from it; hovering the
  centre does the same for the bottom seat. Where nothing hovers (a phone), a tap on the centre turns the bottom seat's
  differences on and the next tap off, except a tap on a dora that takes presses. Decision: the badge itself carries no
  wind or score.
- **Dora indicators.** Five slots: a face once the event that reveals it has arrived, backs otherwise. By default the
  row stands inside the centre above the round; the Board tab can move it to a card at the table's top-left corner. The
  five stay in one row at every size, and the card never reads as one of the top seat's melds. In either place the row
  is a button at the same drawn size: in a live game it opens the game info dialog (Settings), in a saved
  replay the wall panel (Replay). It takes no press in a watched game. While a double-click on the table would pass or
  discard, one on the dora does too: its first click opens the dialog at once, its second closes it and passes or
  discards.

### Rivers

Convention: each seat's river runs along its side, six tiles to a row, three rows, reading left to right from the seat.
The riichi declaration discard lies sideways; if it is claimed, the declarer's next surviving discard lies sideways
instead.

- Decision: the river starts at the centre's corner on the seat's left (the pinwheel). A narrow visible gap separates a
  river from the centre and from its neighbours; tiles touch inside a river, rivers never touch, so a dense board
  reads as four blocks, never one pile.
- Decision: a claimed tile leaves the river, as on a real table, and stays identifiable in the meld that took it. The
  engine, not the player, judges furiten.
- Decision: a top or bottom river's third row runs on along its line. A side river wraps past eighteen discards into a
  fourth row toward its seat's edge, since a row running on along a phone's short side would cross the hand. Layouts are
  designed for twenty discards, which real play does not exceed in practice.
- **Latest discard.** The newest discard lands a small gap apart from its row and stays there briefly, or for as long as
  a call on it is being decided, then slides back into line (`BOARD_MOTION`). The gap reads the same from every seat, as
  a tile just thrown lies, and is its only sign (Never marked). The next draw, a claiming call or the round's end ends
  it. A static state (motion off, a reconnect, a replay jump) shows the gap while the discard is the table's last
  action.
- **Uneven tiles** (a Board setting, off by default) lay every tile a player puts down, in the rivers, the melds and the
  set-aside Norths, sideways and face-down ones included, a little turned either way, as if by hand: the rivers by up to
  `UNEVEN_TURN_MOST`, the melds and Norths, which are laid down with care, by much less (`UNEVEN_MELD_TURN_MOST`). The
  dora row, the hands and the result panels stay straight, and Norths piled on one place share one turn. Each is drawn
  slightly smaller than its place, since cream tiles laid edge to edge hide their turns. The turn comes from the tile
  and its place alone, so every viewer, a replay and a reconnect show the same table, and no slot, size or motion
  changes. The latest discard keeps its gap and slides back into line still turned: without the gap it is lost among
  tiles that all lie askew, and the gap keeps it distinct from the narrow seams within a row.
- **Action source.** A discard offer's source is the latest discard, told by that gap; a chankan offer's source, the kan
  just declared, carries nothing. While an offer is open no animation or automatic notice covers the source or the faces
  that identify it, except a callout for its moment (What may cover what).

### Hands and melds

- **Melds**, every seat's. Convention: to the right of the hand from the seat's own view, the first meld farthest right;
  the called tile sideways, at the meld's left, middle or right by who fed it. Decision: every kan is as long as a pon, two
  of its tiles sideways and stacked, both faces visible: an open or added kan's fourth tile on the called one, a closed
  kan's middle two between its two end tiles, face down. An added kan's fourth tile lies head to foot against the called
  one, every other pair the same way round. A player reads who fed a meld from its shape and tells a closed kan from the
  others; an added one from an open one only by that turn, which a face alike upside down (most pins and sous, the white
  dragon) does not show. The seat across's stack ends above its river's third row, and where that seat has one, the latest
  discard in that row lies apart along the row alone, never up under the stack; only a browser-boxed phone under about
  250px high lets a stack meet a discard. Felt shows between the hand and its melds and between each meld and the next,
  past the edge a side seat's upper tile draws into that gap; a desktop's side melds lie on past their hand's line for
  it. Melds stay in one line, never wrapping, and a call moves no meld already laid. A kan just declared, while a chankan
  may still rob it, reads as declared, not completed.
- **Own hand.** Sorted unless the player laid it by hand (Input), from the fixed start of its full reach, the drawn tile set apart at the right (nothing is set
  apart after a pon or chi), its melds at the row's right end. After riichi the locked hand keeps its normal colours.
  Tile states are told apart at a glance: selectable, selected, held back by a rule (kuikae, a riichi discard that
  breaks tenpai) and the tile an answer already played. Decision: a held-back tile is greyed, never darkened or hidden,
  at its normal size and place. A riichi-declaring tile and a played one are lifted, not outlined; on a phone, whose
  decisions stand just over the own row, a declaring tile keeps its place and the greyed tiles mark the rest.
- **Match tint.** Decision: pointing at a tile of the own hand (a hover, or a finger's tap that lifts it) or hovering
  a plate wait tile tints every face-up tile of its kind blue in the rivers, the melds and any hand shown face up, a
  red five matching an ordinary one. The own hand, the viewer's, and the dora never tint. A live game tints only while
  the game gives its players hints; a replay follows its Show hints switch.
- **Deal-in tint.** A replay, behind its own switch, independent of Show hints, tints red every face-up tile that
  another face-up tenpai hand waits on, the bottom hand's included. In a hand the red wins; a river or meld tile takes
  the blue while it matches the pointed one. Live play never shows it.
- **Dora shine.** A live game that gives hints, and a replay with Show hints on, mark every face-up dora in the hands,
  the rivers, the melds and the set-aside Norths: the kinds the turned indicators name and the red fives alike. A long
  streak of warm glaze light, soft at its edges and tapering at its ends, rises to the right across the face and sweeps from its upper left
  to its lower right over the ink, swelling and fading as it goes, in about 0.55 s every 2.1 s; between passes the face
  is plain. The pass briefly lightens the print. All visible dora reflections move together: a tile that becomes dora
  or comes into view later joins the others in phase. With motion off there is no shine. Once laid, a meld's tiles shine like any other, whoever fed it. The indicators never
  shine, nor do the action sources (Never marked): the latest discard while it lies apart, the kan an open chankan
  offer names, and the set-aside North an open ron offer names, the other Norths shining on.
- **Opponent strips.** At the river tile's scale: backs in live play, faces where a replay or a result reveals them, in
  the same place either way. A concealed tile stands on its edge so a live hand never reads as face-down tiles (a closed
  kan's ends, unrevealed indicators); it shows more back than a strict camera would, as the common mobile clients do. A
  revealed hand lies on the table. The hand stands apart from its own river so neither reads as a row of the other. The
  drawn tile is set apart only where the state identifies one: a reconnect's snapshot cannot tell a held draw from the
  discard a call leaves owed, so after one no gap is drawn until the seat's next draw. A hand's tiles lie edge to edge,
  with no gap between them. A side hand stands centred on its line, and a call leaves it there.

### Badges

One shape for every seat, state and size: the name alone on a flat, opaque dark plate, quiet furniture that never draws
the eye from the tiles. Every name stands by its own hand, on the hand's inner side, turned with its seat (the top name
upright). Long names shorten in the middle so their ends, which tell AI players apart, stay visible; a name is
shortened, never dropped. Each state takes a channel of its own and never changes the plate's outline: away (an AI
standing in for a human who left or never came, the human's name kept, cleared when they return) turns the name's ink
red, its reason in the tooltip. A seated AI player is unmarked:
its name, the seating and the game end tell it. A live game's own badge takes no press; an opponent's opens its sticker
control; a replay's views the table from that seat.

- **Plate waits and furiten.** In a replay with Show hints on, each tenpai seat whose hand is face up has its waits as
  small flat tiles by its plate, those of the hand without its drawn tile, each with the copies left under it, and the
  word Furiten past them where it applies. A replay counts the copies from what its watcher sees (every face-up hand),
  a live game from what the player sees. The latest discard from a hidden hand counts once it settles, with the wall
  count: at the next draw shown, a call or the end of the round, never while it is still open to ron. Hovering a wait
  tile tints the tiles of its kind as Match tint above says. A live game that gives hints shows the player's own waits
  the same way, the label included, and marks those with no yaku (below). The rows take no input but a hovering pointer, reserve no
  room and may cover the edge of a river or a hand.
- **Pointed tile's waits.** In a live game that gives hints, pointing at a discardable tile that leaves the hand tenpai
  shows the waits it leaves and the copies left of each (counted from what the player sees before the discard; a wait
  with none left still shows), in a panel at one place per viewport over the own hand. It takes no input, reserves no
  room and may cover the rivers and the centre. It is the one ornamented thing on the board (a thin gilt frame). A
  discard that leaves the seat in furiten, the pointed tile itself a wait included, says Furiten over the waits. In a
  replay with Show hints on the same panel shows the pointed discard's uke ire, counted from what the bottom seat sees.
- **Waits with no yaku.** In a live game that gives hints, each of the player's own waits an ordinary ron scores
  no yaku on has the small words No yaku over its own tile, in both places above, so a hand with a yaku on one side only
  shows which. By the plate the words stand over the row without moving its tiles, and widen a tile's place where it is
  narrower than they are. The tile keeps its colours, with no filter to paint. Decisions: a silent closed hand is
  marked too, because the panel is where the player still chooses riichi over it; it stands beside Furiten, which can
  pass while the missing yaku stays; it never shows in riichi or while its discard is picked, nor by the plate while a
  win is offered. Yaku of the moment (houtei, chankan, haitei, rinshan, renhou) and those of a self-draw do not
  count, so it never says that tsumo is unavailable. A replay and the watch page do not show it.

### Decisions

The controls have one stable place: a band along the own row's top, right over the hand, from the bottom river's start
to short of the right strip's lane (a phone's from short of the left lane, over the right strip where its lane stands
above the own row). Every prompt stands there, so the pass and the timer are found without looking. The band stands on
solid controls over what it may cover (What may cover what) and keeps clear of the own hand, the centre and every other
seat's river.

- **Rank.** A win (ron, tsumo) outranks every other action; kyuushu kyuuhai ranks with a win since it ends the hand;
  calls, kan and riichi come next; Pass is subordinate and never the most prominent thing on screen. Equally valid
  actions are presented as equals.
- **One box.** Every control is the same box and type. A win and kyuushu alone take the bright accent; riichi, pon, chi,
  kan and kita are deep fills of one weight, each its own hue; Pass is an opaque dark neutral, legible over river tiles
  and never louder than the call it declines. The controls do not animate.
- **Order.** They wrap up from the band's bottom right: the timer at the right end, Pass left of it, the offers left of
  Pass by rank, the highest on top. Without an own meld the controls end at the hand's thirteenth tile and the timer
  stands over the drawn tile, which on a phone keeps Pass nearest the right thumb.
- **Call picker.** Each of chi, pon and kan has one labelled button. With one legal offer a press sends it. With several
  it opens a tile picker in the same band, each choice a button of the same size showing its hand tiles, red fives kept,
  plain fives first. Back, Escape and right-click return to the calls. Opening it gives the base time once more
  per decision, and going back does not take it away.
- **Kita.** One button sets a North aside on one press, whichever Norths the hand holds, since they are all equal. The
  offer holds the turn for the player as a kan's does, also in riichi.
- **Riichi** is a toggle: on, it marks the discards that declare it and greys the rest, and can be undone until the
  discard is sent. Turning it on gives the base time once more per decision; undoing it sends nothing and does not take
  the time away.
- **When they show.** The controls and the timer come up with the tile they are about: a turn's as its draw shows, a
  call's as the discard, North or kan tile it claims lands. With animations off they show at once. The time runs from
  the server's opening, or from the step that restarted it, either way. A right-click answers nothing until they show,
  so no offer is passed unseen.
- Every control keeps visible space around its label. The controls show exactly the offer the server made and vanish as
  soon as the player or a play switch answers it. An expired decision stays visible and looks different from an open
  one: expiry is the client's estimate. After a reconnect the open decision resumes with its remaining time and no stale
  selection.
- **Timer.** The viewer's own countdown as large digits, the base time and the bank apart; the time being spent is the
  large number. Its slot is fixed, so expiry and the bank never move it or the controls, and it never stands on Pass. No
  other seat's time is sent or drawn.

### Input

- A tile of the own hand is a native button. One click or Enter on a selectable tile sends it; one that is not
  selectable takes the press and does nothing. A decision control sends on one click or Enter, except where tiles must
  be chosen. A player may set the mouse to discard in two clicks, which then lift and send a tile as a finger's two taps
  do. On the board, Space ignores the focus on a hand tile or a decision control: a letter key picks a tile or control,
  and Space, or that key again, sends the pick; with nothing picked, Space presses the opening screen's OK while it
  shows, else picks the drawn tile or Pass unless a win is offered. A switch, menu or dialog control keeps its own
  Space (`frontend/game_v2/src/entities/client/AGENTS.md`, Calls and the live board).
- With its setting on (off by default), a mouse's double-click on the table, outside the own hand, the controls, plates
  and panels, does what right-click does on the board: back, pass, or discard the drawn tile. A finger's double tap
  does nothing, since it lands by accident on a phone.
- Focus stays in the hand through a turn: an offer's controls and the play switches are reached from it, and an offer
  opening does not move the focus.
- Decision: a finger discards in two taps, since a phone's tiles sit close enough for a wrong one to be tapped and a
  discard cannot be taken back. The first tap lifts the tile as a hover does, a second on it sends it, one on another
  tile moves the lift, one elsewhere drops it. A riichi declaration's pick takes the same two taps. A sent answer drops
  the lift, so a refused one takes both taps again.
- Decision: while no decision plays a tile (another seat's turn, a call offer), a finger's tap lifts it all the same, to
  show its kind on the table; a second tap on it or one elsewhere puts it down. The lift stays through
  every draw and discard until its tile is played or the round ends, and it counts as the first of a discard's two
  taps: once the player's turn comes, one tap on the lifted tile sends it. A press that lands before the player could
  have noticed the turn (the draw not yet shown, or shown for under 0.2 s) was meant to put the tile down, so it does
  that and sends nothing, whenever the tile was lifted; so does one on a call button that came up that recently over the
  lifted tile, never one elsewhere.
- A live game's own row is laid by dragging a tile sideways along it, by mouse or finger, at any time. The press drags
  only once it has travelled a quarter of a tile across (less is still a press, so a tap's jitter stays a tap). The held
  tile rides raised over the row, casting farther, following the pointer within the row's ends, and its neighbours
  slide aside to open its place; the release lays it there and turns *Auto sort* off.
- Decision: a drag never plays a tile. Its start drops a finger's lift, and its release sends nothing and lifts nothing,
  wherever it ends, back at its start included; there is no drag up to discard. A press that travels that far any
  other way (up, down) without dragging is no press either and sends nothing. While a tile is held no key acts (Escape
  puts it back), and another finger's touches leave it alone. Escape, a cancelled pointer or the row changing under it puts the tile back,
  and that release sends nothing either. The draw set apart is not dragged and takes no tile: a kept draw joins the
  row at its right end.
- An expired decision still takes one answer, since the server alone decides whether it counts. A refused answer reopens
  the decision, with the refusal as a notice.
- The viewer's own discard flies as it is sent; a different answer from the server snaps the board to the truth.

### Play switches

Three toggles at one fixed place in the left bar, outside the table and away from the decisions, one press away and
never behind a panel. They are the client's standing answers, sent exactly where the player's press would be. Above
them *Auto sort*, as in the mobile references' first slot, is the view's alone and sends nothing: on, the row sorts
itself; a drag turns it off, and off, the row keeps the order it lies in, a kept draw joining at its right end. Turning
it off freezes the row as it lies; turning it on sorts it again. Each deal comes sorted with it on. A block of letters
takes three columns where its room holds them, else two, its names' cell across what the last row leaves; a phone too
short for that and the notices' field drops the sorting's chip into a two-by-two, and a squarish desktop's column too
short under the left river drops it too, where a drag still lays the row and the next deal sorts it again. The
switches never stand at the board's top.

- *Auto win* takes a ron once the discard it takes has landed and a tsumo once the draw has shown, each after a short
  pause, so the move is seen before the claim. *No calls* passes a prompt that offers only chi, pon or open kan and
  never touches a ron or the viewer's own turn. *Auto discard* discards a drawn tile on a turn that offers nothing else,
  after a short hold. The exact conditions are `entities/client/model/intents.ts`'s.
- A win outranks a discard or a pass. A switch answers the decision open when it is turned on and each wait the first
  time the client sees it, never one re-sent after a reconnect or reopened by a refusal: those are the player's.
- Decision: all three reset at each deal, since a switch is an instruction about this hand. One setting, off by default,
  keeps Auto win across deals.
- The switches show letters on every board, with a cell that opens their names. A visible live board never hides them;
  a replay has none. A switch that is on colours its letter and lights a dot in its key's corner; the names are a plain legend, the keys
  under them showing which are on.
- **Furiten.** The player's own furiten shows once: on its waits by the plate, or, with none shown (a game without
  hints, a hand not waiting), as the furiten mark, a small neutral label (a dot and the word) over the switches, taking
  no room so the hand never moves. It is not button-shaped, gives no reason the state did not supply and never implies
  that tsumo is unavailable.

### Callouts and stickers

- **Callouts.** Decision: a call, a riichi, a kan, a kita, a kyuushu kyuuhai declaration and a win show as one
  large upright word on a flat dark chip over the caller's own river, for about a second (`CALLOUT_MS`). A riichi announces on its
  declaration discard, a kan on its meld before another seat can rob it, a win on the round result; a double or triple
  ron shows every confirmed winner together.
- **One chip for every call.** Decision: every call has the same shape, dark face, type size and entrance, and a white
  word. Only two stand out: a win's word is the result's gilt, and a riichi's chip has two white corners. No call takes
  its button's colour. The type is as large as leaves a first-row riichi's chip between its tile and the own hand, and larger
  on a short phone, where that chip goes toward the centre.
- **A riichi's chip never covers its own tile.** It stands against the tile, toward the hand from the first row of a
  top or bottom river (toward the centre where a short phone has no room over the own hand) and toward the centre from
  the others, and at a side river over the longer part of the tile's row.
- A chi's and a riichi's word fade in more slowly, so the flying tile stays visible longer. The Animations switch
  off keeps only the fade.
- **Stickers.** A seated player sends one from a smiley button at the board's bottom right, under the cog or centred under the pair, with no
  room reserved and nothing displaced. Sends are rate limited (`STICKER_COOLDOWN_MS`), shown as a ring filling round the
  disabled button. A sent sticker shows to every seat for a few seconds (`STICKER_MS`) as one square card beside its
  sender's plate, so the name stays in view; it sits above the tiles, and nothing is nudged to keep it clear of the play
  area.
- **Hiding stickers.** Pressing an opponent's plate opens a one-button control that hides that seat's stickers; the
  settings' Stickers switch takes every sticker off. While a seat's stickers are hidden its plate shows a struck sticker
  before the name; hiding lasts for the page and sends nothing, and the settings' switch is kept in the browser. A send
  keeps an armed tile. The other seats see no sign of either. Replay and spectator boards have no button.

### Notices

Reconnecting, a lost seat, a server that stopped answering, a table waiting for its players, a slow link, a refused move, an unreadable message, tile faces that did
not load, a phone browser's bars taking room a swipe would give back. They are worded for a player, and a recoverable
interruption looks different from an end.

- While the seat is held, three seconds without an incoming frame while a ping is outstanding shows "Connection
  interrupted", a few seconds before the socket is taken for lost. A ping unanswered for eight seconds shows it too while
  other frames still arrive, since the player's own moves may be stuck. Only a ping answered within three seconds clears
  it, so it stands steady on a slow link and does not flicker with each frame; a drop replaces it in place. It
  cannot tell where the delay occurred, so it names no cause, and its words carry no ticking seconds.

- A round trip of a second or more shows "Slow connection" while the seat is held, since a move then looks stuck before it
  lands; it stands until the round trip is well below that. A shorter lag gets only the cog's badge (Settings).
- The connection's notices never break a word: one wider than its place on a small phone reaches past it, over the left
  strip and its plate.
- A page that loads into an outage says the game is out of reach after three and a half seconds without a connection,
  before its attempt fails.
- Decision: off a phone they are toasts in the core's bottom-left corner, on felt no tile or control reaches, past the
  play switches' column where it stands there, because a bar is too narrow for readable text. On a phone their place is the left rail's top, under the dora card. Either way
  they float (What may cover what).
- An ongoing condition stays until it recovers or ends, and nothing dismisses it; an acknowledgement (the seat back, a
  refused move) leaves on its own. An end says why and offers the way back; a connection replaced by another tab is an
  end, not an error.
- A notice never loses its ending silently: one taller than its place shows whole lines and opens the whole message in a
  sheet, which covers the board by the player's choice and says that play goes on, the countdown running. The board is
  inert under it and the focus stays in it; Close or Escape, which closes this sheet alone, returns the focus to the
  control that opened it.
- Each notice is announced to assistive technology once. Each showing of calls is announced once too; a replay announces
  none while the reader jumps, holds a step or turns the wheel.

### Panels

Round results, the seating at the game's start and end, and the leave question stand over the board's middle and dim it
beneath, each one flat opaque surface. At the primary sizes every panel fits whole; a long yaku list scrolls in place.
No notice changes a panel's box or its tile size. Off a phone a panel stands in the table column, so the bars stay
usable beside it.

- **Opening seating.** The game's length (a sanma game's name, with Tonpuu beside it when it is one) and round, every seat's wind, player and score, the dealer, AI players and the
  viewer. Live, it stands over the dealt table until play starts, its one OK the seat's start confirm. A page that joins
  a game in play shows it once, briefly (`OPENING_SCREEN_MS`); a reconnect on a page that already showed it brings none.
  A ranked game says so first in the heading, and each seat shows its person's rank or its bot's level in words in
  place of the AI mark; the name plates carry neither. Beside OK on a phone, above it elsewhere, stands what each place
  does for the viewer's own points, a rank within reach first; a last place that costs the rank is a warning of its own
  above them, saying that several last places in a row are the reason.
- **Leave question.** Modal, and asked by the leave button and the settings menu alike, so a stray tap loses nothing:
  staying is the clear default. Its dim covers everything, a replay's controls and a call's word included, since
  nothing but the answer acts under it. Live it says that an AI takes the seat over; a replay's and an observed
  game's cost nothing, so they only ask. What plays, a result about to show included, goes on behind the question as if
  it were not there.
- **Leave button.** Decision: the way out stands on the board of a live game, an observed one and a replay, a door in
  the cog's look and size. An observed game's countdown has it too, without a cog, in the place it keeps once the game
  shows. It stands at the cog's left wherever the bar, a phone's rail or the felt holds the two side
  by side, else under the cog. Only where a phone's replay controls fill a rail too narrow for both does it stand at the
  left rail's foot. It takes no room from the tiles of a table of four. In a replay the cog stays lit and in use beside a
  result, and so does this button except at the left
  rail's foot, which a result covers. The rotate panel and an end's panel offer a way out of their own.

### Results

- **Round result.** Decision: the winning hand on top, the winning tile set apart and the melds further apart so they
  never read as the closed hand, a sanma winner's set-aside Norths last, side by side; the indicators in the panel's
  corner, the ura row under them for a riichi winner. Under the hand one scoring column read down, ending in the points,
  large, with a note where a seat's payment is not the hand's (pao, a head bump). Beside it the seats where they sit at
  the table. There is no headline: the winner's card is tagged Ron or Tsumo and the dealer-in's Dealt in. Cards and
  columns keep one size whatever the hand, so nothing moves as pages turn or figures count.
- **Several winners.** A double or triple ron shows one page per winner, the totals cumulative. A ruleset may make a
  triple ron an abortive result with no payouts instead (`docs/game-rules.md`).
- **Draws.** An exhaustive draw shows who was tenpai with their hands and waits, noten seats unrevealed, and the
  payments; all-tenpai or all-noten is said, not left blank. An abortive draw says why. A nagashi mangan, recorded as
  an exhaustive draw, shows as a win's value.
- **When it opens.** In live play a result whose round ends on the page opens after a short hold
  (`HELD_PANEL_DELAY_MS`), so the move that ended the round lands and is seen first. On Turbo the hold is 0.3 seconds
  (`BRIEFLY_HELD_PANEL_DELAY_MS`), so the whole reveal fits the 3 seconds its result screen stays. A page that joins or reconnects at
  a result opens it at once.
- **Staged or settled.** A result reached as it happens (live play, an observed game, a replay's step of one stop
  forward) with motion on stages its first showing: the scoring rows, the han and fu, the limit and points, the seats'
  changes counting into their totals by whole hundreds, so no impossible score passes by, then the placements
  (`result-stages.ts`). The count runs on one beat for every seat, near-equal amounts at evenly lengthening gaps, so it
  slows without a last jump and all seats land together. Only the first showing stages. A page or
  the viewpoint turned, the Animations switch off or turned off midway, a result shown again, a reconnect, and a
  replay's jump, link or step back show it settled, and a screen reader always hears the settled figures. The switch
  off keeps a held result's opening delay. The buttons work throughout and never wait for the count.
- **Peek.** A press on the dim beside a result hides the panel to show the board under it until the press ends; the
  countdown runs on.
- **Pause stops.** A saved replay's autoplay and a held step pause on every result page and at the last stop, so a
  result is read before the next deal (`isPauseStop`). An observed game leaves a result for the next deal, but never
  before each winner's page has stood for its stages and about two seconds more, a turned page as long though it shows
  settled. It then catches up with the table: a whole round played meanwhile may be skipped, its result included.
- **Leaving.** As the next deal comes in live play or a watched game, the result fades out briefly over the new deal,
  with its final figures, taking no input and delaying nothing. A reconnect, a replay's step and the Animations switch
  off drop it at once, a fade under way included.
  A panel that takes another's place (the standings after the last result, the new rank's certificate after the
  standings) replaces it at once and lights up from dim: a fade between two panels full of text mixes their lines.
- **Game end.** The seating panel again: seats in the server's placement order, table points and adjusted results told
  apart, the leftover riichi sticks, the viewer's seat marked and the ways on: the replay, which a test game has none of, and
  Confirm, the primary one, on to the table's follow room, the tournament or the lobby. It does not name how the game
  ended. Everything works the moment it opens; the
  place badges are accented in turn, then the player's new achievements land. A game that ended by tobi is never shown
  as a failure.
- **Rank after a ranked game.** Decision: it heads the achievements' column, so the scores and the buttons stand where
  they are whether or not the server has settled the rank: until then its room is kept, blank. It tells the rank and
  its points before and after, the bar of the points against what the next rank needs, and going up or down in words,
  since each rank counts its own points: going up can show fewer of them and going down more. Going up fills the old
  bar, names the new rank, then shows the new bar; 7 dan has no bar. The achievements land only after it, so the two
  never compete.
  Play again, to the lobby's page for the same game type, is there from the start and opens once the rank is settled or
  the socket has closed, since the lobby seats nobody before.
- **The new rank's certificate.** Decision: after a game that raised the rank, OK opens a diploma in place of the
  standings, and its one button goes where OK would have. Play again and Replay never pass it, nor does an OK pressed
  before the rank is settled, so it holds nobody up. It is one light sheet of paper with no panel round it: the rank in
  brush characters, congratulations by name, the rank granted in words, Ronin's seal with the date at the left and the
  button at the right, where every panel has it. That button is in the paper's ink, since the amber one reads as a
  sticker on paper. The characters and the seal are drawn shapes (`brush-strokes.ts`), so they look the same on every
  device. The sheet lights up in place, then the seal is stamped once. The first half second takes no press, so a double press on OK never skips
  the sheet.
- **New achievements.** Decision: the achievements the player unlocked in this game stand in a column to the right of
  the seats, one alone too, and under them only on a desktop board too narrow for both; by name, the total in their
  heading: gold first, at most four rows (fewer under a rank), the last one counting the rest. Each row's coin stamps as a result's value
  does while its name slides in, one row a beat, all landed within two seconds of the panel opening; a gold one gets
  nothing extra. The coin shows the tier by its colour and by the small holes around its square, none on bronze, two on
  silver and four on gold, so it reads without the colour too; the word is left to a screen reader. The heading's row ends
  in a small gold text link to the page of all the player's achievements; it is no button, so OK stays the one primary
  way on. A game that unlocked nothing shows nothing, the link included, and neither does one whose player turned
  achievements off in the lobby's settings.

### Tile motion

Timings are `BOARD_MOTION` (`entities/table/lib/board-motion.ts`). The decisions:

- A draw appears in its slot without travelling, after the preceding discard has landed; the bottom seat's face-up draw
  settles into it from just above. The wall count drops as the draw appears, never with the discard before it, and
  stays put while a call on that discard is pending. A discard travels from hand to river. Calls assemble their meld
  from the tiles' original places while the caller's hand slides shut over the gap they leave; a face-down hand gives
  adjacent tiles from its middle, which keep their order and land together. A set-aside North flies to its place in a
  time its distance sets, its hand sliding shut as for a call. The replacement tile of a kan or a kita shows once the
  laid tiles and the hand have settled. There is no drawn wall; starting hands and indicators appear at once at each deal, and the
  dealer's opening draw after a short hold, so the dealt tiles are seen alone first and the wall still counts that tile. Live play and a watched game show draws
  alike; a replay shows every draw at once, the dealer's opening draw included, since the reader steps onto it.
- A travelling tile is one solid copy in its destination's look from take-off, and nothing turns in flight. It leaves at
  the size it had where it stood and takes its destination's size early in the flight, so a tile leaving the large own
  hand never seems swapped for a small one. A
  flight whose first frame comes late starts again from its source (`lateStart`), so it is never first seen halfway
  across.
- An opponent's face-down tedashi leaves a hole in the middle of the hand that closes a beat later; a tsumogiri leaves
  none. Live play, a watched game and a replay show it alike. The hole is visual only and delays nothing.
- A riichi stick the server has just accepted drops into its place, never crossing the seat's score, so the acceptance
  reads apart from the declaration. A replay and a watched game show the acceptance on its discard's stop, and the
  stick drops whether it came with the discard or after it, once the discard has landed. Revealed hands replace their
  backs tile by tile, without a flip, once the last discard has settled: the beat a next draw would wait.
- The Animations switch off disables travel and staged reveals. A face-down tedashi still leaves its hole for the
  same beat, since it tells the read; the hand then shuts at once, without the slide. The switch
  starts on and never follows the system's reduced motion. A fresh page, a reconnect, a replay jump or a
  viewpoint change shows the requested position at once. A replay settles the previous stop before the next move, so
  rapid stepping never waits for a backlog.
- A slide that must start on a beat rests inside its own keyframes instead of taking a delay (`leadIn`; the reason
  is `frontend/game_v2/src/entities/table/AGENTS.md`'s, Board motion).

### Sound

The live game plays a synthesized tile clack on the landing of a discard or a set-aside North, a fainter tick
for a draw, a countdown tone for each of a decision's last five seconds, a chime once for each newly seen decision that
offers a call, riichi, kita or a win, and the recorded voices as their callouts show. A game end plays none.

- On Turbo the countdown is silent: its decisions are short enough that the tone would sound on almost every one.
- A repeated or reconnected prompt, a refused answer reopening, an automatic answer and a turn offering only a discard
  do not chime. A reconnect's snapshot plays nothing.
- One volume, a slider in the Sound row beside its switch, scales every sound of the game and the lobby; the sounds keep
  their balance among themselves, so there is no slider per kind. It starts at 50 of 100,
  the loudness the sounds are mixed at, and its top, four times that, is as loud as calls, clacks and chimes can sound
  together without clipping. Letting the slider go plays one sound at the new volume.
- Sounds never stack: clacks or ticks due together sound once, and a tick never sounds over a clack. A chime that
  comes while a clack waits sounds with it, since the chime opens on a clack-like tap.
- A replay plays a move's sounds (no countdown, no chime) on a step on to the next stop, never on a jump, a step back or
  a result's page.
- A browser plays no sound before a click, tap or key on the page, and a wheel is none. So with the sound on a replay
  always opens on its seating, a linked position included, and the wheel never leaves it: Start is that click, and goes
  on to the linked position. Live, the opening seating's OK is that gesture; the screen never speaks of sound.

### Full screen button

A phone's browser bars and Android's gesture handle take or cover part of the board, and only full screen removes the
handle. A live game therefore offers it on the board, in the cog's look and size, on a touch device whose browser has
full screen (never an iPhone). In full screen the same button, its corners turned inward, leaves it, so the player
always sees the way back. It stands under the cog, or under the leave button
standing there, else at the left of the leave button; a window where both places would cover tiles goes without. The
notice that asks for a swipe shows only where the browser has no full screen.

### Settings

A small cog at the right bar's top (over or in the table's top-right corner where the bar is too narrow, Board shapes) opens the settings menu.
It reserves no room. While the connection status has something to say the cog carries a dot in its tone, so a drop shows
without opening the menu. A slow round trip, an ongoing state the player only needs to notice, takes a larger badge of
its own inside the cog's corner instead: signal bars and a mark on the warning colour, never a cause's symbol, with no
motion; its word is the cog's title. While the server stops answering, the notice speaks and the badge stays off.

- Two lines stay above the scrolling rows on either tab: the title, the connection status and the close button, then
  the tabs and the way out. The way out never sits beside the close button, so the two do not read as a pair; its text
  and the cross end on the rows' right edge. Only a status too long for its line is cut short.
- Two tabs: Game (where it opens) holds sound, animations and stickers, then the controls and their help, then in a live
  game the Game info row, and last the language; Board holds the tile indices, the winds, the dora's and
  the set-aside Norths' places and the uneven tiles, then the tiles, then the table, then the reset. Every change
  applies at once.
- The Game info row opens a dialog with the game's rules and, where the server sent one, the hash of the round's wall, a
  button beside it to copy it and, in its sentence, a link to how to check it. The rules are the ruleset (Standard, or
  Custom at a table that changed any), the length (Hanchan or Tonpuu, in a sanma game too), the seconds a turn and a hand's whole
  time bank give, whether hints are on and, across the full width below them, what a custom ruleset changes.
  A ranked game's stakes follow them, as on its opening screen. It blocks the board as Help does while the game goes on behind it, so it takes the focus
  itself, its cross one Tab away with no ring until then; a click or tap on the board beside it closes it too, and does
  nothing else. If the next deal comes while it is open, it shows the new round's hash.
- The lobby's settings are the same ones: the header, the tabs, the groups, the colours and the sizes are shared
  (`frontend/shared/src/settings.scss`, `settings-frame.ts`, `game-settings.ts`, `board-settings.ts`), so the menu wears
  the lobby's green, not the board's gold. Only the frame is the game's own: a panel under the cog that leaves the board
  in sight and in play, where the lobby opens a dialog. A short landscape window tightens the rows in both. Related rows
  share one divided box, with no headings, which a phone's short panel has no room for. A switch is a drawn track, never On and Off in words. Only the control changes a
  setting, never a press on the row's name or picture.
- The menu holds nothing on the board back: a tap or right-click outside it closes it and still does what it would with
  the menu closed, the keys keep working while it is open, and Escape closes it. It never takes the focus: a press on
  it leaves the focus on the board, so arrows, letter keys and a replay's keys act on the board as with the menu closed; Tab
  still reaches its controls, and Escape from one of them closes it back to the cog. Its tabs are a group of pressed
  buttons, not a tab list that would take the arrows. The sticker popup behaves the same way, and the two close each
  other.
- Every setting of the lobby's Game and Board tabs is in the menu on every page, a replay included, even one that acts
  only in a live game: a change there is for the next one.
- A replay has the same cog, header and tabs, with the way back to the lobby and no status. Its menu closes on
  the reader's own keys and moves (`KEEPS_SETTINGS`), unlike live play's.

### Replay

The live game's board, drawn from a chosen viewpoint seat, plus controls. Decision: no narration; the board shows each
move and the centre the round. A replay has no decisions and no play switches.

- **Controls.** Off a phone the moves and options stand in one row over the own hand, along the decisions' band, where
  the band holds them; a window whose band does not stands them at the right bar's foot. On a phone they stand in the
  right rail. The row may cover the bottom river's last row, which the reader steps past. A panel never covers the
  moves, so a replay always moves on; on a phone a panel hides the options but the round list and the tools,
  from the moment it shows and not while it waits to.
- **Hiding the controls.** Where their row stands over the table, an eye button hides it and brings it back, and stays
  put itself, struck through while the row is hidden. It is the cog's twin: the same size and look, mirrored to the left
  side, its foot level with the own hand's; where the side strips leave no room there it stands at the hand's start,
  level with the row and at its buttons' size. The keys, the wheel and autoplay go on without the row. The choice is
  kept in the browser. Controls beside the table, a phone's among them, cover nothing, so they have no such button and
  always show, as an observed game's two options do.
- **Moves.** Play is in the accent. Autoplay has one pace.
- **Click the table.** A click or a finger's tap on the felt, or on a discard, a meld or another hand lying on it, steps
  on as Next does, autoplay stopped. The own hand, the plates and the centre keep their own presses, and the bars and
  rails beside the felt do nothing. Beside an open menu, the round list or a lifted tile it only closes that. It stops
  at a result: the dim beside the panel is the peek's, and a repeat of the tap in the same spot presses none of the
  panel's buttons until the panel has shown for a moment, so quick taps never skip a result.
- **Result's OK.** A result's last page has the live game's OK in the same corner, without its countdown, which steps on
  to the next deal or the game's end. It takes no focus, so Space still plays the replay. A double-click on it, or on
  the next winner's button, counts once.
- **Tools menu.** Opens beside the controls, as the round list does: copy the viewpoint's hand, open it in the hand
  analysis page, download the game's log for AI review (a saved game read whole only), open the wall panel, and the
  switches hide hands, mark tsumogiri, show hints and show deal-in tiles.
- **Wall panel.** Opens from the tools menu or a press on the dora, in the round list's place, also with the controls
  hidden. On top, the game's rules as the live game's Game info names them: the ruleset, left out for a game older than
  Ronin's own rulesets, the length and what a custom ruleset changes. A replay records no timer and no hints, so they are not there. Then, as flat
  tiles: the draws in wall order, in rows of 12 in groups of 4, then the dead wall in its parts: the replacement tiles
  in draw order and, beside them, the dora indicators over the ura dora indicators of the same stacks, faint until
  revealed: an ura dora indicator only by a riichi win's result. A three-player game shows eight replacement tiles: the
  last four are the live wall's last tiles, last first, which stand among the draws too. The dealt tiles are left out.
  The tiles the viewpoint's seat is still to draw are green. They go on past the round's end, with no mark between, with
  those it would have drawn in turn had nobody won, called or declared again. Last, folded: the wall hash, the wall
  code, the salt, one button that copies what was hashed, and a link to how to check it. A taken tile is greyed at the
  next draw, a call, a kan, a North set aside or the round's end; after a discard, that is when it stops lying apart
  (Rivers). Until then it looks undrawn, so the first tile not greyed in its part is the latest drawn; a red five keeps
  its red, and those the viewpoint's seat took are tinted too; a tile a replacement draw moved into the dead wall is
  greyed without a tint. A tile's title, for a pointer and assistive technology, names the seat that took it or is still
  to draw it, or says it is retired. The panel stays open while the reader steps, a round result's buttons included, or
  changes the viewpoint, and the tiles follow; Escape closes it wherever the focus is. It floats over the board and
  scrolls inside itself. An observed game has none, nor does a round whose replay holds no wall.
- **Viewpoint.** It changes three ways: the view control (off a phone), pressing another seat's badge or its score in
  the centre, and pressing a seat's name on the seating.
- **Tsumogiri.** While its switch is on a replay greys a discard of the tile just drawn and marks its corner (Never
  marked).
- **Status.** Off a phone the left bar shows the round and the step's count under the dora; on a phone the position is
  read out to assistive technology only. Loading, not found, incomplete and damaged replays each say so; an incomplete
  one shows no result for its unfinished round.
