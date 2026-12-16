# Game client look

The visual specification of the v2 game client's board: what a player sees, how it is composed, and
how a change to it is judged. It describes the target in our own terms. The v2 client's layout rules
and its visual gate predate it and are reconciled with it; where they disagree, this document wins.
`docs/game-rules.md` stays the authority on what situations exist; this document only says how each
is shown.

Status: approved for implementation; the design acceptance and its drawn reference are recorded in
the plan. This document states the rules and the derived values; exact lengths within them are the
implementation's, and none overrides a safety floor, the contrast floor or an interaction rule
stated here. Remaining candidates are marked where they apply.

Three kinds of statement appear here, and a reader should know which is which:

- **Table conventions**: how riichi players read tiles on a table, verified against the World
  Riichi Championship and European Mahjong Association rules. These are not ours to change.
- **Composition decisions**: the board's structure and presentation choices, made deliberately
  after comparing the established online clients, which do not agree with each other on most of
  them. They bind the implementation.
- **Candidates**: exact attachments, forms and counts still open, marked as such. Where this
  document names a place or a form for an element, the invariant is that the element has one
  stable, predictable place within a viewport.

The derived proportions are the three reference viewports' values under the sizing rule
(Proportions).

## Principles

- **A map before tiles.** The board is a table with four seat zones a player perceives, not tiles
  on a void. Every tile has an obvious owner and every seat a fixed place for its identity.
- **A parallel oblique view.** The table is seen from above and a little in front, with no camera: nothing
  tapers or grows toward the viewer, and the board on every box, a phone's included, is the table as its layout lays
  it (Composition, Proportions), so a resize never changes how it is seen. Depth comes from the tiles alone: every
  lying tile, on the table and off it (a result, a decision's chip), is foreshortened along the screen's y axis and
  shows a thick edge at its end toward the screen's bottom; tiles lying together overlap far to near, the nearer face
  covering the edge they share, so an edge shows only where nothing lies nearer (a row's last tiles, an incomplete
  row, the latest discard held apart), and one soft shadow per group grounds them. The felt, the nameplates beside the hands and the callouts
  lie flat with it. One static place per piece, no per-frame work. Decision: one light for every
  seat: every tile is one generated body (`entities/tile/lib/tile-body.ts`, `npm run bodies`), drawn
  for its pose on the screen, never by the stylesheet, so the light stays at the screen's top-left and the edge
  toward the screen's bottom whatever the seat: a body turned with its seat's frame is turned back, and a tile picks
  the body of its screen orientation (upright or across), its face art turned inside the face box. A lying tile's face
  is the brightest surface on the board, its corners rounded by 0.07 of its width, shaded with no outline:
  a lit rim on its left, a shaded roll on its right and a short roll at its foot, so tiles that touch read
  tile by tile without a line between them. Its top holds one tone from a short shine at its far end to a narrow seam
  at its foot, 0.04 of its width rolling into the side: wider, the darkening reads as a shadow the next row casts
  back onto it, and with none the rows fuse into one long tile. Below the face its edge shows toward the screen's bottom: a light ivory
  side, then the base in the back's colour (classic yellow by default), the back's own layer; the edge reaches 0.28 of a tile's width, and
  the geometry reserves 0.39 where it is exposed (`TILE_EDGE_SHARE`), the deeper edge it was laid out for, and its top is foreshortened along the screen's y axis to 0.85 of its
  length (a face 1 x 1.133 tile widths upright on the screen, 1.333 x 0.85 across it); pin art alone is also narrowed
  across the screen by the same share, on a lying face and on a standing one (0.93), so its circles stay round; a standing back keeps a 0.2
  edge. A face-down tile (a closed kan's end, an unrevealed indicator) shows the
  yellow back on top, held at the one tone a standing hand's back shows, the same way a face's top is, and its side
  yellow above, ivory below. A tile nearer the screen's bottom paints over the edge of the one behind it, so no edge ever
  lies on a face: a river's later rows cover its earlier ones, the top river paints its rows from the centre out,
  the right river and the right strip paint each line from its far end down the screen, and an added kan's called
  tile covers the added one (the top seat's added tile lies nearer the screen's bottom and covers the called one).
  A lying tile laid against the edge of a tile above it on screen and painted over it takes a body with square top
  corners and no shine at its far end (the `-joined` bodies), its bottom ones rounded, so the seam reads as the
  covered tile's bevel alone, with no notch of its edge and no bright band after it: a
  river's later rows, a side river's, side strip's and side hand's tiles under the one before, an added kan's
  lower tile.
  Tiles lying together (a river, a meld, a hand that takes no input, the dora) throw one soft cast shadow toward the
  screen's lower right, short and sharp, in the tile's width (0.08 right, 0.16 down, a 0.12 blur, 65% black), under all their bodies:
  it peeks a little past the body's foot, so it never reads as more edge. A tile alone throws its own. Standing
  tiles keep a shorter one (0.12 right, 0.2 down, a 0.24 blur): the own hand's, shared where it takes no input, and
  each tile's own where it takes input, pulled in conservatively so it never reaches past the tile's left side; an
  opponent's standing backs share their strip's shadow, the lying one.
  The own hand's tiles stand facing their player, each drawn as one generated body 1.5 of its width tall
  (`entities/tile/lib/tile-body.ts`, `npm run bodies`), not by the stylesheet: the back's yellow layer seen over its
  top, a pale top surface rolling over a crest into a calmer, darker front, rims that soften over the shoulder and a
  rolled foot, its corners rounded by 0.08 of its width. It is seen from low: the yellow and
  the top take 0.31 of its width, leaving a front 1.19 of its width tall, so the face never reads as square. The face art sits in a box on the front, 0.8 of the width,
  foreshortened to 0.93 and shaded with the front (0.9 brightness, so a red five's red keeps 4.5:1 on it), its corner
  label inside that box. Its tile box stays 4:3, the layout and tap target, the body
  drawn from its top and running past its bottom by the rest of its height, which the own row reserves in whole
  pixels, so on a phone the foot may be clipped by up to 1px at the board's bottom edge. It throws only the cast shadow, the hand's
  shared one, or each tile's own where the hand takes input; a held-back tile greys the whole body.
  The own melds lie on the table beside it in the common lying body (a kan's stack 2 x 0.85 of a tile's width
  deep), lifted on a phone by what their edge runs past the hand's foot. A flying tile is one solid shadowless copy of its destination's body,
  size and turn from take-off. The own row reserves
  the deeper of the hand's overhang and the melds' edge.
- **Composed for ordinary play.** The design anchor is a mid-round state with real decisions on
  screen. Dense states (long rivers, four melds a seat, five dora indicators, long names) must
  stay legible and unambiguous but never reshape the ordinary composition. Exception: a river of
  21 or more discards, which real play almost never lays, may run under other elements.
- **One composition on every screen.** Far seat at the top, side seats at the sides, identities in
  the same places, decisions by the hand, at the 667x375 floor, on a notch phone in landscape and
  on a desktop. No opponent's hand or meld ever stands over the player's own hand: a desktop's table is a
  walled table without its wall, the own row standing between the side strips, the table as wide as that row and
  the two side lanes and centred; extra width goes to the side bars beside it, which hold the board's controls,
  never to felt inside the table.
- **The player's next task is the most prominent thing on screen.** At rest the hand dominates
  and the centre is one instrument; during an offer the offer leads; over a result the result
  leads. Table information stays scannable underneath. Colour marks an actionable or meaningful
  state, and tile identity (a red five), and nothing else.
- **Three tiers, by what a player loses when a thing is covered.** Every element on the board belongs to one tier,
  named before its place is chosen; the tier decides what may stand over it:
  - *Furniture*: the table itself. The felt, the zones' tint, the plates. It lies under every tile and
    control; anything may cover it, and nothing moves, shrinks or keeps room clear to keep it in view.
  - *Table*: what a player reads to play. The tiles, the centre, the dora card. Furniture never covers it; one
    table piece over another is a layout fault, but for the overlaps this spec accepts (a river past its reserve).
  - *Task*: what a player must act on or must not miss. The decisions (a call, ron, tsumo, riichi) and their timer,
    the notices, a result or the game end's panel. It stands whole over the tiers below, which never cover it.

  The test for a new element: if a tile lay over it, could the player make a wrong move or miss what happened? No
  makes it furniture. Three stated exceptions, the sticker card, a transient card shown for 3 seconds, a replay's
  waits rows and furiten labels (Plate waits, Plate furiten), which stay up, and the pointed tile's waits or uke ire
  (Pointed tile's waits, Pointed tile's uke ire), up while the player points, stand over the table tier and under every task element (the controls,
  the popups).
- **Two corners.** Everything drawn on the board but the tiles takes one of two radii: 3px for a small label (a
  badge, the dealer's chip, a key hint, the timer, the furiten mark) and 6px for a panel or a control (the centre,
  the dora card, the decisions, the play switches, the callouts, the notices). No element picks its own. The
  rest of the client (menus, replay tools, results, dialogs) and the lobby take the same two (`frontend/AGENTS.md`).
- **Show what is known, never what is guessed.** The board draws the state the server supplied:
  no invented draw, no decremented wall, no deposited stick, no revealed indicator before the
  event that reveals it. A local countdown is an estimate; the server's move is the fact.
- **Table conventions are followed, not reinvented.** Rivers, melds, the sideways tiles, the
  separated drawn tile and the riichi stick look the way riichi players already read them.
- **The live game is landscape only.** Its play area is the safe area of the landscape viewport,
  kept at least 10px off each screen edge on every board that is not a phone's so no tile meets a
  border, at whatever aspect ratio it has; nothing is letterboxed. Whether the board is a phone's is
  decided once, from the box the page would give it with that 10px gutter (the safe area kept), so
  the gutter never changes it. A portrait viewport under 768px wide sees the rotate panel instead
  of the board, regardless of touch or mouse input: there is no upright layout. A wider portrait viewport, a tablet's
  or a tall desktop window's, keeps the landscape board. The panel asks the player to rotate the
  device or widen the window and says that play and its timers go on. A replay's board is landscape only too: its
  panel asks the same and offers the game history, while its loading and failed screens, which hold no board, still
  show. A phone browser's address bar and toolbar take a third of the display in landscape: the
  live page and the replay stand as tall as the viewport they leave when collapsed, so a swipe collapses
  them and the board grows into the room, and on the live page a notice asks for that swipe while they
  show (Notices).
- **A phone's board ignores the bottom safe inset in landscape** (the user's decision). It honours the
  side and top insets only, so the hand sits on the screen's edge and the home indicator
  overlays the hand's bared bottom edge.

## Composition (decisions)

```
+------------+------------------------------------------------+------------+
| dora       |   [top melds] [top hand] [top name]            | cog        |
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

The diagram is illustrative: it shows the rings, the corners and the bars, not exact placements.

The table is centred on the board and is laid out as a walled table, its wall not drawn: the side strips stand at
its edges, running down beside the own row, the top strip along its top between them, and the own row along the
table's bottom between the side strips' lanes (an added kan's stack deep), so no opponent's tile stands above the
player's hand. The table is as wide as that row (a full hand of 14.6 own tiles) and both lanes. What it leaves on
either side is a side bar, equal on both sides, holding the board's controls and no tile; the felt
covers only the table's width and meets the bars' inner edges, a bar's gap beside each side strip, so every control
in a bar stands on the surround, from the board's top to its bottom, and the bars are the surround, dark margins
under a faint tile wallpaper (Surface). Two scales size it: the river tile (every river, the centre, the opponents' hands and melds) from the
height, the own tile from the width a full hand between the lanes keeps, at most 1.45 river tiles, so the own hand
is the table's largest thing; the bars hold the switches named and the counters' row only while the own tile keeps
1.3 river tiles; where the width cannot give it 1.2 river tiles, the river tile steps down instead. On every
primary desktop the river tile is bound by the height and the own tile by its cap, so a wider screen widens the
bars; only a near-square or narrow window binds the river tile by the width, where the own tile falls toward 1.2
and the felt beside the side rivers to their fourth rows' reserve. No band of the stack and no width of the table is
the decisions': they stand in a band along the own row's top, over the bottom river (Decisions).

A window taller than its table needs (the width binds the river tile: 5:4 and 4:3 screens, a near-square or portrait
desktop window, a portrait tablet) never spreads the table over the spare height, keeping the board at
its own aspect on its surround. The table is only as tall as its stack needs (or its side strips' lines under the counters), with no more
slack around the core than a height-bound board keeps (0.3 river tiles of air under the top hand), and stands
centred in the window,
the spare height above and below it. Everything is placed in the table: the top hand along its top, the side
strips' lines centred on the core (or under the counters), the plates, the decisions' band, the own row along its
bottom, and the bars' contents too: the counters, a replay's status and the cog at the table's top, the switches (and
a small window's replay column) ending level
with the own row. The side fields run to
the felt's corners: the felt ends a page gutter above and below the table, as it ends a bar's gap beside the side
strips, and the spare height past it is the surround (`--ronin-table-surround`) like the bars, so the table stands framed on
all four sides. That four-sided frame holds wherever the bars fit, unless a barless arrangement (below) reaches a
larger river tile than they do.

Where the width binds the river tile and the table holds the controls over it, the board has no bars, as Mahjong
Soul's controls stand over its table rather than beside it: the felt runs edge to edge, the table as wide as the board.
The counters stand in the table's top-left corner over the left lane and the top line's far end, the top strip
starting 12px past them, and the cog at the right lane's top, its right edge the right strip's.
The play switches, the furiten mark and a replay's
status stand in one of two places:

- **Corner**: at the left lane's foot, the switches ending above the own tiles' foot, two by two where the lane
  holds them, else the joined column, the furiten mark over them. The side strips' lines start below the counters and
  the cog and end above the furiten mark.
- **Pocket**: in the free pocket left of the top river and above the left river, past the left lane and below the top
  strip, clear of the table's left strip and rivers: the switches at its bottom-left, two by two where it holds
  them, else the joined column, the furiten mark over them and the field above. The side strips' lines start below the
  counters and the cog and run to the own row, as a barred board's. The controls may stand over the left seat's plate and
  its riichi stick, which are furniture.

The board takes whichever reaches the larger river tile; at the same river tile a fitting corner wins. The table is as
tall as its arrangement needs, its spare height split above and below the core, the felt still ending a page gutter
above and below it. Both keep a replay's controls' row in the band; a replay whose band holds no row keeps the bars.
The bars' width goes to the tiles: 59 to 68px river tiles at 1502x1551 (corner), 36 to 42px at 1024x768 (pocket).

A phone in landscape keeps the composition with its own profile on a bounded felt, which
stands on its surround: one rectangle holding the whole table, the own row and its melds included, centred on the
board between two rails of the surround (`--ronin-table-surround`), at most 1.78 times as wide as the board is tall (wider
only where a full hand at the own tile's floor needs it) within rails a control wide, and never narrower than the table
column and the page gutter's air; a board too narrow for a full hand at that floor within such rails narrows its rails
first, down to none, its cog then standing over the felt's corner. The own tile is as large as a full hand and that
air in the felt allow, the row starting at a full hand centred on the board and its melds ending that air short of the
felt's right edge, so the side strips end above the own row and no tile stands outside the felt. A phone browser's
box too short there for three kans or for the decisions' band to hold the prompt, even at the own tile its felt
holds, stands its lanes beside the row instead: its own tile is then the column's, whatever its height, and its felt
as wide as rails that hold its controls leave it, never narrower than the column, whose air gives way to the rails
before the column narrows, so the felt holds still as the browser's bars come and go. The decisions
stand in a band along the own row's top, inside the felt, from short of the left lane to the own hand's thirteenth
tile, and their timer over the own drawn tile (Decisions). The
right rail holds the cog at its top and, at its foot, a seated player's sticker button or the replay's moves, down beside the own row, in one column where
its height holds one, else in two (each move back beside its move on and autoplay spanning both under them), which a rail a
control wide holds only at the right bar's foot above the own row, at the felt's edge. A replay's panel stands clear
of its controls. The dora card stands at the felt's top-left corner, inside it or straddling its
edge, whichever holds its dora larger (inside where both hold them as large), ending short of the left strip; where
the lanes stand beside the own row it crosses the edge into the air beside the left strip. The play switches stand
at the left rail's foot against the felt's border (the rail's gap off it), so a wide rail leaves its air by the
screen's edge, not between the switches and the table: the two-by-two block where the rail holds it, else the joined column,
or, where the rail holds no column or the column would leave the notices no field, the block above the own row at the
felt's edge; the furiten mark stands above them and the notices between, at the left bar's width (over the felt's
edge to short of the left strip). The names stand beside their hands (Badges). Over a panel the notices and a replay's status stay in their field and stand over it,
reserving no room of their own.

Four seat zones, top, left, right and bottom, are made perceptible on the surface. Decision: the
foreground, the felt below the top of the hand band, is plain and the viewer's own, and no line marks it (a seam there
read as a stray rule over a phone's hand); above it the side fields carry a faint tint and the top field a fainter
shade, their edges running from the centre panel's corners, the upper ones to the felt's top corners (a page gutter
above the table's, on a window taller than its table), the lower ones to the side strips' inner edges at the top of
the foreground, each side field closed along that line to the felt's edge. No line is drawn anywhere: the fields'
tints alone mark the zones, too faint to read as lines. They establish perceived ownership; they are not clipping
boundaries, and a long river may cross one. A seat's tiles and the score data facing it are oriented
toward that seat as on a real table: the top seat's tiles upside down, a side seat's on their side,
every river reading left to right from its own seat. Names, notices, callouts and controls stay
upright. The walls are not drawn; the wall count in the centre and the indicator slots stand for
them. The cost is the spatial picture: how much wall is left and where the dead wall sits are read
as a number, not seen, so the count turns red and takes a short solid underline (no pulse) from ten tiles left.

- **Core**: the centre and the four rivers in their pinwheel, compact and centred in the table, sized by the
  board's height. On a desktop its bottom-left corner holds notices below the left river's longest reach.
  Decisions stand along the own row's top, starting at the bottom river's left edge.
- **Perimeter**: each opponent's strip at the table's edge on its side, the top one along the table's top between
  the side lanes, every side strip clear of the own row's span. The felt between a side hand and its river is
  about four river tiles on a landscape window (the own tile's 1.45 cap keeps the table that narrow) and about two
  on a width-bound one: a hand reads as its river's owner.
- **Foreground**: the own hand and its melds between the side lanes at the board's bottom, with nothing reserved
  over it: the bottom river's longest reach stands right over the own melds' rise.
- **Side bars**: the left one holds a replay's status under the dora, which stand at the table's top-left
  corner (Dora indicators), and the furiten mark over the play switches, which end a band's height over the own tiles' foot; the right one
  the page's cog at its top and a seated player's sticker button at its foot. Nothing in a bar is a tile, and a desktop's panel, which stands in the table, leaves both
  usable. The cog stands centred between the felt and the screen's edge; on a very wide window, near the table's edge instead.
- **Replay controls**: off a phone a replay's moves and options stand in one row over the own hand:
  along the decisions' band's foot from the bottom river's start, or as far left of it as keeps clear of the right
  plate, at the control floor or larger, clear of the own plate's pill; the row may cover the bottom river's last row, which the reader steps past, and a panel stands above
  it so it stays usable. A window whose band holds no such row (a small one) stands them at the right bar's foot, by
  the own row, paired as a phone's are.

## Elements

- **Surface.** Fills the viewport, under the safe-area insets too, while the content keeps to the
  play area. Off a phone the felt covers only the table's width, meeting the bars' inner edges (a bar's gap beside each side strip), and on a window taller than its table only its height and a page gutter above and below; the bars beside it and the spare height past it are the surround, and a desktop without bars has its felt edge to edge (Composition)
  (`--ronin-table-surround`); a phone's felt is its bounded table (Composition), the rails beside it the surround too.
  The surround is a flat cool blue-black under a sparse repeating wallpaper of faint tiles
  (`--ronin-table-surround-motif`): seven in a 600px repeat, 375px on a phone, at mixed sizes and tilts, each the
  tile set's own face inside an outline, at 3% white so it stays background. Decision: a deep,
  slightly warm table green, calm rather than saturated, one flat colour (no lighting gradient or vignette), with a fine static grain as its only texture (felt at full size, gone in a thumbnail: no weave, motif,
  marbling or wear) and the zone device; nothing else is drawn on it but, where it meets the surround's rails (a phone, a
  desktop's bars), a soft dark shadow outside it, no drawn line; an edge-to-edge felt
  has none. Ivory faces separate from it by value, the yellow
  backs by hue. The green and the backs' yellow are the defaults: the settings menu's Board tab lets the player pick
  either colour, the backs' shades derived from the picked base by moving its OKLab
  lightness (hue kept, chroma eased a little on the bevels), compressed toward black and white so a near-black or near-white back keeps distinct,
  same-hue bevels with no jump between ranges. The grain is one small repeating image under the gradient: no runtime noise, filter or blend mode, so
  a low-end phone paints it once.
  The same tab picks the tile faces: Ronin's own set (the default) or FluffyStuff's, each shown by its 5m, 5p, 5s and
  東; the bodies and backs stay the same, and the game server's tile images keep Ronin's.
  The same tab offers a table pattern: Zones (the felt as above with its zone device, the default), Plain (one flat
  felt, the zone device's tints off) and Flowers (the flat felt with four shippo flowers, four linked half-circles each,
  centred in the open diagonal gaps around the compass: static gradient lines, 1.25px,
  1px on a phone, in one faint ink picked from the table colour, white over a dark felt and black over a light one, so
  it reads on any colour and never competes with a tile). The tab also takes a table image: an `https:` address the player
  pastes, applied only once it has loaded, drawn over the table colour to cover the felt (no grain over it, the
  patterns still on top), the table colour choice off while one is set; the rails and the surround stay as they are.
- **Centre.** Decision: one flat dark charcoal panel with a hint of the felt's green
  (`--ronin-centre-face`, the dora card's face too), a faint thin edge and a short contact shadow, near-square corners, never square in shape: off a phone six river tiles wide by four and a half tall, the side
  rivers (six tiles with a sideways one) running past its corners into the core's corners;
  on a phone six river tiles and at least 100px wide and the height left, at least 68px. Each seat's wind and
  score on the side facing it, turned to that seat and close to its edge, and in the middle the
  round name large (East 1, South 4, a West round when the game runs on) over one line of the wall
  count, the honba and the riichi sticks on the table (two lines where a phone's centre leaves under the
  48px its counts need between the side rows). Each side reads wind then score, all four at
  the same emphasis, tabular digits: the wind a quiet letter, the dealer's (East) on a flat red chip with white ink, the same chip as the opening seating's;
  the score in hundreds with its last two digits smaller and quieter (`250` `00`). Every layout keeps the panel's width at least
  as long as a normal six-tile discard row, fitting the centre and tiles together.
  The rivers keep its corners. Score rows sit centred along their seat’s edge. The counts keep one line, a narrow centre's at a smaller size, down to a 10px floor
  whose tighter gaps still hold the line in a phone's centre. The draws left lead it, larger and bolder, a wider gap
  before the two stick counts, which read quieter. While a badge's differences show, the round and counts stay and no label
  names whose they are: that seat keeps its score, underlined, and the others' show as signed differences. One primary cue on the centre for the seat in turn: a green bar along that seat's whole
  edge of the panel, its corners included, a shape the riichi stick never takes. Convention: a seat's
  accepted riichi stick lies on its side of the centre, as on a real table; this is where an
  established riichi is read; the seat's badge carries no stick. Decision: the stick, a
  short pill with its dot, lies inside the panel between that side's score and the middle, so the
  gap between the centre and the rivers stays free and the turn bar on the edge and the stick read
  apart. The stick appears only once the declaration discard has passed without a ron, never when a
  ron or an abortive draw ends the hand on that discard; during the call window riichi is readable
  from the sideways tile and the callout alone. When it appears it drops into its place, never crossing the seat's
  score (Tile motion), so the acceptance reads apart from the declaration. A seat's riichi marks reset at the next deal; sticks
  nobody collected stay in the pool.
- **Rivers.** Convention: each seat's river runs along its side, six tiles the normal row, three
  rows, reading left to right from the seat; a third row longer than six runs on along its own line;
  the riichi declaration discard lies sideways, and if that tile is claimed for a meld the
  declarer's next surviving discard lies sideways instead. Decision: the river starts at the
  centre's corner on the seat's left (the pinwheel). Decision: a claimed tile leaves the river, as
  on a real table, which costs the river as a single-place chronology: a claimed tile stays
  identifiable in the meld that took it, with its feeder, so what that seat has passed can still be
  read, but a player reconstructs the seat's full discard order from river and melds together; the engine, not the player, judges furiten. A narrow
  but visible gap separates a river from the centre and from its neighbours (off a phone 0.15 of a river tile,
  the top river's past the tile edge its rows drop toward the centre); tiles touch inside a
  river, rivers never touch each other. The right river stands higher by its first tile's edge less that gap and
  3px, so a bottom first row a sideways tile runs past the centre's corner passes under that edge 3px clear. Decision, departing from the run-on convention for side
  rivers only: past eighteen discards a side river wraps its overflow into a fourth row toward its
  seat's edge, since a third row running on along a phone's short side would cross the hand; a top
  or bottom river keeps the convention, its third row running on along its line. In real play a river
  ends by twenty discards (a seat passes eighteen only through its own calls; of the
  stored rounds about a fifth reach eighteen, 8% nineteen, 1% twenty, none more), so layouts are
  designed and checked for twenty: two rows of six and a third run on to eight (a side river's
  fourth row of two), counting a sideways riichi tile, and the latest-discard gap: 7px across the light, and along it (a side
  river's from the tile before, a top or bottom river's from the row before) deeper by the 0.39
  tile edge that falls into it, so every seat's reads as one gap; a phone keeps 7px along it too,
  its edge about as deep at the floor, where the reserve would cost it a river tile's pixel.
  A river of 21 or more discards still
  renders in full but may run under other elements (the decisions, plates, a strip) or clip at the
  board edge; nothing shrinks tiles or moves controls for it, and it is not tested: no story or
  check builds one. Every row reads left to right from its seat, so the river reads in order and as its
  owner's in every orientation. Decision: a drawn-and-discarded tile is not told apart from one
  played from the hand; the rivers keep as few tile states
  as possible so the latest discard and the riichi tile are found at a glance.
- **Latest discard.** Decision: every newest discard lands in its gap and stays there until 330ms after it lands
  or the next draw arrives, whichever is later (the next seat's held draw appears 450ms after it lands), or for as
  long as a call on it is being decided, whether or not the viewer
  has an offer on it; then it slides back into line over 120ms, starting and stopping gently, never outward. The gap is small and reads the same from every
  seat: the same felt between painted bodies before it along its row and toward its seat (7px off a phone; a phone's
  scaled to its river tile, 7px per 50px, never under 2px), as a tile just thrown lies, with no ring, pointer or
  colour. Where the move borders an earlier tile on the screen's vertical (a side river's row past its first tile, a
  top or bottom row that the row before reaches under, sideways riichi tiles counted at their width), it moves further
  by the painted edge that tile shows there. A replay's discard stop shows the gap until the next step, which slides it home at once, and a static
  state (motion off, a reconnect, a replay jump) shows it while it is the table's last action. The next draw ends it, the tile then lying in the river as any other; a call
  that claims it ends it too, the claim then read from the meld, and so does the round's end,
  whatever its result (a ron on it included: the result shows the winning tile). During a discard offer this mark is the action source. A
  chankan offer's source, a kan in a meld, carries no mark.
- **Melds**, every seat's. Convention: to the right of the hand from the seat's own view, the first
  meld farthest right and each later one toward the hand; the called tile sideways, at the meld's
  left when it came from the seat on the left, in the middle from the seat across, at the right from
  the seat on the right (decision: a four-tile open kan from across turns its second tile from the
  left, everywhere); a closed kan with its two end tiles face down (the form the rulebooks prefer;
  some tables turn the middle two); an added kan with the added tile sideways and stacked on the
  called sideways tile, on its centre-facing side, the two forming one column with both faces
  visible. A player reads who fed a meld from its shape alone, and tells a closed, open and added
  kan apart. Invariant: a visible gap separates the concealed hand from its melds and each meld from
  the next, at every seat and scale, so a closed kan never merges into the backs beside it; the
  implementation sets the gaps. A kan just declared, while a chankan may still rob it, reads as
  declared, not completed: no replacement draw and no new indicator show until the server sends
  them; a robbed kan stays readable as a robbed attempt in the result.
- **Opponent strips.** At the table's edge on its side, the top one along the table's top, at the
  river tile's scale: tile backs in live
  play, the faces the mode reveals in a replay or a revealed result, in the same place either way;
  the drawn tile set apart by a short gap only where the supplied state identifies one (a replay, a
  revealed hand, a live draw the server announced); a reconnect's snapshot cannot tell a held draw
  from the discard a call leaves owed (both leave 3n+2 tiles), so after one no gap is drawn until the
  seat's next draw; the seat's melds at river scale at the strip's far end (the
  hand's right, from the seat's view), as the own row's, so a call moves no meld already laid. A side hand stands where
  a full hand, its drawn tile's slot counted, is centred on its line, so the left hand does not hug the table's top nor
  the right one the own row; a call leaves it there, and only melds that need its room slide it toward its line's
  start. The strip is not a turn cue. Invariant: a strip stands apart from its own
  river, backs or faces, so that neither reads as a row of the other. Decision: a concealed hand,
  backs or faces, is 3:4 at the river tile's size, so an
  opponent's hand reads as plainly as its river. Decision: a concealed tile stands on its edge,
  seen from above, so a live hand never reads as face-down tiles (a closed kan's ends, the
  unrevealed indicators); the slot is kept whole, so a reveal shows the faces in the same place. The top seat's slot
  is 3:4 and 0.2 of its width under it, its edge, which the stack reserves; a revealed tile fills it, a concealed one
  stands in its lower part only (below); nothing reaches past it
  into the felt the latest discard of the top river's third row is held apart in. The hand stands upright on its foot, each
  tile a rectangle. Decision: a back shows at most 1.34 of its width tall. A revealed hand's faces lie on the table,
  in the common lying body, and start at its owner's edge.
  Its look: a top 0.37 of its width deep before that squash (about 0.32 shown, over a 1.02 back), so the crest sits a
  quarter of the way down, as the common mobile clients show a standing hand: more back than a strict camera would,
  a deliberate choice. The top is split as a side seat's top is, 58% off-white at the owner's side, then a short band of
  the back's light yellow to the crest; the yellow's upper corners are rounded (0.08 of its width) into the off-white,
  so every tile's join curves instead of one straight stripe running along the row, and the crest's highlight fades
  out at both ends of each tile. The top rolls over that crest into the back, a darker flat yellow, since it faces
  away from the light; a narrow lit rim on its left, a shaded right side ending in a dark contact line (0.02 of its
  width), and corners rounded by 0.1 of its width keep touching tiles apart with no gap. A side seat's tile shows its top only, no back face:
  0.72 of a tile's width across, at the owner's edge of its slot, the rest of the slot bare table; 58%
  off-white at the owner's side, 42% the back's bright yellow (the face-down tiles' colour) toward the centre, flat
  but for a short roll at its foot and thin rims, its end under it split the same way. Decision: an opponent's hand
  lies edge to edge, with no gap between its tiles; a side strip's tiles run along the light, each
  covering the end of the tile above it, and a covered end is not drawn: a soft contact shade (0.08 of the tile's
  length, about 25% dark) across both colours ends it instead, so the seam crosses the yellow half on a phone too; only an exposed end shows (the run's lowest tile on the screen, and the tile above the drawn gap). While a hand slides, from the
  moment the discard leaves through the slide's end, a tile shows its end only where the tile below it moves apart
  from it (the tile left above an empty slot, or above a tile sliding in), so it never stands without its end, and
  every tile moving together with its neighbour stays against it. The drawn gap shows
  the end of the tile above it and is deeper by it, so the clear table past the end reads as the top strip's gap.
  Every seat
  keeps its melds in one continuous line to the hand's right from that player's view: downward for the left seat, upward for the right. The oldest meld stays at the far end;
  newer melds join toward the hand. Melds never wrap beside the hand or into parallel columns.
  All melds in a strip scale together to fit, beside the hand at its fullest with a drawn tile set apart, so a draw
  never resizes them, never below the 13x17 face floor where the line holds them there with their gaps closed; a
  rarer denser seat on a short phone box (four open kans at 891x331 or 844x251) takes smaller faces to stay on its
  line, never lying past it over the own row or off the board. A side strip's lane is its stacked
  depth at the table's edge, with no further buffer: no control stands beside a side strip; off a phone the own
  row starts and ends past both lanes, so no side tile, an added kan's stack included, stands over it. On a
  phone the side layout clears the own row using each meld's actual footprint.
  Each top meld stays above what it keeps clear of there, its tiles one size, scaling only where
  its line cannot hold them at the river tile. Decision: a side strip reserves the larger of a
  full concealed hand and a hand with up to four kans at the meld face floor. That reach has one fixed place per viewport, never read from the
  tiles held, and nothing else stands in it; a hand holding fewer tiles fills its reach from its start. Off a
  phone each side line is exactly that reach, centred on the core as far as the table's height allows (the own
  row stands between the lanes, so nothing below the core stops it): the left hand runs down from its top end, its
  melds toward the bottom, the right hand up from its bottom end, its melds toward the top; a seat's melds share
  the reach with the hand they leave, so they stand right after it. On a phone the lines run from the top margin to
  above the own row (or beside it, as far down as the box holds). The top strip's hand's full reach stands
  centred on the table; its line runs from the hand's right end leftward to the left lane's inner edge, never over
  the left lane. Its melds stay above the core, scaling where the line cannot hold them at the river tile, and
  an added kan's stack shrinks into the room above the top river.
- **Badges.** One shape for every seat, state and size: the name alone in a band sized to the space beside the hand,
  a flat, opaque dark inlay with a faint light rim and light ink, so a name holds on a phone's felt yet stays quiet table furniture that never draws the eye
  from the tiles. A plate is furniture (Three tiers): every tile, meld, river and control may stand over it, a
  replay's badge then pressable only where it shows. The bands shorten long names in the middle so their ends, which tell AI players apart, stay visible. Its states each take a channel of their own and never change the band's outline or ink: away (an AI stands
  in for a human who left or never came, the human identity kept, cleared when they return) turns the name's ink
  red, its reason in the badge's tooltip and screen-reader label, red being reserved for it among the badge's
  states; the seat in turn is not marked on the badge (Turn cue). A seated AI player is unmarked on the board (its
  name, the seating and the game end tell it). The band is one height per tier, its box at least the control floor
  tall around it. Phone bands are a single line of 10px text, up to 90px wide with 5px of air at each end; larger boards' at the board text,
  eight of it wide. The replay tap target is at least 40px in both dimensions. Every name stands by its own hand,
  on the hand's inner side toward the centre, the badge turned with its seat as the seat's tiles are: the side names
  read along their strips, the top name stays upright. The local name is centred on the own hand's first tile, moved
  right only as far as clears the left strip's reach; the top name ends level with the right name's outer
  edge, past the top hand's right end on screen, so the two meet at one corner as the local and left names do, and
  starts no nearer the top river than 6px; a side name starts a 6px gap along from where its hand
  starts, further along where the top strip (the left name) or the own row (the right name) would cover it. A side
  band keeps 6px off its lane's inner edge, where a stacked added kan reaches, so a seat's melds never touch it; the local and top bands keep more air, a fifth of a river tile and at least 6px more.
  Anchors stay fixed as hands shorten or offers open. A crowded prompt or notice may briefly
  cover a name. Decision: the badge carries no wind or score; the
  centre holds every seat's score, and hovering a badge shows the other seats' scores in the centre as differences
  from it (kept from the current board); hovering the centre does the same for the bottom seat's badge.
  In a live game the own badge takes no press, no pointer cursor and no text selection, and an opponent's, while
  stickers show, is a button that opens its sticker control (Hiding a seat's stickers); a replay's badge is a control
  that views the table from its seat, its tap area meeting the control floor whatever the drawn badge's size, and a
  focused one shows the accent's outline. The name shows on every board, shortened rather than dropped.
- **Plate waits.** Decision: in a replay with Show hints on, each tenpai seat whose hand is face up has its waits by
  its plate: upright flat tiles in tile order, no counts, each 0.6 of a river tile wide and never under 13px, seven to
  a line, level with the pill's middle and 6px off it, so the name stays whole. The bottom and left rows run
  right from their pills, the top and right ones left, lining up at the pill. The waits are those of the hand without
  its drawn tile; a hand that has just called shows none until its discard. The rows take no input and reserve no room,
  so a many-sided wait may cover the edge of a river or a hand. A hidden hand shows none. A live game that gives its
  players hints shows the player's own waits by the bottom plate the same way while the round plays, on every turn,
  without the Furiten label: the furiten mark already says it.
- **Plate furiten.** Decision: in a replay with Show hints on, a seat whose waits show and which is in furiten of any
  kind has the word Furiten past them: a small upright label with the live mark's dot and colours, at three quarters of
  the name's size and never under 10px. It takes no input and reserves no room. A tile the seat does not win on counts
  once the game moves past it, so a seat about to win is never marked.
- **Dora indicators.** By default the five indicators stand inside the compass; the settings cog can move them to
  the corner card. In the compass the row stands inside the compass, centred above the round, with no card or shadow, as large as the room
  between the side score rows and the round's line holds (never past a river tile). The compass takes the row's
  height as well as its own and sits halfway between the visible edges of the top and bottom rivers. Its scores,
  round and counts are smaller than the corner layout's (never under the 10px text floor); the riichi sticks keep
  the corner layout's size. Where the compass is wide enough (160px) the round, the wall and the sticks share one
  line; a phone's compass keeps them on two. The corner layout uses one opaque card on the centre's colour, a faint light rim and a small corner as the centre's: the five dora indicator slots edge to edge (each
  indicator as a face once the event that reveals it has arrived, the rest unreadable backs; indicators are not the
  bonus tiles). Off a phone the card stands at the
  table's top-left corner, level with the top hand's top: over the left strip's lane, ending 0.8 of a river tile short
  of its inner edge where the top strip's line begins, so it never reads as one of the top seat's melds, both side
  strips' lines starting below it; in the bar beside the left strip only where its lines cannot start below it. A
  barless board, corner or pocket alike, keeps it at the table's top-left corner, the pocket's controls below it.
  Its dora are 0.8 river tiles, smaller where the room from the window's edge is short, never under 0.6, the five
  in one row at every size and zoom, never wrapping. Nothing is reserved under it: a
  replay's status stands in the left bar's field under it. On a phone the card stands at the felt's top-left corner, inside it or
  straddling its edge, whichever holds its dora larger, ending short of the left strip (Composition), the notices
  under it, its dora as large as a river tile (at least 15px), shrinking to fit, never under the 13px face floor. A replay shows no
  round or step beside the card: the centre shows the round, and the status reads both out to assistive
  technology only. The honba and riichi-stick counts are the centre's, under the round; the card does
  not repeat them.
- **Own hand.** Sorted, from its full reach's fixed start, the drawn tile set apart by a gap at the
  right: off a phone the left side lane's inner edge, on a phone the start of a full hand centred on the
  board, inside the felt; its bottom on the board's bottom. The melds stand at the row's right end, the right side
  lane's inner edge off a phone and the page gutter's air short of the felt's right edge on a phone, as on a table,
  never larger than its tiles. Decision: off a phone the melds take 1 river tile (about 0.69 of the own tile at its cap, so
  they read as secondary to the hand), never past the hand's, where the row holds them
  beside the hand at its fullest (its drawn tile and gap counted), else shrink together to fit, never
  under the face floor. A phone's river tile is a third of its own tile, so there the melds take one fixed tile for
  the viewport instead: the largest at which four open kans stand beside the hand at its fullest, no larger than
  keeps their edge within the hand's standing foot (about 0.63 of the own tile), so no call resizes them and they
  never deepen the row. Invariant: for one viewport and one set of melds, no draw, discard, offer,
  riichi or callout changes a table tile's size, the hand's start or a laid meld's place; tiles still
  enter, leave, sort, rotate and take their drawn, latest-discard and selection offsets. Only a call
  or a kan refits the melds, inside their fixed room. Decision: its tiles are
  the play area's largest: on a phone for touch; off a phone (a desktop) what the width gives a full hand between
  the side lanes, 1.2 to 1.45 of the tile every other hand and river shares, 1.3 or
  more wherever the width allows, so the hand clearly leads the table; after a pon or chi
  there is no drawn tile and nothing is set apart. Every face stays readable in every state: after riichi the locked hand keeps its normal
  colours, and a draw with no offers is discarded automatically. An offered tsumo or closed kan
  stays available, with only the drawn tile discardable if the player declines it. Tile states are told apart at a
  glance: selectable, selected, held
  back by a rule (kuikae after a call, a red and an ordinary five alike; a riichi discard that
  breaks tenpai: quiet, never hidden), and the tile an answer already played. Decision: a held-back
  tile shows reduced emphasis, never darkness: greyed out (its glyphs grey, the face a step dimmer)
  at its normal size and position, with its edge and shadow kept and every glyph keeping its
  contrast against its face; selectable tiles keep their normal position too. A riichi-declaring
  tile is lifted (on a phone, whose decisions stand just over the own row, it keeps its place, the greyed tiles
  marking the rest), and so is the tile an answer played; neither is outlined, the accent ring on a
  tile being the keyboard focus alone. Decision: pointing at a tile of the own hand (hovering it, or a finger's
  first tap lifting it) tints every face-up tile of its kind blue (`--ronin-tile-match`) in all four rivers and
  melds and in the opponents' hands shown face up, a red five matching an ordinary one. The tint multiplies the whole
  tile, its body and its glyph alike; being transient, it may take a glyph below 4.5:1, as only a
  replay's red (below) also may. The own hand's
  tiles and the dora indicators never turn blue, and pointing anywhere else tints nothing. A live game
  tints only while it gives its players hints, a setting of the game the server sends; a replay follows its reader's
  Show hints switch (on by default). A hovered tile of the bottom hand lifts in a replay as in live play, hints or not,
  and so does a tapped one, until its second tap, a tap elsewhere or a step; a replay's lift drops at once.
  Decision: a replay tints red (`--ronin-tile-ronpai`), the whole tile as the blue does, every tile of a hand shown face up,
  its drawn tile included, that another tenpai hand shown face up waits on, in furiten or not, and every river and meld
  tile of a kind any such hand waits on, its own river included, so a furiten's discard shows. The red holds while a
  hand tile is hovered and beats the blue there; a river or meld tile takes the blue while it matches the pointed one.
  It follows its own switch, Show deal-in tiles (on by default), whatever Show hints
  says, and live play never shows it.
- **Pointed tile's waits.** Decision: in a live game that gives its players hints, pointing at a tile of the own hand
  (hovering it, or a finger's first tap lifting it) that may be discarded now and leaves the hand tenpai shows the waits
  it leaves: a panel of upright flat tiles in tile order, each 0.75 of an own tile wide (0.6 on a phone), its copies
  left under it ("2 left", 0.4 of the panel's tile and never under 12px), counted from what the player sees before the discard. A wait
  with none left still shows. It stands in one place per viewport, centred over the own hand and over one row of
  decision controls, its bottom fixed there; a wait wider than the own row wraps upward. It takes no input and reserves
  no room, so it may cover the rivers and the centre, on any screen, and no control or tile moves for it. It
  goes as the pointing ends or the tile is played. A discard that leaves the seat in furiten, the pointed tile itself a
  wait included, has the Furiten label (Plate furiten) centred over the waits, at the counts' size.
  The panel alone on the board is ornamented: a thin gilt frame with cut corners, gold cherry blossoms breaking out of
  two opposite ones, sized with the counts' text, reserving no room and clear of its tiles, its words and the decisions.
- **Pointed tile's uke ire.** Decision: in a replay with Show hints on, pointing at any tile of the bottom hand shows, in
  that panel and its place, every kind that brings the hand closer to a win after that tile is discarded, at any
  distance from tenpai and also where the discard sets the hand back; a hand with no tile to discard shows its own,
  whichever tile is pointed. Over the kinds stands how many there are and the copies left in all ("13 kinds, 38
  tiles"), and under each its copies left, the number alone, counted from what the bottom seat sees even where the other
  hands show. Where the hand left is tenpai and in furiten, the Furiten label follows the heading. A step or a turn of
  the view takes it away until the next pointing.
- **Action source.** A discard offer's source is the latest discard, marked by the latest-discard
  mark, which the next draw ends. A chankan offer's kan (an added kan, or a closed kan robbed for
  kokushi musou) is not marked: it is the meld just declared. No animation or automatic notice covers the
  action source or the faces that identify it while an offer is open; a sheet the player opens does,
  by the player's choice.
- **Decisions.** The decision controls have one stable place by the own hand, ranked: a win (ron,
  tsumo) outranks every other action; kyuushu kyuuhai, offered at a seat's first turn, ranks with a
  win since it ends the hand, with playing on as the alternative; calls, kan and riichi come next;
  pass is subordinate and never the most prominent thing on screen; several equally valid actions
  are presented as equals. Decision: every control is the same box (one height, equal widths for melds, wins and Pass, one type) with a
  faint light rim and, but Pass and Back, a key's bevel (a light top lip, a darker foot that thins to 1px while pressed), so its edge holds against the felt: a win (ron, tsumo) and kyuushu alone take the bright accent,
  with dark ink; riichi, pon, chi and kan are deep fills of one weight
  with a light label (riichi slate, pon blue, chi green, kan violet), all flat; Pass has an opaque dark neutral face (nothing it covers shows through) and a quiet rim that keep its label legible over river tiles,
  so equal choices read as equals, nothing competes with a win and pass is never louder than the call it declines. The controls do not animate. The controls show exactly the offer the server made and vanish as soon as
  the player or a play switch answers it. Pass dismisses them silently. The server’s meld, riichi discard or round result starts the callout.
  Each of chi, pon and kan has one labelled button. Pressing it sends the only legal offer immediately.
  With multiple offers it opens a tile picker in the same band. Each neutral button keeps the main call button’s width and height and centres the hand tiles
  for one offer, preserving red fives. Chi and pon pairs follow hand order, plain fives first.
  Back beside the timer returns to the calls. Escape and right-click also step back. The timer keeps running.
  Riichi is a toggle that marks the discards that declare it on the hand
  and greys out the rest; an upright riichi stick stands before its label, half lit while off and lit while on, the key latched while on (an ivory inner rim and a pressed-in lip); it can be untoggled until the discard is sent, not after. An expired
  decision stays visible and looks different from an open one; expiry is the client's
  estimate, and the server's resulting move (a timeout's discard or pass) is shown when it arrives.
  After a reconnect the open decision resumes with its remaining time, never a fresh one, and no
  stale selection survives. Decision: on a desktop the controls and the timer stand together as one cluster,
  fixed per viewport, in a band along the own row's top, right over the own hand: from
  the bottom river's start (the centre's left edge) to short of the right strip's
  lane, under the centre and the right river's first tile and 6px over the own row's melds' rise. Every prompt, a
  call's, a riichi or tsumo turn's, kyuushu and a kan's choice, stands there, so the pass and the timer are found
  without looking. While the own seat has called no meld, the controls end where the hand's thirteenth tile ends and
  the timer fits in the space past that edge, over the drawn tile; a wrapped row ends there too, over Pass, never over the timer. With a meld the controls keep the band's right end. Its controls target 105.6% of the base dimensions below, with three times the base gap, along one row that grows left over the bottom river, wrapping upward only where the
  band's width is used up (a narrow window, a long label). By design the cluster stands over the own river's tiles
  on its solid controls with a soft shadow, and on a short window a wrapped decision's top row rises over the right
  river's first tiles; neither the table nor the stack reserves room for either. Decision: covering the own river
  during a prompt hides nothing the prompt needs, since a call's source is never in the player's own river and the
  server never offers ron in furiten; the band keeps clear of every other seat's tiles, the own hand and the centre,
  and the notices' toasts stand in the corner it leaves. The controls wrap up
  from its bottom right: the timer at the right end, the lowest-ranked control (the pass) left of it, the offers
  left of the pass in rank order, the lowest nearest, wrapping upward, the highest on top. Every label in the
  cluster uses a label half the button height, capped at a quarter of its width. Japanese Pass and Back share a
  smaller cap that gives スキップ space on both sides. Every source of a call lies in another seat's river or melds, so nothing a
  decision
  answers lies under it. On a phone the cluster stands in the same kind of band, right on top of the
  own hand: from short of the left strip's lane to short of the right one's, 4px under
  the centre and so the right river's first tiles and 4px over the own row, its call buttons wrapping up from its
  bottom right, the pass ending at the own hand's thirteenth tile, as a desktop's does, nearest the right thumb,
  at most 16px apart in a row and up to 24px between rows (two rows hold the widest offer at 667x375, one at an iPhone 11's
  808x275 with Safari's bars shown), over the own river and the plates. Its bottom row passes under the left river's
  longest reach (its last tile's box, a riichi tile laid as the latest discard); where it cannot (a short centre over
  a long left river), the band starts at the centre's left edge instead, as a desktop's does. It keeps clear
  of every other seat's tiles but the right strip's (its concealed backs and its melds, which the calls and the timer
  may cover where that lane stands above the own row), the centre, the own hand, the left bar's block and the cog. A control keeps its
  tiles at every size.
  Every control keeps visible space around its label and its choice tiles, the
  longest label at the floor viewport included; a target that meets the size floor with its text
  touching its border has failed.
- **Input.** The contract the current board has, kept: a tile of the own hand is a button; one
  click, Enter or Space on a selectable tile sends it, a finger takes two taps (below), and a tile
  that is not selectable takes the press and does nothing. A decision control sends on one press,
  except when the player must choose tiles. A meld opens its picker, and riichi marks the legal discards
  until the player declares, toggles it off or presses Escape. A play switch is
  a board control, not a decision control: turning it on answers the decision open now, as it
  answers the waits from then on; turning it off sends nothing. Focus stays in the hand through a turn, and an offer's controls are
  reached from it without the focus being moved for the player. An expired decision still takes one
  answer, since the server alone decides by the wait whether it counts; an answer the server refuses
  while the wait goes on reopens the decision as answerable, with the refusal as a notice. Decision:
  a finger discards in two taps, since a phone's tiles sit close enough for a wrong one to be
  tapped and a discard cannot be taken back. The first tap lifts the tile a quarter of its height (at least 15px), as a
  hover does with a mouse; a second on it sends it and lifts it to a third (at least 20px), so a sent tile waiting for the server's answer (motion off) rises and never sinks,
  one on another selectable tile moves the lift there, and one anywhere
  else drops it. A riichi declaration's pick takes the same two taps after the riichi toggle.
- **Timer.** The countdown beside the decision controls as large digits, the base time and the bank
  apart (`5 +20`): on a desktop right of the pass, in the cluster, in a button-sized slot from the slot's start, where the
  right plate reaches into it; on a phone over the own drawn tile, centred on it, its foot 4px over the bottom row's, its
  digits stacked and centred. Its digits stand directly on the board on a small opaque dark backing (they may cross a
  plate's name), never onto Pass. The time being spent is the
  large number: the base, then, once it runs out, the bank, marked while it drains, the spent base small and quiet, so
  a player always knows which time is being spent. Once time is up it shows a quiet 0 and no caption: the controls
  still answering say the rest. Decision: a slot of fixed place (a desktop's of fixed size too, a phone's by its foot),
  so expiry and the bank never move it or the controls. Answering dismisses the timer with
  the controls; there is no submitted caption or checkmark. It is the viewer's
  own: it shows for the viewer's open decision and round confirm only; the server sends no other
  seat's time, and none is drawn.
- **Turn cue.** One cue for the seat in turn, a green bar along its side of the
  centre's edge, not in the accent; the badge carries none, and no further turn decoration: the
  current board's "Your turn" and "Your call" labels and the line under the hand are decoration and
  go. Selectable tiles, the latest discard and the decision controls keep their own states, which
  are information, not decoration.
- **Furiten.** A small neutral status label (a dot and the word) in the left bar, over the play
  switches' column, the field ending above it,
  taking no room in the row so the hand never moves, not a button-shaped object and no prohibition sign, shown while the supplied
  state says the seat is furiten of any kind and cleared when it says so no longer; it gives no
  reason the state did not supply and never implies tsumo is unavailable.
- **Play switches.** Three toggles, flat opaque dark keys with a light lip and a dark foot (the cog and the
  sticker button the same keys), one turned on a flat deep jade face over a solid mint lamp, with one fixed place in the left bar, away from the decisions and outside
  the table, answering for the player while on:
  *Auto win* takes a tsumo offer at once and a ron offer at once (decision: no pause, since the callout and the result show the claim and its
  feeder); *No calls* passes a call prompt that offers chi, pon or open kan and no ron, before its
  controls show, and never touches the viewer's own turn (closed kan, added kan, riichi, tsumo and
  kyuushu stay offered); *Auto discard* discards the drawn tile after the fresh draw's one-second hold on a turn that offers
  nothing else, and leaves a turn with any other offer (tsumo, kan, riichi, kyuushu), and the turn
  after the viewer's own chi or pon, to the player. After riichi a fresh draw with no offers is
  discarded automatically even with *Auto discard* off; a kan or win offer waits for the player
  unless *Auto win* claims the win. Automatic riichi discards use the same unseen-wait guard as
  the switches, so a repeated wait, reconnect or refusal never causes an automatic resend. A
  win always outranks a discard or a pass, so with both switches on a tsumo offer wins. A switch
  answers the decision open when it is turned on, if that switch gives the answer (turning one on
  never sends what another switch left to the player), and a wait the first time the client sees
  its id while the switch is on; never a wait it has already seen otherwise: not the same wait re-sent after a reconnect, which the server re-sends
  only while it still owes the seat an answer (one given before the drop never reached it), so the
  decision resumes answerable, for the player to answer again, never a switch; and not a decision
  the server's refusal reopened, which is the player's to answer again. Decision: all three reset
  at each deal, and when a reconnect's snapshot shows another hand or a round result pending,
  since a switch is an instruction about this hand.
  One setting in the settings menu, off by default and kept in this browser, excepts Auto win from
  that reset, so a player who turned it on keeps it into the next round; off, no win is taken on a later hand the player might have declined.
  Turning the setting on also turns *Auto win* on, and turning it off leaves *Auto win* as it is
  until the next deal.
  They survive a reconnect within the hand in the mounted client; a reload or a new tab starts with
  all three off, the setting staying as chosen. They are the client's standing answers, taken exactly where the player's
  press would be, with the decision's wait id, so the server, which keeps no preference, sees an
  ordinary answer; the table is unchanged by an automatic pass, the latest discard standing apart or in line as
  after a pressed one, and an
  automatic discard travels like a pressed one. Decision: every switch is one press away, never
  behind a panel. They stand as one column at the left bar's foot, ending at the own tiles' foot on a desktop,
  whose own row starts past the left side lane (a desktop without bars at the left lane's foot, two by two where the
  lane holds them, Composition), and on a phone at the left rail's
  foot against the felt's border, beside the own row: the two-by-two block where the rail holds it, else the joined
  column, and the block above the own row only where the column would leave the notices no field above it. Their size is the tier's, never the decisions' larger one. Where the bar
  holds the whole names, each switch shows its name at the plates' text, narrowed with its label to the bar, never
  under 14px nor three quarters of the plates' text, so a larger board never names them smaller (16-28px over the
  desktops that name them: 1280x720, 1366x768, 1536x864, 1600x900, 1920x1080, 2560x1440); a bar that holds no label
  that large (1280x800, 1440x900, 1680x1050, 1920x1200, 1280x1024) shows the letters' form instead (the bars are
  held wide enough for a 12px label where the river tile allows, which keeps the notices' field its width);
  elsewhere (a phone, a narrow bar) the column is one joined bar with
  a square cell per switch showing its letter (A, C, D in English; each language picks its own) and
  a cell under them, a list glyph that turns to a cross while open, that shows each letter's name with its lamp until
  pressed again, above them, off the own hand. The name is each chip's tooltip and its accessible name in every form.
  Each switch shows on and off apart, not by colour alone: named, on is the turn cue's bar along its bottom edge, as
  on a badge and the centre, and the label in full text ink; off, no bar and the label in secondary ink. A letter
  cell shows a lamp inside it under the letter, a filled bar while on and an empty ring while off, so a joined column
  never reads a cell's lamp as its neighbour's. The rim holds
  3:1 on the bar. The text stays centred either way. Each chip meets the control
  floor; a switch is reached from the hand's focus like a decision control. Not on a replay board;
  the decisions stories show them, on and off.
  The own hand and core keep their sizes and places. A visible live board never hides the switches
  because of its aspect ratio.
  No auto-sort switch: the hand is always sorted. No forced auto-discard after idleness: the server's timeout and the AI
  stand-in cover an absent player.
- **Settings.** Not built: a settings sheet exists only while it has an entry, and it has none. The
  play switches are not settings: they last one hand and stay on the board.
- **Callouts.** Decision: a call, a riichi, a kan, a kyuushu kyuuhai declaration and a win show as
  one word on a flat dark chip with a thin light rim (a win's and a riichi's slanted behind upright type) over the caller's own river, upright, three river rows' worth of type,
  a win's word in light gilt on a plate wider and taller than the word's (a double or triple ron's on a phone barely
  wider, fading in at rest size so the winners keep a channel between them, on a desktop entering from a slight
  growth), a riichi's in ivory. It shows for about a second, so it may cover anything on the board for its
  moment, the decision controls, the timer and an action source included (decision: size over a clear source), but
  no face of the own hand, which takes the taps. A riichi announces on the declaration discard. A kan announces on its meld, before another seat can rob it.
  Each call is voiced in its caller's character's voice. A win announces on the round result. A double or triple ron
  shows all confirmed ron seats together and plays each distinct character's ron voice once; a yakuman win's voice
  plays once, in the voice of the first winner scoring a yakuman. Head bump shows the winning seat. Kyuushu kyuuhai shows the declaring seat with the abort action’s
  label at one river row’s type size to fit the longer words, and has no recorded voice. It shows for 1.2 seconds: a 240ms fade-in shrinking from 1.2 times its
  resting size, a 480ms hold, then a 480ms fade-out. In live play it remains until
  then or until a newer call replaces it; in a replay on its own clock too, kept as the reader moves
  on through its round, gone on stepping back past it or into another round. Reduced motion keeps only the fade.
- **Stickers.** Decision: a seated player sends a sticker, a placeholder kaomoji card from their own character's
  set, from a smiley button in the board's bottom right corner, in the cog's column, the cog's size and on the controls'
  layer like it, with no room reserved and nothing displaced: at the foot of a phone's right rail (above the own row
  where no rail holds it) and of a desktop's right bar, level with the own tiles' drawn foot; on a barless board
  centred between the felt's foot and the window's, or, where the window leaves no room there, in the right lane's
  foot, level with the own tiles. The button opens a
  popup grid of the set, anchored at the button's right edge and opening up and left, no taller than the room over the
  button, its tiles 84px square copies of the
  board's card (the character's colour, the face at 0.14 of the side); a sticker's click sends it and closes the popup. The popup and the settings
  menu close each other, a tap outside closes it and still does what it tapped, and Escape closes it back to the
  button, before any pass or discard. A send keeps an armed tile. One sticker per 10 seconds: after a send the button
  is disabled while an amber ring fills round it over those seconds. Replay and spectator boards have no button.
- **Sticker card.** A sent sticker shows to every seat for 3 seconds as a paper card (its character's flat colour inside a light rim,
  its bottom-right corner cut and folded back) beside its sender's plate on the field
  side, centred along the plate's length and a small gap past its pill toward the table's centre, so the name stays
  in view (the viewer's own included); where that box would cover another seat's pill (a compact board's corner), the
  card moves along its plate just far enough to clear it. It is
  one square for every sticker, five river tiles a side but never over 160px (the cap sets it on desktop boards,
  five river tiles only on phones), its type 0.14 of the side so the widest kaomoji fits on one line in every
  locale, its face centred even where it overflows, a newer one from the same seat replacing it and
  different seats' showing at once. It stands over every settled tile (hands, melds, rivers) and under the controls and the
  open popup, so for its 3 seconds it may cover the play area; it takes no input. Spectators see
  stickers paced like the moves, on the watched game's delay, and their board has no button.
- **Hiding a seat's stickers.** On the live board pressing an opponent's plate opens its sticker control, a small
  upright popover on the controls' layer anchored at the plate's far end on the field side and growing into the table,
  so it stays on the board whichever way the plate turns. Its one button says what it does (Hide stickers, Show
  stickers) beside a folded sticker's icon. Pressing the plate again, a tap anywhere but a plate or the control, or
  Escape closes it (Escape focusing the plate back); opening the settings or the sticker picker closes it too. Hiding
  takes that seat's card off at once and drops the later ones for the rest of the game; showing again lets the later
  ones through. While a seat's stickers are hidden its plate shows a struck sticker before the name, with or without
  the control open. Nothing is sent and nothing is kept past the page. The own plate, the replay and the spectator
  board have none.
- **Stickers off.** The settings menu's Stickers switch, kept in the browser and on the lobby's settings page too,
  takes every sticker off: the smiley button, the plates' sticker controls and every seat's cards, at once, on the live board
  and a spectator's alike. The other seats see no sign of it. A saved replay shows no sticker, so its menu has no switch.
- **Tile motion.** A draw appears in its separated hand slot without travelling, after the preceding discard lands:
  450ms after it, the viewer's and an opponent's alike in live play, as in a watched live game even face up,
  and at once with no discard still landing (at once in a replay). The dealer's opening draw, the viewer's included, appears 300ms after it reaches the board, so the
  13 dealt tiles show alone first (at once in a replay). In live play the viewer's own draw appears 12% of its height
  above its slot and settles into it over 140ms, slowing to a stop, playable from the moment it appears; an
  opponent's draw, a watched game's and a replay's appear in place. Discards travel from hand
  to river in 200ms, speeding up from rest over the first 70ms and braking over the last 30ms into their slot, the latest in its gap; it stays there until 330ms after landing or the
  next draw's arrival, whichever is later, or while a call on it is being decided, then slides back into line over 120ms, starting and stopping gently.
  The viewer's own discard flies as it is sent, before the server answers; an answer that discards another tile or
  refuses it snaps the board to the truth.
  The slide back and a hand closing after a discard run as one animation that rests for its first 50ms, started 50ms ahead
  of their beat, so a phone that shows a new animation a few frames late skips rest, not travel; a slide back due at once starts its travel 50ms late.
  A travelling tile is one solid shadowless copy in its destination's look from take-off: its body
  (a discard leaves the hand as the lying river tile, a riichi discard already sideways, a call into the own melds as
  the lying own meld tile), its size and its turn. Nothing
  resizes or turns in flight; only its place moves. The slot's own tile takes over in the frame the copy lands, and
  a replay's tsumogiri shade stays on the copy. The body
  flies upright on the screen in its slot's orientation, so the light and the edge stay fixed to the screen. A
  flight a later update touches lands at once and any further move starts from its slot. A flight whose first frame
  comes more than 40ms after it began, the page having been busy, starts again from its source in that frame and
  lands that much later, so it is never first seen halfway across. Rearranging hands, settling
  discards and moving or resizing laid melds animate their actual tile wrappers inside their group, retaining its
  shared edge and shadow and native button feedback. Meld resizing keeps its tiles moving and scaling together
  under that shared shadow. A settling discard whose size or turn changes, or a laid meld tile whose turn changes,
  shows in its new slot at once.
  In live play an opponent's tedashi leaves from the middle of their concealed hand and leaves a hole there, which
  closes 330ms after the landing, on the latest discard's return beat, as the tiles to its right and the drawn tile
  slide over, over 240ms, starting and stopping gently. The hole is visual only: the next seat's draw and everything else keep their time. A tsumogiri
  leaves no hole, and that seat's next draw or call settles its concealed hand at once, closing a hole still open. A
  hand shown face up, in live play or in a replay, closes its gap and sorts over 240ms from 330ms after the discard's
  landing, on the latest discard's return beat, starting and stopping gently; its tiles stay playable where they
  are shown while they wait. A riichi stick the server has just taken, in live play or on a replay's step onto the
  accepting move, fades in where it rests while dropping two stick heights from the centre's side toward its seat over
  220ms, slowing to a stop with no bounce, after a 50ms rest inside its animation like the slide back's; it makes no sound, and a stick
  already standing or shown by a jump or reconnect appears in place. Every other slide keeps its decelerating timing: a hand rearranged by a call over
  300ms, settling discards over 150ms, laid melds and dora indicators over 200ms.
  Replay settles the previous stop's tile movements before measuring the next move, so rapid stepping animates
  only the latest move and never waits for an animation backlog. Calls assemble their
  meld from the original hand and river positions; travel time follows distance at the local tile scale, bounded
  to 80–300ms. Starting hands and indicator slots appear immediately at each deal. There is no drawn wall.
  Opponents' revealed hands replace their standing backs one tile every 35ms, without a flip; waiting backs stay
  in their native hand slots, retaining the hand's shared shadow and the side hands' gaps. The hand stays
  automatically sorted and keeps its existing hover and selection feedback. Motion never blocks input, delays
  game state or invents a hidden tile identity (a held draw delays only its picture); later events preserve unaffected movements. A fresh page,
  reconnect, replay jump or viewpoint change shows the requested position immediately. Reduced motion, asked by the
  system or by the settings menu's Animations switch, disables
  tile travel, the riichi stick's drop and staged reveals (a held result's
  included, its opening delay kept), and a hand tile's lift then applies without a transition. Match standings fade in over 200ms,
  readable and usable at once, then their places are accented one by one from fourth to first, 150ms apart, each a
  short pop that settles, ending on the gilt first place, within a second; reduced motion shows them settled at
  once, and they fade away over 250ms when dismissed.
- **Page corner.** A settings cog, small, at the right bar's top; where the bar is too narrow for its tap
  target and a gap (a narrow window), in the board's top-right corner instead.
  The icon is smaller than its control-floor tap target.
  It reserves no room in the strips, hands or badges, which keep their places; a
  panel may cover it. Decision: its menu holds the sound switch, a language row (one compact strip of the
  three languages by their native names, the current one marked), then the
  connection status (a dot and its whole label). Two tabs head it, Game (where it always opens) and Board: Board holds
  the corner indices, the dora's place, the winds and the table and tile-back colours (five presets and a custom
  picker each), every change applied to the board at once. A switch row's value stands at its trailing end, a check and the
  word in full ink while on, the word alone in secondary ink while off; its name wraps rather than push the value out,
  every row and choice at least 40px tall, and while rows stand below the menu's scrolled view a chevron at its foot
  says so. Its Help row opens a panel with the keyboard and mouse keys (none on a touch screen), how offers are
  declined, and the centre's three counters drawn large beside what each counts, the centre itself carrying no labels.
  The menu holds nothing on the board back: a tap or right-click
  outside it closes it and still does what it would with the menu closed, the keys keep working while it is open, and
  Escape closes it back to the cog. While the status has a word to say (a drop, an end), the cog carries a dot in the status's tone, so a drop
  shows without opening the menu. A replay has the same corner and cog, and its menu the same Game and Board tabs: Game holds the sound, animations and language rows (and Stickers for an observed game) and a link back to the lobby, Board the same rows as live. The live
  board has no way back of its own; the rotate panel in a narrow portrait viewport keeps
  one, which asks the leave question, and an end's panel offers the lobby.
- **Sound.** The live game plays an original synthesized resin tile clack, a fainter single airy tick for every seat's
  draw (rinshan included) and a soft two-note countdown tone,
  plus a soft 180 ms chime once for each newly seen decision offering chi, pon, kan, riichi, ron or tsumo that still needs
  the player's answer. A previously seen prompt repeated or reconnected, a refused answer reopening, an automatic answer and a
  turn offering only a discard or kyuushu do not chime. The decision chime is live-only. The supplied
  recorded voices play as their callouts first show, with an additional voice when the server confirms a yakuman result.
  The countdown beeps for each of the last five
  seconds of a decision that runs
  longer than five. The clack sounds as the discard lands, the landing delay after the move, while the board animates
  (the Animations switch on and no system reduced motion); otherwise it plays with the move. A clack still waiting to
  land is dropped when the sound is turned off, a reset snapshot comes or the page closes; in a replay also on a jump or a
  step back, while a step on plays it at once. A decision chime that comes while a clack waits sounds with that clack while the same offer is still open,
  since the chime opens on a clack-like tap that would otherwise read as a second clack. A draw tick never sounds before
  or over a clack: one that comes while a clack waits, or within the draw hold (450ms) after
  one, waits until that hold after the clack, when the held draw shows; a step on in a replay lands the clack and drops any tick still waiting from before it, so a fast scroll never
  ends in a burst of the ticks it stepped past. Clacks, or ticks, due within 80ms of each other (moves handled in one burst, after a stall
  or a resumed tab) sound once, never stacked into one loud hit. A deal, the
  round's opening draw (before any discard or call) and a re-sent draw tick nothing. Every other sound plays with
  its move. A reconnect's snapshot plays nothing. A replay plays a move's sounds (no beep) on a step on to the
  next stop (Next, autoplay, a held Next, the wheel), never on a jump, a step back or a result's page. A browser
  plays no sound before a click, tap or key on the page, and a wheel is none, so with the sound on a replay always
  opens on its seating, a linked position included, and the wheel never leaves it: Start (or a key or a control) is
  that click, and goes on to the linked position. The switch is on by default and kept in the browser,
  shared by the live game and the replay.
- **Notices.** Reconnecting, a lost seat, a refused move, a message the client could not read, tile
  faces that did not load, a phone browser's bars taking room a swipe would give the table (the
  quietest, last among the ongoing ones): decision, off a phone they stand as toasts of up to two lines, their text the
  board's share and never under 14px, in the core's bottom-left corner: past the left strip's lane to short of the
  bottom river's first tile, under the left river's longest reach and over the own row's melds' rise, stacked down
  from its top, toward the own plate. The left bar (105 to 150px wide on primary desktops)
  squeezed them to 12px and wrapped them, so that felt, which no tile or control reaches at any size, holds
  them; a toast wraps to
  a second line where its words need it, and a stack the felt cannot hold shows its first toasts, the last one shown
  saying how many more its sheet opens ("+N"; a short window holds one two-line toast and a one-line one); a
  lone toast taller than the corner runs past its foot over the table, a task over the tiers below. A toast's
  words that run past its two lines end in an ellipsis, the whole in its title and in the sheet, the cut toast
  opening it; a clamped toast is at least its 40px target tall; a way out (Reload) stands beside the toast's words,
  40px tall. They reserve nothing: no track, bar, slot or tile follows them, and over a panel, which may stand over
  that corner, they stay there as they are and stand on the panel. On a phone their one place is the left bar's top, under the
  dora card, at the bar's width (from the left rail over the felt's edge to short of the left strip), their text
  smaller where the bar is narrower than 7.5 of its ems (to 11px, which an 84px field holds), down to above the
  furiten mark, beside the table's tiles, which leave it free, so an automatic notice covers no tile, plate or
  control (over a panel it stands on the panel, in the same place, at the same size); a word breaks only where it alone is wider than the line, never hyphenated; a notice whose words
  would run past three lines in a narrow field shows a brief form there (Tiles shown as text; Reconnecting…), its
  whole words in its title, in the sheet and in what is read out; and a way out (Reload) is a 40px button on a line
  of its own under the words, its label on one line;
  worded for a player, and a recoverable interruption looks different from an end. Several stack there,
  ongoing conditions first; it stands above a panel's dimming. A notice never loses its ending silently: one taller than its place shows whole lines and a
  "Show all" control, which opens the whole message in a sheet. Decision (step 4.2): "Show all" is the
  clamped notice's last line, its own box 40px tall rising over the words above it, and the whole notice its
  target; where even one
  line a notice leaves the stack too tall, the last
  notices are left out and the last one shown says how many more it opens ("+1"); the sheet shows every
  notice of the stack whole, each with its way out (Reload), so the clamped notice's control moves there.
  The player chose it, so it covers the board as a panel does, the
  board inert beneath it, the focus in it and back on "Show all" when it closes, by Close or Escape
  (Escape closes it alone);
  it says that play goes on, with the seconds left while a decision or the round confirm is open, as
  the rotate panel does. It ranks under an end and the leave question and over the table's panel, which
  comes back as it closes; it stays open while any notice remains, and wherever it closes the focus
  stays on the board. Each notice is announced once, never its clamp; each showing of calls is
  announced once too, on the live board and in a replay, and a replay announces no calls while it
  jumps (a round, an end, the round list, an address), while a step is held (Next or Prev, pointer
  or key repeat) or on the wheel. An ongoing condition (reconnecting, a seat lost, faces that did
  not load, a message the client could not read) stays until it recovers, is rebuilt or ends; an
  acknowledgement (the seat back, a refused move) leaves on its own after a moment. Nothing
  dismisses a failure that goes on. A connection replaced by another tab is an end, with its reason,
  its corner status in the ended tone rather than an error's.
- **Panels.** Round results, the seating at the game's start and at its end, and the leave question use
  a legible overlay area over the board and dim it beneath, covering whatever of the board's middle
  the panel needs (the rivers, the centre, a call's
  announcement). A round result's panel takes the panel's room up to a wide cap, its tiles larger than the other
  panels'. A board under 400px tall (a landscape phone, its browser's bars shown or not) gives it a compact
  form: smaller type, each seat's change and total on one line where its card holds them, the total at the card's trailing edge (else two, never past the card), a seat that moved nothing showing its total alone.
  At the primary sizes every panel, a round result included, fits whole; a result's yaku list longer than its column
  scrolls in place, and a board too small for the rest (a best-effort narrow window at most) scrolls the panel
  itself. Every panel is one flat opaque surface with no lighting, frame or wash. Yaku rows join name and han with a
  dotted leader, the total stands under a 1px gilt rule, the points in gilt over a warm ivory limit. The result's seat
  cards are flat (the winner's green, the dealer-in's red, each with its tag), the game end's first place a gilt
  placement and a 2px gilt leading edge whoever the viewer is, and the primary buttons flat amber keys. A panel may cover the page
  corner, which reserves no room; the leave question is modal: it says that an AI takes the seat over
  and makes staying the clear default. The opening seating's four winds are ivory tiles with a dark
  lower lip, the dealer's red, the viewer's row a flat jade face with a mint leading edge and a filled mint You, Dealer
  and AI quiet text. A draw's shown hands' names stand in bold text ink. The seating shows the game's length and the round, every seat's
  wind and player, the dealer, AI players, the viewer and each seat's score. Live, it is the game's opening screen:
  it stands over the dealt table (the closed hands, scores and round under it, the board left playable)
  from the game's start until play starts, with one primary OK and the seconds left under its label, as a round
  result's confirm counts its time; Enter or Space presses it. The OK is the seat's start confirm:
  pressed, it stays in place, disabled, reading "Waiting for others" while its time counts on to 0. Play
  starts, with the first draw, once every player confirmed or the server's start timeout ran out, and closes the
  screen, as does a round's or the game's end; a seat the server awaits no confirm of closes it with the OK, which
  then sends nothing. A reload during the start confirm opens on the same screen, its OK owed or waiting. A page that
  joins a game in play (a reload, a late join) opens on the same screen once, for five seconds, with the round,
  winds, dealer and scores as they stand now; its OK sends nothing;
  a reconnect on a page that already showed it brings none, and a page joining at a round's result opens on the
  result. It is a normal game screen and never speaks of sound, though its OK, as any first tap, is the gesture the
  browser needs before the game's sounds play. A replay opens on the seating with Start in the OK's place
  (on a phone in landscape the seating also names the viewpoint). At the same board size, live and replay
  use the same opening panel width, height and type scale, regardless of player names, badges or countdown.
  Off a phone, both openings and the replay's end seating cover the table's centre block and scale their text to it.
  Decision: no notice changes a panel's box or its tile size, the notices reserving nothing and standing over the
  panel where it reaches them. On a desktop a panel stands centred on the core, inside the
  table column, so the bars (a replay's status and controls) stay usable beside it; on a
  phone it stands centred on the board both ways whether or not a notice shows (a replay's clear of its controls),
  the notices standing over it in their field. A desktop's panel fits its content whole.
- **Round result.** Decision: the winning hand on top, the winning tile set apart and the melds in their shape further
  apart (over half a tile, in a draw's tenpai hands too), so they never read as the closed hand, the
  dead wall's indicators in the panel's top-right corner (five slots, the revealed indicators as faces, the rest
  backs, the ura row under the dora's for a riichi winner), unlabelled, so they never read as the hand. Under the hand
  one scoring column read down: the yaku with their han (a named yakuman as a vermilion 役満 seal beside its name in
  large Mincho kanji, its translated name under it; a double or more says so), the dora, red and ura counts apart,
  then under a rule the total (han and fu where meaningful), the limit name and the points large, the honba and
  riichi sticks the winner collected as counts with what they added, and a note where a seat's payment is not the
  hand's (pao, a head bump). The column keeps one height whatever the hand: a long yaku list scrolls. Beside it the
  seats where they sit at the table, the viewer's (a replay's viewpoint) at the bottom and the round with its honba
  in the middle, like the board's centre: each card shows the seat's wind and name at the top left and its placement
  after payment at the top right. Below are its change in its tone (gain, loss; nothing for a seat that moved
  nothing) and its new total. A seat with no change shows its total directly below its name, the change's room kept
  under it, so every card is as tall and none changes size as the figures count. "Waiting for others" keeps one line. A Pao, Tenpai or Noten tag appears only where the
  change does not say it. There is no headline: a win tags the winner's card Ron or Tsumo (in the gain's green, its
  border green and the card faintly tinted green, so the gold stays the primary button's) and the card of the seat that dealt in Dealt in (quieter, outlined red), each tag small and set into the
  card's top edge. The primary button stands in the bottom-right corner with the countdown where the server set one (the game's
  last result has none): a double ron's early pages name the next winner on it, the last confirms; past the first
  page the previous winner's button stands in the bottom-left corner. Each page shows that winner's hand, value and
  payments, the seats' totals cumulative through it; every page's parts hold the same cells, so nothing moves as the
  pages turn. Once confirmed, the seat waits for the others (after a reconnect too). A triple ron shows three
  claims and then an abortive result with no payouts. An exhaustive draw shows who was tenpai with
  their hands, noten seats unrevealed, and the payments, an all-tenpai or all-noten outcome said
  rather than left blank (a draw with no hands to show centres the seats). Every tenpai hand a draw
  shows, an abortive one's too, has its waits as small flat tiles after its player's name, on the name's
  own line and within the hand's width (a long name is cut short first); a nagashi mangan shows as a win's value,
  plainly (its name, Mangan and the points, no seal and no river), beside the seats;
  an abortive draw says why (four winds, four riichi, four kans, triple ron, kyuushu kyuuhai with
  its declarer). A first-turn win is an ordinary result over the board as it stands: empty rivers
  for tenhou, the earlier seats' first discards for chiihou. In live play a result whose round ends on the page
  opens 1.5 seconds after it, a draw's as a win's, so the move that ended it (the haitei discard, the fourth wind
  or riichi, a win's call) lands and is seen first; a page that joins or reconnects at a result opens it at once,
  and a replay's result, a stop of its own past that move, waits only after a win's call. A result reached as it
  happens (live play, an observed game, a replay's step of one stop forward by key, button, autoplay or wheel), with motion on, stages its first
  showing from the moment it shows, the same in all three; a replay's draw shows at once and stages from there: the hand and indicators show with the panel, the
  scoring rows come in from the right one by one 150ms apart (closer for a long list, the last by 600ms; a yakuman's
  seal stamps as its row comes), the han and fu 150ms after the last row, the limit and points stamped down from
  oversized 150ms later; 300ms on, every seat's change counts up from nothing over 700ms as its total runs from the
  score before it to the score after (every figure at the same hundredth of its change, so the points traded add up
  at every step), and 150ms after that
  the placements appear, gilt on a seat the page moved to another place, one that paid nothing included. The changes
  stay shown at rest. The buttons work throughout and Next or the confirm acts at once, never finishing the count
  first. Only the result's first showing stages, timed from that showing: a page turned either way, the viewpoint turned or motion
  switched off (the settings menu's switch or the system's) settles it for good, and a result shown again (reopened over the game's end, back from another panel), one that
  was not reached as it happens (a reconnect, a replay's jump, link or step back) and reduced motion
  show it settled, a screen reader always hearing the settled
  figures. A press on the dim beside
  a result hides the panel and the dim to show the board under it (the last discard, the rivers, the revealed
  hands) until the press ends; the countdown runs on meanwhile. The result itself takes it, wherever it shows.
- **Game end.** The seating panel again, its seats in the server's placement order with table points
  and adjusted results (uma and oka) told apart, signed values kept, the leftover riichi sticks (or a
  note that the game's rules award them to nobody), the viewer's seat marked, and the ways on (the
  last result, this game's replay, the history, the lobby), its column headings right-aligned over their figures above
  a straight rule. Everything on it reads and works the moment it opens; only the place badges are accented in
  turn, fourth to first (Tile motion). No row moves, reorders or counts up, and no sound plays. No per-round ledger
  and no line on how the game ended: the title and the standings say it, and a game that ended by tobi or at a
  round threshold is never shown as a failure. An ended session says
  why and offers the way back; it is not quiet.
- **Replay.** The board uses live play's geometry, except where a narrow desktop replay keeps the side bars
  for controls that cannot fit in the live board's band (Composition). It is drawn from the chosen
  viewpoint seat, which need not be the reader's; plus controls with the
  moves, play, the round list and the tools, readable at the
  floor viewport. Decision: no narration; the board itself shows each move and its centre the round; off a
  phone the left bar shows the round and the step's count (`153 / 210`) under the dora, the whole position read
  out to assistive technology; on a phone the position is read out only. Its calls are read out as the live board's are, silent while the reader scrubs (see
  Notices). Decision: off a phone the controls stand at the right bar's foot, by the own row, the moves over the
  options, each 0.95 of a river tile (56px at 1920x1080, never under 40px), in the fewest columns that keep them in
  the bar's lower half at that size (two on a primary desktop), else the fewest that hold them at their size; the
  status (an incomplete recording's note) in the left bar's field under the dora, up to 24 of its ems wide over the
  table past the field's width, on the notices' backing. On a
  phone the column stands in the right rail, off the felt, at its foot under the cog and down beside the own row; in
  two columns where the rail's height does not hold one, at the right bar's foot above the own row where the rail is a
  control wide; a panel stands clear of them, and the status stands over it in the left bar's field. A
  replay has no decisions, so its column and live's pass and timer never meet; the own plate stands where
  live's does, and the switches' place stays empty. Decision: the moves are the viewpoint seat's turn
  back (its last draw or call; a double chevron marked with a small player, its name and tip naming the viewpoint's
  player), a step back, play (in the accent, the player's own action), a step on and
  its turn on (past its last turn the round's result, then the next deal), with
  a round back and on at either end off a phone (on a phone the round list reaches them by
  touch); either end of the replay is the keys' and the round list's (its
  first row and its foot, Last step, always in view). The options are the round list and
  the tools, with the next seat's view before them off a phone. The tools open a small menu beside
  the controls, as the round list does: copy the hand (the viewpoint seat's closed tiles, also Ctrl+C or Cmd+C), open it in
  the hand analysis page (also A), download the game's log for AI review (a saved game's replay read
  whole only), and the switches hide hands, mark tsumogiri, show hints and show deal-in tiles. Every control shows
  its name and key at once on hover and keyboard focus. Decision: autoplay has one pace, no speed
  control. Decision: the viewpoint changes three ways: the view control (off a phone), pressing
  another seat's badge or its score in the centre, and pressing a seat's name on the seating, which
  marks the seat viewed from; so a replay's badge pins no differences (hovering still shows them).
  Decision: while its switch is on (the default) a replay greys a discard of the tile just drawn (tsumogiri) in every river, one shade over
  its face alone (its edge and shadow stay as any tile's), and marks it with a small dark corner in its face's bottom-left corner, placed by the tile's box;
  live play marks none. A panel over a replay's board never covers the controls, so the replay
  always moves on. Decision, a panel-only exception: on a phone a panel
  takes all but the moves, the options hide but the round list's and the tools' toggles, and an incomplete
  recording's "Ends here" stands between them, compact (before the group where they share a row), and the panel's
  tiles keep their size, its content scrolling with its pager and action in reach. The options return
  as the panel closes. On a phone an incomplete or damaged recording's note keeps its short label (and "Ends here" at
  the last stop, its shortest wording) with a disclosure mark on the label's line, the note showing only the whole
  lines its field holds and the whole note a button named Details inside them, which opens the round list on the full
  reason, leading the list's one scroll above its rounds. Loading, not found, incomplete
  and damaged replays each say so, as does a replay that cannot be drawn at a later stop (the failure
  screen); an incomplete one shows no result for its unfinished round.
- **Material and type.** Warm grey ivory tile faces (not cream, not white) with room around the glyph, rolled rims lit
  from the screen's top-left, a small consistent ivory-over-yellow edge and shadow; a red five reads as red at every scale, in a river, a meld, a revealed hand and a result;
  backs in one colour, the classic mahjong back's butter yellow (not orange): a yellow plastic, greener in hue and
  less luminous than the amber accent so a strip of backs never reads as a control, its darker shade the back's layer under
  every tile's ivory body. Decision: the face artwork is Ronin's own committed flat SVG set by default (the Board tab offers FluffyStuff's instead), inked in near-black, navy, a dark green, a deep red (#6c0a10) and the red fives' brighter
  #9c0c12, each keeping 4.5:1 on the ivory face once a small, foreshortened face resamples it; the room
  around the glyph comes from the tile box, not from new drawings, and a glyph that is still
  unreadable at river scale with that room is reported, not redrawn in a ticket. Decision: the lobby's
  system sans-serif stack, with tabular digits wherever numbers align; no downloaded fonts or
  monospace. Decision: one accent colour, used only for the player's own action (the primary
  control, the riichi toggle, a focused tile); the latest discard and the action source
  are neutral, the turn cue green, and every text, mark and glyph on every face state keeps 4.5:1. Text
  keeps a readable size at every supported viewport; the gate's 10px floor is a safety limit, never
  the size to design to.

## Out of scope

Decided earlier and not reopened by this document: player avatars, titles and other identity
decoration beyond the badge; and hints that judge the hand for the player: shanten counts and, in a live
game, safe tiles. The client is localized (ja, en, ru) under `docs/i18n.md`; this document names its English text.

## Proportions

Relationships first. The sizes come from one sizing rule; the derived column records the ratios it
gives at the three reference viewports and is not a range for other screens: 1280x800, 1920x1080 and
other phone heights follow the rule and are checked by the gate, not by this table.

The sizing rule. The board's sizes, its family, its chrome tier and every footprint it reserves
come from one function of the board's box (`boardGeometry`); the styles place from them. A
landscape board is a phone when the box it would have with the 10px gutter is under 520 px high,
and then it takes no gutter; anything else is a desktop, one family, with the gutter; the chrome tiers
(small under 1100 px wide or 520 px high, large from 2000x1200) are read from the padded box.
Deliberately, a board 520 to 539 px tall without its
gutter can be a phone (always so when the safe area has no top or bottom inset, since the gutter
adds only what exceeds the safe inset), and a phone always has the small chrome. Off the small tier the
chrome's px scale continuously from the regular record to the large one with t = clamp(min((W − 1100)/900,
(H − 760)/440), 0, 1) of the padded box: a desktop under 760 px high stays at the regular record (t = 0), and t
saturates at 1 from 2000x1200; past it a large board's chrome (plates, switches, cog, counters, text) grows with its
river tile from the tile a 1200px-tall board takes (70px), so a 2560x1440 board's is 82/70 of the large record. The
step from the small
chrome to the regular one stays, and a phone scales its chrome from the small record on its own.

On a desktop two scales are solved: the river tile from the height, the own tile from the width. The river tile is
the largest whole-pixel size whose vertical stack fits the padded box's height, top to bottom: the top hand (a tile
and its edge), a gap of 0.1 river tiles, the core (the top and bottom rivers' three rows with their latest-discard
gaps around a centre 4.5 river tiles tall, 0.15-tile gaps, the top one past its rows' tile edge), the bottom river's
edge, the own melds' rise and the own row at 1.45 river tiles with the deeper of its edge and the melds' (reserved
at that size even where the width takes the own tile smaller, which barely changes the row's height: an added kan's
lying stack, 1.7 river tiles deep, rises over a hand smaller than about 1.27 river tiles, and a larger own tile shrinks
that rise as much); whose side strips' reach fits
that height; and whose own tile the width gives at least 1.2 of it. The own tile is what a full hand of 14.6 own
tiles leaves between the two side lanes within the bars, at most 1.45 river tiles: bars that hold the play switches
named and the counters' one row where the own tile keeps 1.3 river tiles with them, else bars that give up the
names, then the row (which then stands over the left lane, the side strips' lines under it), else bars of 96px; the
table is that row and both lanes, centred, never narrower than the core and both lanes. The cap is the own hand's: at 1.45 it is the table's largest thing at a
glance, the felt between a side hand and its river about four river tiles on 16:9 and 16:10. The own melds shrink
into what the fullest hand leaves, above the face floor (four open kans to about 0.95 river tiles on 16:9, 0.86 to
0.89 on 16:10 and about 0.8 on a near-square or width-bound window). The table keeps
no margin inside the gutter, and the height the stack leaves goes above the core, under the top hand. A desktop's
decision control has a base height of 0.95 of a river tile, rounded down, with a 52px floor. The target height is 1.056 times the base, the width 2.112 times the base and the gap 0.6 times the base. The timer occupies the same width and height as a call button. Beside a full hand the columns fit the room between the thirteenth tile and the right opponent’s strip.
It gives river and own tiles of 39 and 56px at 1280x720, 36 and 52px at 1366x657, 42 and 60px at 1366x768, 44 and
60px at 1280x800, 50 and 65px at 1440x900, 48 and 69px at 1536x864, 59 and 77px at 1680x1050, 61 and 88px at
1920x1080 and 82 and 118px at 2560x1440, 43 and 52px at 960x1000, 49 and 60px at 1100x1000, 68 and 82px at
1502x1551 (no bars, the corner), and 57 and 70px at 1280x1024, 42 and 56px at 1024x768 and 33 and 43px at 800x600 (no
bars, the pocket);
the river tile grows with the window's width and height, never falling back as either grows.

On a phone both tiles are solved together from the box, led by the own hand tile: first the largest own tile that
fits with a river tile at the 13px face floor or more, at most, with the lanes above the own row, as wide as lets a full hand's
row and the page gutter's air on each side stand within the felt's wanted width (1.78 of the board's height, or a
full hand at 36px and its air where that is wider, within rails a control wide, which a board too narrow for that
narrows first), and with the lanes beside it as wide as the column between the bars holds, never under 36x48 (32x42, the tap floor, where 36x48 leaves no river
tile at the face floor, or none whose band holds the widest prompt), and at least 4/3 of the river tile; then the largest river tile whose own tile is within 2px
of that largest own tile (`PHONE_OWN_GIVEN_FOR_RIVER`), with the largest own tile that fits beside it. So a taller or
wider box never costs the own hand more than those 2px, which buy the rivers a step where they would otherwise give
up a whole tile size to a pixel of own tile. The decisions' band holding the widest prompt comes before all of that, over both own floors, so where a box first
holds it the own tile falls back by a few pixels and the river may step up 3px; a right bar holding a replay's column is preferred at each river tile. A box too short for the face floor at the tap floor (a phone browser's bars shown, under about 275px)
takes the largest river tile that fits over the 36x48 floor instead, else over the tap floor where that lifts it.
A phone's table column is 25 river tiles
wide too, centred, and each bar beside it only as wide as what the bars still hold needs with their gaps: the left
one the counters at the 13px face floor, the switches' two-by-two block and the notices at their 11px floor; the
right one the cog, a replay's moves (one column in the rail, two at the bar's foot above the own row where the rail's
height does not hold one; 94px at the floor, which bounds the river tile on the narrowest phones); no bar reserves anything for
the decisions, which stand over the own row. As far as the bars keep that, the column widens so the top strip's line
holds four kans at the face floor beside its centred hand. Its side strips' lines run from the top margin to above
the own row, which spans the felt beneath both lanes, so the own tile is also no larger than lets a full concealed hand fit
that line. Where that line would not hold three kans at the face floor (their gaps closed, reaching at most into
the own row's clearance) or the decisions' band not the prompt below, or would cost the river tile, and the bars
allow it, the column widens instead until both lanes stand beside the own row, so both lines, the switches and the
right rail run down to the board's foot, the felt as wide as rails holding their controls leave it (an iPhone 11's 808x275 and an iPhone 13's 750x251 with
their browsers' bars shown); elsewhere the lanes stay
at the column's edges, beside the rivers. A
phone's side strips reserve the
full concealed hand and as much of a line of four kans at the face floor as the box holds, a denser
seat's melds closing their gaps down to 2px to stay on it, then shrinking under the face floor, all together, to
end on it; the right strip's line always holds three pons at the face floor beside the
hand they leave, whatever that costs the river tile. The
decisions' band, from the centre's bottom to the own row's top less its 4px clearances, is solved to hold six
button slots (ron, chi, pon, kan, pass and one spare) in the rows its width requires; the buttons drawn in it end
at the own hand's thirteenth tile and the timer stands over the drawn tile, outside the row.
At full size each phone button is about 82.4px wide and 44.4–50.7px tall, at most 16px apart in a row. Five buttons take about 476px in one row. Crowded prompts use the largest buttons that fit the band, with a minimum width of 62.4px, a 40px tap-height floor and at least 8px between buttons. The main prompt and its largest tile picker share one size.
The board chooses a river and own tile whose band holds the controls wherever the box allows (the
floor display's Safari box, 667x236, whose band is shorter than a row). The own tile is also the largest whose right
rail, from under the cog down to the board's foot, holds a replay's moves (where a rail a control wide holds no column,
the right bar above the own row holds their two columns); else the least at that river tile: this bound caps the own tile only, never the
river tile.
The gap below the top strip is 6px (an added kan's stack at the face floor keeps 4px from the top river's third row
on the shortest boxes; the latest discard's temporary raise, its latest-discard gap until the next discard, is exempt:
the stack keeps the 4px from its settled slot), and the
phone's chrome scales from the river tile (the small chrome's px up to a 24px river tile, growing with
it past that, never under 40x40), except the decision controls, whose row height scales with board height. It gives
river and own tiles of 19 and 37px at 667x375 (its rails bound the felt), 21 and 43px at the notch phone's
750x390, 23 and 45px at an iPhone 11's 808x414, and 23 and 51px at 932x430 (both bound by the felt's height share),
whatever the state shows, with centres of 114x98, 126x90, 138x95 and 138x100px (width by height).
With a browser's bars shown the boxes
give 17 and 37px at 891x331 (a 102x68 centre, its lanes above the own row), 13 and 37px at 808x275 (100x70, its
lanes beside the own row), 11 and 34px at an iPhone 13's 750x251 (its lanes beside the own row), and 9 and 36px at
667x236 (100x68). A desktop window short enough to use the phone layout follows the same solve: 27 and 59px at
1024x500.

The centre is a rectangle in every family, because one square side had to hold both the vertical room and six
river tiles and so held the river tile back: off a phone six river tiles wide by 4.5
tall (234x176px at 1280x720, room for the four scores, the round and the counts); on a phone its height is what is left above the own hand, at least 68px, its text's room, and its width six
river tiles and at least 100px. The core's side is
the centre plus eight river tiles, two gaps between the centre and the rivers (0.3 of a river tile on a phone, 0.15
off one, the top one past its rows' tile edge) and the top and bottom rivers' latest-discard gaps, so no river's latest discard stands past it, across each axis's
own side of the panel; the side rivers' wrapped fourth rows are reserved beside it, so the core is about 17.3
river tiles wide off a phone. On a desktop the notices occupy the bottom-left corner under the left river's
longest reach. The names stand at the perimeter beside the hands. The decisions stand along the own row's top, from the bottom river's start over it to the right
river. A phone's play switches stand at the left rail's
foot and a replay's moves in the right rail, so a replay's board is the live game's there too.
An opponent's concealed hand tile is the river tile; its drawn tile stands 0.15 of a river tile
apart on the top strip, and 0.35 on a side strip, where the 0.2 edge its standing back shows lies in that gap.

| Relationship | Starting point | Derived (667x375 / 750x390 notch board / 1440x900) |
|---|---|---|
| Core height / play area height | 0.6 | 0.70 / 0.70 / 0.74 |
| Centre height / core height | 0.3 | 0.37 / 0.33 / 0.34 |
| Centre width / centre height (6/4.5 off a phone; on a phone its `w` / `c`: 114/98 and 126/90) | 1.2 | 1.17 / 1.40 / 1.33 |
| River tile width / own hand tile width | at most 0.75 on a phone (own at least 4/3 of river, at most a full hand and its air within the felt and, where any own tile allows it, a right rail that holds a replay's moves), 1/1.45 to 1/1.2 off it | 0.51 / 0.49 / 0.77 |
| Opponent hand tile width / river tile width | 1.0 | 1.0 / 1.0 / 1.0 |
| Opponent hand tile width / own hand tile width | at most 0.75 on a phone (own at least 4/3 of river, at most a full hand and its air within the felt and, where any own tile allows it, a right rail that holds a replay's moves), 1/1.45 to 1/1.2 off it | 0.51 / 0.49 / 0.77 |
| Own hand tile width / play area width | 0.05 | 0.055 / 0.057 / 0.046 |
| Own hand tile height / play area height | 0.15 | 0.132 / 0.147 / 0.098 |
| Gap between a river and the centre, in river tiles | 0.3 | 0.32 / 0.29 / 0.16 (0.15, rounded; the top river 0.74 / 0.71 / 0.56, past its rows' tile edge, a phone's taken from its centre's height, down to 1px under its least, only where the decisions' band keeps its place, never from a tile) |
| Gap between neighbouring rivers, in river tiles | 0.3 | 0.32 / 0.29 / 0.16 (0.15, rounded) |

A starting point is never a gate threshold. A derived value may become one, with a tolerance,
only where it protects the approved layout from a regression a player would notice. The river tile and the gaps are
whole pixels, so a gate's tolerance takes a pixel of rounding past its share, and on a phone a river tile at the ratio
of an own tile up to 2px larger (`PHONE_OWN_GIVEN_FOR_RIVER`, the own tile the joint solve gave for it).

Every opponent hand and meld stands at exactly the river tile. Decision off a phone: every other hand and river reads at one size, and the own hand
at 1.2 to 1.45 of it (1.3 or more wherever the width allows), because the own row stands
between the side strips and a wider row widens the felt between them and the rivers; the own melds, at 1 river
tile, stand at 0.69 of the own tile at the cap. A phone keeps a larger own tile, which touch needs, solved
together with its river tile from the box, the own tile as large as a full hand and its air within the felt, the
side strips' lines and a replay's moves in the right rail allow above its 36x48 floor: 1.95 river tiles at the floor, 2.05 at
the notch phone, 2.22 at 932x430. A decision control's tiles stay inside
its row.

The starting points do not fit together at the 667x375 floor. The rule resolves it by the joint
solve: the core takes the height the own row leaves it, the controls standing in the bars and over the bottom
river rather than in a row of their own;
the two tiles are the largest pair the box holds above the own tile's 36x48 floor; and the centre's
share grows, its text following the centre down, so the round, the wall count and four winds with
their scores stay readable at the floor. At the floor this gives a core of 0.70 of the height, a
centre of 0.37 of the core (114 wide by 98px tall) and 19 and 37px tiles.

## States

- **The anchor**: the reference scenario *East 2, turn 10*. Every seat with 8 to 12 discards, one
  seat with a meld, one opponent in riichi, ordinary names, one AI player. Three checkpoints that
  cannot share a screenshot: the own turn with a drawn tile; a call offer on an opponent's discard
  with its countdown; the own riichi declaration (the toggle on, the declaring discards marked).
  Every visual review opens these.
- **The dense gates**: a twenty-discard river at every seat orientation; four melds a seat with every
  kan kind and every feeder position; five dora indicators; long names and away seats; a call at
  every seat; a triple ron's callouts; several offers at once, a chi with a choice; a turn in its
  bank; the dense round results (pao, nagashi mangan, double ron, a yakuman); the three switches
  on beside furiten at the floor viewport. They must stay
  legible, in order and owned; they are not what the board is designed around.
- **The sparse and the interrupted**: the first turn of a hand with its kyuushu offer; a
  first-turn win; a declared kan in its chankan window; a long notice; reconnecting; a lost seat;
  an AI standing in and the human returning; faces that did not load; an ended session.
- **The rest**: the seating over the first deal (its start confirm owed and sent) and at the game's end, the round
  results, the leave question, a long notice opened in its sheet, the rotate panel during an open decision, the
  replay controls and its loading, incomplete and damaged states.

## Viewports

Support tiers. Decision: the primary sizes are desktops at least 1100px wide, phones from 667x375 in
landscape; look trade-offs are decided for them. A narrower desktop window
(below about 1100px wide: 800x600, a laptop's split-screen half, a small browser window) is
best-effort: the geometry keeps it free of overlaps and every control reachable, but it gets no
tuning of its own; a bot's name may shorten in its badge there; its column is bound by the width and its bars
stand at their floor, the notices at their least text, the switches as letter chips and the cog in the board's
corner.

The reference is drawn, and every review opens, the same three: the 667x375 floor (iPhone SE), an
iPhone 13 in landscape with a notch's safe area (844x390 with side insets of 47 and 47; its 21px
bottom inset is ignored on a phone board), and 1440x900. The gate's automated matrix is its own, apart from these reference viewports. It selects
representative worst cases across the floor, 1440x900 and 2560x1440 (a large desktop, the chrome
a step up). Each further page/viewport combination exercises a distinct layout path or a denser
form not already covered. Other states run once where they bind, or are omitted when a kept case
covers the same elements and layout path in a harsher form. Its further viewports: the notch
phone, an iPhone 13 upright (the rotate panels),
1366x657 (a laptop's window, the shortest primary desktop, its decisions at the control floor in the narrowest
band), 800x600 (a narrow desktop, a phone's chrome on a desktop's geometry, its decisions over river tiles),
1280x720 and 1440x770 (just over the 760px from which the chrome grows), 700x540 and 900x600 (small windows, a
panel against the board's width), 1024x510 (a short tablet, wide but under a phone's height) and
680x375 and 700x375 (wider phones at the floor's height), an iPhone 11 full screen with its bars
collapsed (896x414 with side insets of 44, its 21px bottom inset ignored, so the board is 808x414),
and the phones as their browsers box the board with their bars shown, since every phone size above is a display and a browser's bars take a
third of its height in landscape until the swipe the board asks for collapses them: an iPhone 11 in
iOS 26 Safari (896x275 with 44px side insets, measured) and a Galaxy A25 in Android Chrome (891x331,
estimated from its toolbar and status bar). There the board lays out whole and tappable at the
own tile and river tile the phone solve gives (the river at the face floor or more where it fits: the A25's box gives 17px, the iPhone's 13px), and the box the collapsed bars leave is a display size above. The floor
display's Safari box (667x236) is pinned by the geometry's tests alone. The first release that reached
these boxes drew a 2px river tile. The composition is identical on all the landscape ones.

## Review checklist

A review opens each anchor checkpoint at the three viewports and answers, in writing:

1. Can a player see the four zones and tell every tile's owner at a glance?
2. Is the player's next task the most prominent thing on screen, and the table still scannable?
3. Is each seat's identity in the place the reference fixed for it, beside the same hand in every checkpoint, including open offers?
4. Do the rivers read as six-wide rows with space around each river and no two rivers touching?
5. Is there one strong cue for the seat in turn, is the latest discard found at a glance (apart while a call on it
   is decided, in line otherwise), and are
   the available actions ranked as above, with the two-step call's way back visible?
6. Are the decisions one cluster along the own row's top, the pass at its right end, the timer right of the
   pass over the drawn tile, the time being spent the large number, in one row where the width holds it, clear of every opponent's tile but a phone's right concealed hand's foot, the own hand, the
   centre, the toasts and a phone's left bar, and drawn plainly on top of the own river's tiles under them?
7. Does the table read as one column, each side hand close to its river with no wide empty felt between
   them, and do the side bars hold only the controls and notices, never a tile?
8. Is every face readable, the riichi hand included, and is nothing clipped, hidden or overflowing?
9. Compared with the current board, is any information or interaction lost?
10. Are the play switches and the furiten mark read as on, off or absent at a glance, apart from
    the decisions and never mistaken for one?

A review that only reports "no check failed" has not reviewed. A review compares with this
document's composition for coherence and with the current board for regressions; a review of a
fix also inspects before and after, since a passing check cannot confirm that a visual problem
is gone.

## Automated checks and human judgement

The automated visual checks protect the measurable floor: no required information or control hidden,
clipped or overflowing (concealed faces, content that legitimately scrolls or sits behind a modal,
and a notice shown in whole lines with a "Show all" that opens the complete message are not
failures; neither is a river of 21 or more discards running under other elements, which no check builds, nor a desktop's
decisions over the own river), tap targets (40x40 for a button, a badge and a play switch, which
are controls; an own tile keeps the 32x42 floor on a phone, a safety limit; a desktop's own tile
follows the derived values and has no separate floor), readable faces and text sizes, text and marks
at a contrast of at least 4.5:1 against what they sit on (a held-back face included: it is greyed,
never darkened), no state told by colour alone (a switch's on state included; tile identity aside: a
red five is red and carries its own extra dot, which must stay visible at river scale), safe areas
respected, the rotate panel in a narrow portrait viewport, and, at the reference viewports, two
derived proportions held within a tolerance, the river tile over the own tile and each river's gap
from the centre, with neighbouring rivers no closer than that gap (a sparse river stands farther
from its neighbour); the opponent's hand at the river tile holds everywhere, and the other derived
values are review's, not the check's. Every size is measured as drawn, since the table is shown as laid: a face
keeps its floor as foreshortened (a quarter pixel of rounding), the rivers keep their 3px least to each other and to
the centre with each tile's edge drawn under it, and a badge's pill keeps 4px off every tile on the table. Clarity,
hierarchy and coherence are judged by the checklist
above. A visual failure that can be measured may earn a check; a judgement must not be turned into
an arbitrary pixel rule.
