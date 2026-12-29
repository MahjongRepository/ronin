# Board layout

How the board's stylesheets (`game-board/`, the partials beside it) meet `docs/game-client-look.md` ("the spec"
below).

- **TS decides, CSS maps.** `.game-board` is a size container named `game-board`; `sizeBoard`
  (`entities/table/ui/board-geometry-directive.ts`) measures that box, never the viewport, so a page that gives the
  board a box decides its size. `boardGeometry` returns every size, place and branch; the directive writes them as
  `--geo-<name>` px and `data-board-*` attributes, and `game-board/_grid.scss` maps the lengths the styles read. A
  fact both sides need is TS's, emitted as a length, and a new chrome length comes from the geometry, never a
  per-tier literal. Only what a container query needs stays Sass, along with the page's 10px gutter, which the page
  holds before the board is measured.
- **An open decision's lengths (`--geo-call-*`) stand on `.board-actions`, not on the board.** They change each time a
  decision opens or closes, and a custom property written on the board or its surface restyles every tile under it.
- **No `:has()` rule ends in a bare `svg`.** A change its `:has()` watches makes Chrome recheck every svg on the board,
  each tile's included, so such a rule names a class or does without `:has()`.
- **Branches read the emitted attributes** (family, chrome, switch form, a desktop's arrangement, a replay's
  controls' form) through `game-board/_queries.scss`'s mixins, never a CSS query of the board's box, nor
  `@container style()`, which Safari 16.4 lacks; container queries serve only content-responsive rules.
  A nested rule takes the attribute inside `:where()` on its board compound, or behind `:where(.game-board)` where
  it names none, so a branch keeps its rule's specificity ((0,2,0) for the mapped lengths) and place.
  `_queries.scss` emits no CSS, so a lazy chunk's stylesheet (the replay's) can use it: a top-level block names the
  board itself.
- **A choice between placements is made in TS**, never with a length switch (`clamp(0px, x * 1000, 1px)` as a 0/1
  boolean) or a `9999px` sentinel. The only layout measurements are the geometry directive's and the notices' clamp;
  motion snapshots measure existing tile positions for temporary copies, and a hand drag its row's slots for their
  temporary `translate`, and neither feeds the layout.
- **The shell is a grid from the geometry's tracks; the pinwheel is local.** A slot takes the `grid-area` the
  geometry names; its place is never a CSS formula, and what its contents read comes from the geometry too. The
  core's pinwheel, the nameplates, the counters and a replay's status over a smaller board's panel stand absolutely
  over the grid, by the geometry's lengths.
- **A width-bound desktop's table is a frame of its own.** Where the board is taller than its table needs,
  `.board-layout` stands at `--geo-table-top`, `--geo-table-h` tall, and every length, track and slot is in that
  frame; a layer that spans the whole board (the zones', the overlay's dim) adds the table's top, as the overlay's
  `--cy` does (`game-board/_grid.scss`).
- **The panel's free box is the geometry's** (`--geo-overlay-*` insets; where it stands is the spec's Panels). The
  panel's tile unit stays `--board-unit`, from that box's width and the board's height: one from `--rw` would draw a
  phone's result at 17px tiles where its box holds 32px.
- **Live decisions stand in one cluster; the bars hold the rest** (where each stands is the spec's Decisions, Notices
  and Replay). `.board-actions` reserves no table width or stack row: it stands over the own river and the plates,
  and on a phone the right seat's strip, never another seat's river, on its layer, with solid controls and
  `--action-lift`; only its controls and timer
  take the pointer, so what its empty room covers stays pressable. Nothing but live's decisions or a replay's row
  stands between the bottom river and the own row. `_replay-state.scss` places no slot.
- Lengths CSS computes are registered with `@property` (`<length>`), so each computes once to pixels; an
  unregistered chain grows with every reference until a browser drops the declaration. A bridged length is px already.
- **The table's pieces are flat.** `.board-surface`, inside `.board-table`, holds the rivers, the centre, the
  opponents' strips and the counters, each under the static transform `tableView` emits for it (one value per resize,
  never per frame; the seam is `entities/table/AGENTS.md`'s). Every piece is shown as laid, so the overlays
  (`--geo-shown-*`), motion snapshots and the checks read the boxes the browser paints, with no projection to take
  back. The surface makes no stacking context and clips nothing. Its full-board layers (the surface, the rivers, the
  strips) pass the pointer through, so the plates under them take presses; a piece that takes the pointer opts back
  in (the centre, the strips' tiles, never a strip's whole box, which reaches over the side plates).
- **The top hand stands in its own host.** The top seat's hand is not in its strip's piece but in
  `.board-strip--top-hand`, a sibling on the same grid area, stood on its foot by a flat `matrix()` (`topHandValues`
  in `table-view.ts`). It stays an unturned child of `.board-strips`, so motion snapshots read
  its tiles as their boxes.
- **One strip primitive, four seats.** An opponent's strip is a grid area the geometry sizes to its turned
  footprint, its frame turned to the seat inside by a rotation, never `writing-mode`, which leaves each tile's SVG
  unturned. A stylesheet never fits tiles to the room content leaves: the strips' meld lengths are `stripLayout`'s
  (`entities/table/AGENTS.md`), and the own row's melds take `--own-meld-w` from `ownMeldTile`, one size
  whatever the row holds.
- **A seat's Norths stand beside its melds, not among them** (`.board-norths`, `game-board/_norths.scss`): in an
  opponent's strip frame at `stripLayout`'s `--<seat>-north-*` lengths, in the own row its last item. Their count
  stands in the tile's own top left corner and turns with it. `--bw`, an opponent's hand tile, is the river tile but
  for a table that keeps places for Norths (`--geo-opponent-tile`).
- **A rack of Norths by a plate is a grid area** (`norths-<seat>`, `.board-rack`, `game-board/_north-racks.scss`), inside
  `.board-strips` but outside every `.board-strip`: its tile is `--geo-norths-tile`, and its row
  wraps at the length the geometry names (`--geo-norths-<seat>-line`), which makes the two-by-two racks.
- **One river primitive, four seats.** A river's overflow is an explicit per-seat policy (`RIVER_OVERFLOW`,
  `entities/table/ui/game-board.ts`), never a stylesheet's wrap.
- **No river stands in a turned frame**: every river's rows and slots lie along the screen's axes
  (`_tile-scaling.scss`), and its bodies need no turn back (`unturnedSlot`). Beneath a turned frame Firefox drew the
  same tile soft and pale or sharp and dark as it moved from its landing place into its row, so a pin changed colour in
  the discards: every tile under a quarter turn, an uneven one under a half turn. A strip keeps its turned frame, since
  no meld changed colour in the recorded games. A river's motion offsets are the screen's (`frameTurn` in
  `board-motion-snapshot.ts`), and a mark on a slot picks its corner per seat.
- **Places are fixed per viewport** (the spec's Fixed places). In CSS: a place beside a side strip keeps clear of the
  strip's deepest reach, never its depth as drawn.
- A round result fits its panel whole at every supported size, and its sizes never follow the shown page or, but for a
  winner's kan on a short phone (`--stacked-hand-unit`), the hand
  (the spec's Panels and Results). Its compact form (`$result-compact-height`, `game-board/_queries.scss`) and
  large type (`$result-large-height` and `$result-large-panel-width`, `_results.scss`, on the `round-result`
  container) are container queries on the board's height and the panel's width, content-responsive and not family
  branches; the panel's width is the table column's, not the board's.
- A panel sized by its content reserves its scrollbar's gutter (`scrollbar-gutter: stable`): the overlay's auto
  track takes the panel's height before a classic scrollbar narrows it, so without the gutter the scrollbar wraps a row
  (the game end's actions) the track never grew for. The round result, its width set, keeps no gutter.
- `.board-page` (`game-board/_pages.scss`) gives the board the safe area and the gutter, so the page never cuts into
  the board itself, and clips what floats past the board, so nothing can scroll the page and resize the board. A
  phone's board takes the side and top safe insets only: its bottom edge and gutter are 0 (the spec's Principles), so
  the hand sits on the screen's edge.
- **The live page and the replay let a phone browser's bars collapse** (`game-board/_pages.scss`; `index.ts`'s
  `keepPageRestedPastItsTop`). Both stand a large viewport tall (`100lvh`), the box the collapsed bars leave, so the
  board grows into the room a swipe frees. In a touch browser's tab the page rests part way down a taller scroll room
  (`--page-rest`, set by the stylesheet alone): off its top, where a browser brings the bars back, and with more room
  below than the bars are tall, since Safari snaps them back when a drag reaches the page's end with the bars half
  collapsed. The board's notice comes from the live view's `browserBars` measure, never from a stylesheet. A swipe
  down must not reload a game: `overscroll-behavior-y: none` stops it on Android Chrome; iOS reloads regardless, so
  there every downward drag is refused from its first move and a swipe down cannot bring the bars back.
- **The gutter follows the family, decided once** (the threshold is `PHONE_HEIGHT`, `board-constants.ts`): classify
  from the unguttered box less what the 10px gutter would add beyond the safe inset, never from the guttered board,
  which would flip the family at the threshold (desktop gutter, phone box, no gutter, desktop box). `.board-page`
  holds the gutter and the raw safe insets as registered lengths the directive reads in px
  (`board-geometry-directive.ts`), so the geometry classifies from the page's raw box, not the padding applied.
- **What stands unturned over the table starts on a whole CSS pixel.** WebKit on an iPhone draws a piece at its exact
  place while the board rests and at a rounded one while another tile's animation gives it a layer of its own, so a
  fractional start shakes the piece by up to a device pixel at every discard. The own row (`own-start`, its tile and
  its gaps, `own-hand.ts`) and a phone's play switches are whole in the geometry; the compass's dora strip, whose tile
  a container query sizes, rounds its tile and its place in `_dora.scss`; the replay's wall panel rounds its tile and
  gaps; the shell's lines stand on the browser's 1/64px layout unit (`shellTracks`), or each fractional track before a
  slot, rounded down, moves it off its pixel. A result's tiles keep a layer of their own (`will-change`) instead,
  since nothing resizes them; the own row cannot, because a lifted tile resizes the layer and shakes the row again.
- Every tile's box is `_tile.scss`'s base `.tile` rule; each region sets `--board-tile-w`. The own hand's standing
  body runs past its box by whole pixels the own row reserves, so on a phone its foot may be clipped by up to 1px at
  the board's bottom edge, which is accepted.
- A lying tile's box is its slot, foreshortened by the per-axis shares its component sets inline
  (`--slot-across-share`, `--slot-down-share`), never by a board custom property, so a lying tile off the board (a
  result, a decision chip, a storybook) is the board's. Its body (`entities/tile/lib/tile-body.ts`, picked by
  `tileBody`) is drawn as an `<svg>` on the slot and turned back by `--body-turn`; the edge is never part of the
  slot. A sideways tile (a called meld tile, a riichi discard) is an unturned box as long as a tile is tall: a turned
  box of a fractional size paints off its layout box, below its row's baseline.
  Under `data-uneven-tiles` a river, meld or set-aside North tile (`tile--thrown`) also takes `--laid-turn` and
  `--laid-scale` on its body and its cast shadow, never on the slot, so geometry and motion measure the same with it on.
  Neither the body's `<svg>` nor its symbols may clip (`overflow: visible`, which has to outrank Pico's
  `svg:not(:root)`): WebKit cuts a square clip on a turned tile into steps, and only the rounded outline is smoothed.
- **A face-up tile's tint is `--tile-tint`**, read by `.tile__tint`, a rectangle multiplied over the tile's body and
  face inside the one group that clips all three to the body's outline; clipped apart from the body, it leaves a light
  fringe on the tile's antialiased edge. The dora shine (`.tile__shine`) is in the same group, clipped to the face's surface and
  faded by masks toward its sides, so it never crosses the edge or ends in a line: over the ink, under the tint, and
  only while motion is on. The match tint
  follows the kinds `ui/match-tint-directive.ts` keeps in the board's `data-match`, as the deal-in tint follows
  `data-ronpai`.
- **No `:has()` looks for a tile.** Firefox re-checks such a rule at every tile a render adds or removes, before the
  render goes on: the match tint's, one per kind, took half a second of each change of viewpoint. A tile's state that
  changes another part of the board goes on the board's element as an attribute.
- **Paint order replaces masks; nothing masks a seam** (the order is the spec's, Principles). Where DOM order runs
  up the screen the components set the slots' `z-index` from the seat's turn; the orders of the rivers,
  the right strip and the top strip's melds are `_tile.scss`'s. A lying tile painted over the edge of the tile above it takes a `-joined` body (square top corners,
  no shine at its far end; `tile-body.ts`), so the seam reads as the covered tile's bevel with no notch or bright
  band. A side strip's covered back takes the body that draws no end. Such a joined or covered tile also holds the
  body it takes standing apart (`tile__apart`), hidden, shown in its place while the reflow player marks its slot
  `hand-tile--parted` and in a flight's copy; both at once would leave the covered one's contact line across the end.
  A `tile--thrown` tile under `data-uneven-tiles` shows it at rest too, since turned tiles show their corners.
  Mark only the parted slot, since marking the whole hand would draw every covered end for the slide. The covered
  back's contact line fades in over the last frames of the slide (`hand-tile--closing`), on the slide's own start
  time, and is whole as the tile lands: shown all along it crosses the open end, first shown on landing it reads as a
  snap, and changing after it as a blink. The own hand's slot that starts over the slot after it (a drawn tile
  sorting in) is marked `hand-tile--crossing` while it slides and painted over the later slots; unmarked it passes
  behind them and vanishes. A slot only closing a gap is never raised: it would paint its edge or its shadow over the
  resting tile after it. The raised own tile's shadow is cut at its right side above the foot, so it falls on the felt
  alone, never on the row, and nothing blinks as the tile lands. The left hand's tiles overlap, so there the slide's own
  `z-index` raises the slot and lets it under the next tile just before it lands; the top and right hands' paint order
  already keeps it on top.
- **Each tile casts its own shadow, and no filter covers a group of tiles.** Safari redraws a filtered element in
  software for any repaint inside it, so one `drop-shadow` over a river or the strips redrew the whole table at every
  frame of a dora's shine or a moving tile. A lying tile or a standing back casts from its `::before`, a `box-shadow`
  the size of its body (`--cast-across`, `--cast-start`: a side seat's standing back fills part of its box) turned
  back with it; a standing face casts from its `<svg>`. Abutting shadows read as one because every tile is painted
  after its neighbours to the left and above on the screen: a shadow falls to the right and down, under what is
  painted next, and its `clip-path` cuts what would reach left or up. That order is the inline `z-index`es', the
  rivers' and the melds' in `_tile.scss`; a new group of tiles needs it too. The lower left corner of a
  shadow would still touch a tile at the left that reaches lower, so a tile laid `beside` one (`TileLayout`: a side
  river's columns, a sideways or stacked tile among upright ones) cuts it. Tiles laid on one spot (a seat's Norths) cast
  once, from the first, since a new one is hidden until its flight lands. Each group isolates its paint order. A hand that takes input casts one per button,
  pulled in so it never reaches past the tile's left side. The shadows' shares of a tile's width are `_tile.scss`'s
  (`$lying-cast-*`, `$standing-cast-*`); the shadow stays short, so it never reads as more edge.
- **A replay's tsumogiri shade is `.tile__shade`**, a black rectangle over the body, the face and any tint, for the
  same reason not a `brightness` filter.
- **Motion moves `translate`, and a flight also `scale`.** Flying tiles are shadowless solid copies of their
  destination, its body, size and turn set once on the image (`--motion-*`), upright on the screen; only their
  `translate` and their `scale`, about the tile's centre, animate. Native
  reflow stays inside its original group; a hand slot's reflow animates `translate`, never `transform`, because the
  own hand's lifts use `transform`, and no `z-index` or `filter`; reveal backs stay inside the native hand slots,
  absolutely placed over the hidden faces.
- **Layers come from one scale.** A board `z-index` is a `$layers` name (`game-board/_queries.scss`), not a literal.
  Two kinds of literal ordinal stay, each inside its own group and never meeting a layer: a tile group's paint order,
  counted from the seat's turn (the slots' inline `z-index`, the rivers, the right strip's areas and melds, the top strip's melds,
  the crossing slot),
  and the round result's dora stack over its neighbouring cells (`_results.scss`).
  The scale follows the spec's tiers (Three tiers): the plates take `furniture` and stand first in
  `.board-table`, so every tile area after them, positioned, paints over them. Never raise a furniture or table
  element's layer to keep it in view. The sticker card and a replay's waits rows take `stickers`, never `furniture`;
  the tile counts panel takes `controls` and stands before `.board-actions` so the decisions paint over it.
  `.game-board` isolates its layers from the page's. `.board-layout` and `.board-table` form no stacking context, so
  the notices and a replay's controls stand over the overlay's dim by their layers in the board's own context; an
  `isolation`, `transform`, `filter`, `opacity` or `z-index` on either would drop them under it. A callout stands
  over every layer but what the player opens (`open`, `sheet`) and the page's, the panel and notices included. Its
  entrance grows up to its resting size, never past it, since where a first-row riichi's chip fits between its tile and
  the own hand, the common chip height (`calloutChip`) may take all that room.
