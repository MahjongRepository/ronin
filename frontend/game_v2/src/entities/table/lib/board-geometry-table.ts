import { LYING_BODY, RIVER_ROWS, RIVER_ROW_SIZE, STANDING_OVERHANG } from "@/entities/tile";

import {
    CORE_TILES,
    DESKTOP_CENTRE_TILES,
    DESKTOP_RIVER_GAP_SHARE,
    FACE_FLOOR,
    LATEST_DISCARD_GAP,
    LATEST_GAP_RIVER_TILE,
    LYING_X_SHARE,
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    MELD_GAP_TIGHT,
    MELD_UNITS,
    PHONE_LATEST_GAP_MIN,
    RESERVED_MELD_UNITS,
    RIVER_CORNER_CLEAR,
    RIVER_GAP_SHARE,
    ROWS_BEFORE_RUN_ON,
    RUN_ON_REACH_TILES,
    SIDE_EDGE_SHARE,
    SIDE_LANE_GAP,
    SIDE_REACH_TILES,
    STACKED_DEPTH,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    WRAP_LAST_ROW_TILES,
} from "./board-constants";
import { type BoardRect, type BoardShell, type ShellRoom } from "./board-geometry-frame";
import { type SideStripRoom, type StripSeat, drawnGap, handLength } from "./strip-layout";

/** The switches step in this far past an opponent's tile height (px). */
const STEP_IN_GAP = 6;

/** An opponent's full hand's tiles. */
const HAND_TILES = 14;

/**
 * The latest discard's reserve along the light off a phone (px): the gap and a tile edge, deeper than the painted lip
 * (`latestLip`) its move clears where it borders an earlier body, the rest kept as margin.
 */
function latestDropGap(rw: number): number {
    return LATEST_DISCARD_GAP + Math.round(TILE_EDGE_SHARE * rw);
}

/** A lying river tile's painted edge past its slot (px), which the latest discard clears where it borders a body. */
function latestLip(rw: number): number {
    return Math.round(LYING_BODY.edge * rw);
}

/** A phone's latest discard's gap from its neighbours (px): the desktop gap scaled to its river tile. */
function phoneLatestGap(rw: number): number {
    return Math.max(
        PHONE_LATEST_GAP_MIN,
        Math.round((LATEST_DISCARD_GAP * rw) / LATEST_GAP_RIVER_TILE),
    );
}

/**
 * A phone's reserve for its latest discard's longest move off its slot (px): its gap and the lip it clears, never under
 * the desktop gap, which a small phone's river already spares.
 */
function phoneLatestDrop(rw: number): number {
    return Math.max(LATEST_DISCARD_GAP, phoneLatestGap(rw) + latestLip(rw));
}

/** An opponent's full hand along its line. */
function fullReach(rw: number, seat: StripSeat): number {
    return handLength({ drawn: true, rw, seat, tiles: HAND_TILES });
}

/** The counts of melds a side strip reserves a line for, at the meld face floor. */
const RESERVED_MELDS = [1, 2, 3, 4] as const;

/** The open melds a phone's right strip always holds on its line: a seat's ordinary three pons. */
const ORDINARY_PONS = 3;

/**
 * A side hand with `count` open melds `units` long at the face floor beside its remaining tiles, `gap` apart, along
 * its line (px).
 */
function meldsReach(rw: number, { count, floor, gap, share, units }: MeldsLine): number {
    return (
        handLength({
            drawn: true,
            rw,
            seat: "left",
            tiles: HAND_TILES - 3 * count,
        }) +
        count * (gap + units * share * (floor ?? FACE_FLOOR))
    );
}

interface MeldsLine {
    readonly count: number;
    readonly floor?: number;
    readonly units: number;
    readonly gap: number;
    readonly share: number;
}

function reservedMeldsReach(
    rw: number,
    count: number,
    line: Omit<MeldsLine, "count" | "gap" | "units">,
): number {
    return meldsReach(rw, {
        ...line,
        count,
        gap: riverGap(rw) + MELD_GAP_EXTRA,
        units: RESERVED_MELD_UNITS,
    });
}

function ponsReach(rw: number, floor?: number): number {
    return meldsReach(rw, {
        count: ORDINARY_PONS,
        floor,
        gap: riverGap(rw) + MELD_GAP_EXTRA,
        share: LYING_Y_SHARE,
        units: MELD_UNITS,
    });
}

/**
 * A phone's side lanes stand above its own row where their lines hold this many reserved melds at the face floor, their gaps
 * closed to the tightest, reaching at most into the own row's clearance; a rarer fourth lies on past the line.
 */
const PHONE_LINE_MELDS = 3;

function tightMeldsReach(rw: number, floor?: number): number {
    return meldsReach(rw, {
        count: PHONE_LINE_MELDS,
        floor,
        gap: MELD_GAP_TIGHT,
        share: LYING_Y_SHARE,
        units: RESERVED_MELD_UNITS,
    });
}

/** A side strip reserves one line for four melds at the meld face floor. */
function sideStripReach(rw: number, floor?: number): number {
    return meldsLineReach(rw, { floor, share: LYING_Y_SHARE });
}

function meldsLineReach(rw: number, line: Omit<MeldsLine, "count" | "gap" | "units">): number {
    return Math.max(
        fullReach(rw, "left"),
        ...RESERVED_MELDS.map((count) => reservedMeldsReach(rw, count, line)),
    );
}

/**
 * A phone's side strip reserves its full concealed hand and as much of a four-meld line at the face floor as `room` holds
 * (a browser's bars leave a box too short for all of it): the melds of a rarer denser seat lie on past the line
 * (`stripLayout`'s overflow), never shrinking the river tile for them.
 */
function phoneSideReach(rw: number, room: number, floor?: number): number {
    return Math.max(fullReach(rw, "left"), Math.min(sideStripReach(rw, floor), room));
}

/**
 * Where a side strip's line ends: `clear` above the own row and the rise its melds take (a desktop's left strip
 * `STRIP_ROOM_GAP`, a phone's both `phoneRowTop`'s).
 */
function sideLineEnd(handTop: number, ownMeldRise: number, clear: number): number {
    return handTop - ownMeldRise - clear;
}

/**
 * Where a phone's side strips' lines end above its own row, which runs on under their lanes: `STRIP_CONTROL_CLEAR` past
 * the edge their last tile shows below its slot, so neither strip's foot nor the left one's drawn tile or far meld
 * touches the own hand.
 */
function phoneRowTop(at: Readonly<Record<"handTop" | "ownMeldRise" | "rw", number>>): number {
    return sideLineEnd(
        at.handTop,
        at.ownMeldRise,
        STRIP_CONTROL_CLEAR + Math.ceil(SIDE_EDGE_SHARE * at.rw),
    );
}

/** A side strip's lane at the table column's edge: its stacked depth and a clearance. */
function sideLane(rw: number): number {
    return STACKED_DEPTH * rw + SIDE_LANE_GAP;
}

/** A side river's reach from the centre: the gap, its rows and the latest discard's gap (px). */
function sideRiverReach(rw: number, gap: number): number {
    return gap + (SIDE_REACH_TILES / 2) * rw + LATEST_DISCARD_GAP;
}

/** The gap between the centre and a river, a whole pixel. */
function riverGap(rw: number): number {
    return Math.round(RIVER_GAP_SHARE * rw);
}

/** A desktop's gap between the centre and a river, a whole pixel. */
function desktopRiverGap(rw: number): number {
    return Math.round(DESKTOP_RIVER_GAP_SHARE * rw);
}

function rightRiverLift(rw: number, gap: number): number {
    return Math.max(0, Math.round(TILE_EDGE_SHARE * rw) - gap + RIVER_CORNER_CLEAR);
}

/** A top or bottom river's reach from the centre at its capacity: the gap and its rows. */
function riverRows(rw: number, gap: number): number {
    return gap + (CORE_TILES / 2 - RIVER_GAP_SHARE) * rw;
}

const COMPASS_SLOT_PADDING = 3;
const COMPASS_DORA_GAP = 6;
const COMPASS_DORA_SCALE = 0.9;
const COMPASS_HEIGHT_FLOOR = 48;

/** A compass with its dora in it stands every river this much farther out (px), a top or bottom one less a wide gap's trim. */
const COMPASS_RIVER_EXTRA = 2;
const COMPASS_RIVER_TRIM_FROM = 5;

function compassRiverTrim(gap: number): number {
    return Math.min(COMPASS_RIVER_EXTRA, Math.max(0, gap - COMPASS_RIVER_TRIM_FROM));
}

/** How far a compass with its dora in it may raise the top river over its reserve's place (px). */
function compassRiverRise(at: (name: string) => number): number {
    return Math.max(0, at("compass-river-extra") - at("compass-river-trim") - at("compass-inset"));
}

/**
 * The core's lengths: the centre (`cx`/`cy` its middle, `c`/`h` its height and half, `w`/`hx` its width and half), the
 * river tile, the gaps between the centre and the rivers (the top one's `g-top`), and the rivers' reserved reach, a
 * row's sideways riichi tile and the latest discard's gap counted: a side river's fourth row, a top or bottom river's
 * third row run on to eight tiles, and the top river's third row's centre-facing edge, which no gap moves toward the
 * centre; the latest discard's gaps; and how far the right river stands above the centre's foot (`rightLift`), so its
 * first tile's edge keeps off a bottom row a sideways tile runs past the centre's corner.
 */
function coreLengths(
    {
        cx,
        cy,
        height,
        rw,
        width,
    }: Readonly<Record<"cx" | "cy" | "height" | "rw" | "width", number>>,
    {
        drop,
        gap,
        latestGap,
        rightLift,
        topGap,
    }: Readonly<Record<"drop" | "gap" | "latestGap" | "rightLift" | "topGap", number>>,
): [string, number][] {
    const slotWidth = width / RIVER_ROW_SIZE;
    const slotHeight = slotWidth * (TILE_ASPECT * LYING_Y_SHARE + LYING_BODY.edge);
    const panelRoom = height - slotHeight - COMPASS_SLOT_PADDING;
    const panelHeight = Math.max(COMPASS_HEIGHT_FLOOR, panelRoom);
    const indicatorRow = slotHeight * COMPASS_DORA_SCALE + COMPASS_DORA_GAP;
    const compassMid = cy + (gap - topGap + rw * LYING_BODY.edge) / 2;
    const hx = width / 2;
    const sideReach = (SIDE_REACH_TILES / 2) * rw + latestGap;
    const runOnReach = RUN_ON_REACH_TILES * rw + latestGap;
    return [
        ["c", height],
        ["compass-dora-width", slotWidth * COMPASS_DORA_SCALE],
        ["compass-dora-row", indicatorRow],
        ["compass-inset", (panelRoom - panelHeight) / 2],
        ["compass-panel-height", panelHeight],
        ["compass-river-extra", COMPASS_RIVER_EXTRA],
        ["compass-river-trim", compassRiverTrim(gap)],
        ["compass-top", compassMid - (indicatorRow + panelHeight) / 2],
        ["cx", cx],
        ["cy", cy],
        ["g", gap],
        ["g-top", topGap],
        ["h", height / 2],
        ["hx", hx],
        ["latest-discard-gap", latestGap],
        ["latest-drop-gap", drop],
        ["latest-lip", latestLip(rw)],
        ["reach-bottom-right", cx - hx + runOnReach],
        ["reach-left", cx - hx - gap - (SIDE_REACH_TILES / 2) * rw - latestGap],
        ["reach-right", cx + hx + gap + sideReach],
        ["reach-top-left", cx + hx - runOnReach],
        ["reach-top-row3", cy - height / 2 - topGap - ROWS_BEFORE_RUN_ON * rw],
        ["rh", rw * TILE_ASPECT],
        ["river-across", RIVER_ROWS["run-on"] * rw * TILE_ASPECT * LYING_Y_SHARE],
        ["river-along", RIVER_ROW_SIZE * rw * LYING_X_SHARE],
        ["river-right-lift", rightLift],
        ["rw", rw],
        ["side-river-across", RIVER_ROWS["run-on"] * rw * TILE_ASPECT * LYING_X_SHARE],
        ["side-river-along", RIVER_ROW_SIZE * rw * LYING_Y_SHARE],
        ["w", width],
    ];
}

/**
 * The left river's longest reach under the centre's middle: a row of `tiles` from the centre's top, its last a sideways
 * riichi tile, the latest discard's gap and a tile's edge (px); a full row unless told.
 */
function leftRiverReach(rw: number, drop: number, tiles: number = RIVER_ROW_SIZE): number {
    return (
        -(DESKTOP_CENTRE_TILES / 2) * rw +
        (tiles - 1) * LYING_Y_SHARE * rw +
        rw * TILE_ASPECT * LYING_Y_SHARE +
        drop +
        TILE_EDGE_SHARE * rw
    );
}

/** How far under the centre's middle the left river's wrapped last row reaches, its reserved discards one sideways (px). */
function leftWrapReach(rw: number, drop: number): number {
    return leftRiverReach(rw, drop, WRAP_LAST_ROW_TILES);
}

/** The own row at an own tile: its top, its tile's height, its melds' tile and the rise two of them take over the hand. */
type OwnRow = Readonly<
    Record<"handTop" | "oh" | "ownMeldLift" | "ownMeldRise" | "ownMeldTile", number>
>;

/** How far the own hand's standing body runs past its box, in whole pixels. */
function handFoot(ow: number): number {
    return Math.floor(ow * STANDING_OVERHANG);
}

/**
 * The own row at an own tile (px): its top on the board's bottom less the tile and its edge or the `margin`, whichever
 * is deeper (a desktop keeps none, a phone its margin), its melds at `ownMeldTile`.
 */
function ownRow({
    height,
    margin,
    meldsLiftedOverFoot = false,
    ow,
    ownMeldTile,
}: Readonly<Record<"height" | "margin" | "ow" | "ownMeldTile", number>> & {
    readonly meldsLiftedOverFoot?: boolean;
}): OwnRow {
    const oh = ow * TILE_ASPECT;
    const meldsEdge = ownMeldTile * TILE_EDGE_SHARE;
    const foot = Math.max(margin, handFoot(ow), meldsLiftedOverFoot ? 0 : meldsEdge);
    const ownMeldLift = Math.max(0, Math.ceil(meldsEdge - foot));
    return {
        handTop: height - foot - oh,
        oh,
        ownMeldLift,
        ownMeldRise: Math.max(0, STACKED_DEPTH * LYING_Y_SHARE * ownMeldTile + ownMeldLift - oh),
        ownMeldTile,
    };
}

/** Where the river's rows meet the board, from the tile slice's shape. */
const ROW_BEFORE_SIDEWAYS = RIVER_ROW_SIZE - 1;

/** Clearance at a strip's outer-line limit (px). */
const STRIP_ROOM_GAP = 8;

/** Clearance around the switches' and own row's reserved footprints (px). */
const STRIP_CONTROL_CLEAR = 4;

/**
 * Where an opponent's side strips stand, by their family's places (px): the left line from `leftStart` down to
 * `leftEnd`, its melds kept off the own row from `lineClear` past that end down to the board's foot; the right one from
 * its origin `rightEnd` up to `rightStart`.
 */
interface StripPlaces {
    readonly leftStart: number;
    readonly leftEnd: number;
    readonly rightStart: number;
    readonly rightEnd: number;
    readonly lineClear: number;
    readonly ownStart: number;
    readonly topEnd: number;
    readonly topStart?: number;
    /** How far past their lines the side strips' melds may lie, their hands kept centred on them. */
    readonly meldsPast?: number;
    readonly sideFelt?: number;
}

function sideRoom(
    handLine: number,
    meldsPast: number,
    obstacles: SideStripRoom["obstacles"],
): SideStripRoom {
    const line = handLine + meldsPast;
    return { deepLine: line, handLine, line, obstacles };
}

/** The length four melds take beside a side hand's last two tiles at the river tile, `felt` shown at every gap (px). */
function fourMeldsLine(rw: number, felt: number): number {
    const melds = 4 * MELD_UNITS * LYING_Y_SHARE + 3 * LYING_BODY.edge + SIDE_EDGE_SHARE;
    return handLength({ drawn: true, rw, seat: "left", tiles: 2 }) + melds * rw + 4 * felt;
}

/**
 * The opponents' strips: each one's area sized to its turned footprint (a side strip's deepest reach along its full
 * hand's room, the top one's stacked depth along its line), and the rooms their melds are laid out in.
 */
function opponentStrips(
    { at, frame }: ShellRoom,
    places: StripPlaces,
): Pick<BoardShell, "strips"> & {
    readonly areas: Record<`strip-${StripSeat}`, BoardRect>;
} {
    const m = at("m");
    const rw = at("rw");
    const colLeft = at("col-left");
    const colRight = at("col-right");
    const lane = sideLane(rw);
    const { leftEnd, leftStart, meldsPast = 0, rightEnd, rightStart } = places;
    const leftLine = leftEnd - leftStart;
    const rightLine = rightEnd - rightStart;
    const top = topLine(at, places.topEnd, places.topStart);
    const pastLine = {
        depth: places.ownStart - colLeft - STEP_IN_GAP,
        from: leftEnd + places.lineClear - leftStart,
        to: frame.box.height - leftStart,
    };
    return {
        areas: {
            "strip-left": {
                bottom: leftEnd,
                left: colLeft,
                right: colLeft + lane,
                top: leftStart,
            },
            "strip-right": {
                bottom: rightEnd,
                left: colRight - lane,
                right: colRight,
                top: rightStart,
            },
            "strip-top": {
                bottom: m + STACKED_DEPTH * LYING_Y_SHARE * rw,
                left: top.start,
                right: top.anchor,
                top: m,
            },
        },
        strips: {
            floor: frame.faceFloor,
            gap: at("g") + MELD_GAP_EXTRA,
            left: sideRoom(leftLine, meldsPast, [pastLine]),
            right: sideRoom(rightLine, meldsPast, []),
            rw,
            sideFelt: places.sideFelt,
            top: {
                ...top,
                depth: at("core-top") + at("latest-drop-gap") - compassRiverRise(at) - m,
            },
        },
    };
}

/**
 * The top hand's line: its full reach centred, from past the left strip's lane, its start (the anchor) never past
 * `end` (px).
 */
function topLine(
    at: (name: string) => number,
    end: number,
    from = 0,
): Readonly<Record<"anchor" | "start", number>> {
    const reach = fullReach(at("rw"), "top");
    const start = Math.max(from, at("col-left") + sideLane(at("rw")));
    const anchor = Math.min(at("cx") + reach / 2, end);
    return { anchor: Math.max(start + reach, anchor), start };
}

function topHandEnd(at: (name: string) => number): number {
    return at("col-right") - sideLane(at("rw"));
}

/** The own row's area from `start` to `end` and the lengths it is placed by, its foreground from `lineEnd` down. */
function ownRowSlot(
    at: (name: string) => number,
    { end, lineEnd, start }: Readonly<Record<"end" | "lineEnd" | "start", number>>,
): { readonly area: BoardRect; readonly lengths: readonly [string, number][] } {
    const handTop = at("hand-top");
    return {
        area: { bottom: handTop + at("oh"), left: start, right: end, top: handTop },
        lengths: [
            ["foreground-top", lineEnd],
            ["own-row-w", end - start],
            ["own-start", start],
        ],
    };
}

/** What every family's board reads alike: an opponent's drawn tile's gaps and full reach, and a side strip's stacked depth. */
function stripFacts(rw: number): [string, number][] {
    return [
        ["dg", drawnGap(rw, "top")],
        ["side-dg", drawnGap(rw, "left")],
        ["full-reach", fullReach(rw, "left")],
        ["strip-depth", STACKED_DEPTH * rw],
    ];
}

export {
    HAND_TILES,
    ROW_BEFORE_SIDEWAYS,
    STEP_IN_GAP,
    STRIP_CONTROL_CLEAR,
    STRIP_ROOM_GAP,
    coreLengths,
    desktopRiverGap,
    fourMeldsLine,
    fullReach,
    meldsLineReach,
    latestDropGap,
    leftRiverReach,
    leftWrapReach,
    opponentStrips,
    ownRow,
    ownRowSlot,
    phoneLatestDrop,
    phoneLatestGap,
    phoneRowTop,
    phoneSideReach,
    ponsReach,
    rightRiverLift,
    riverGap,
    riverRows,
    sideLane,
    sideLineEnd,
    sideRiverReach,
    sideStripReach,
    stripFacts,
    tightMeldsReach,
    topHandEnd,
};
