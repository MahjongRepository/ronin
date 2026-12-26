import {
    LYING_BODY,
    RIVER_ROWS,
    RIVER_ROW_SIZE,
    STANDING_BACK_EDGE_SHARE,
    UPRIGHT_BACK_EDGE,
} from "@/entities/tile";

/** A tile's height to its width. */
const TILE_ASPECT = 4 / 3;

const LYING_X_SHARE = 1;
const LYING_Y_SHARE = LYING_BODY.topShare;

/** How deep a laid meld stands, in its tiles' widths: a kan's stack two tiles, any other meld a tile's height. */
const STACKED_DEPTH = 2;
const UPRIGHT_DEPTH = TILE_ASPECT;

/** How long a sideways or stacked meld tile lies, in tile widths: as long as a tile is tall. */
const SIDEWAYS_UNITS = TILE_ASPECT;

/** Every laid meld's length, in its tiles' widths: two upright tiles and a sideways one, a kan's fourth stacked. */
const MELD_UNITS = 2 + SIDEWAYS_UNITS;

/** The length a line reserves for each meld, in its tiles' widths: a tile of air past any meld laid. */
const RESERVED_MELD_UNITS = MELD_UNITS + 1;

/** A full own hand's width in own tiles: fourteen tiles, the drawn tile's gap and the hairlines between them. */
const FULL_HAND = 14.6;

/** An own meld's tile to the river tile. */
const OWN_MELD_SCALE = 1;

/** The gap between the centre and a river, in river tiles. */
const RIVER_GAP_SHARE = 0.3;

/** How far the geometry reserves a tile's edge below its box, in shares of its width: deeper than the drawn edge. */
const TILE_EDGE_SHARE = 0.39;

/** How far the top hand's standing backs reach below their boxes, in shares of their width: their edge and rise. */
const TOP_HAND_EDGE_SHARE = UPRIGHT_BACK_EDGE;
const TOP_HAND_BACK_EDGE_SHARE = STANDING_BACK_EDGE_SHARE;

/** No meld face goes under this width (px). */
const FACE_FLOOR = 13;

/** The least gap between a seat's melds, where their line does not hold them at the face floor otherwise (px). */
const MELD_GAP_TIGHT = 2;

/** A tile's width in hairlines, an opponent's drawn tile's gap in river tiles, and a side lane's clearance (px). */
const TILE_UNITS = 60;
const OPPONENT_DRAWN_GAP = 0.15;
const SIDE_LANE_GAP = 4;

/** An own hand's drawn tile's gap, and its melds' lead past it, in own tiles, before `own-hand.ts` makes it whole pixels. */
const OWN_DRAWN_GAP = 0.35;

/** The gap between a strip's melds past the river gap (px). */
const MELD_GAP_EXTRA = 2;

/**
 * The deeper of the edges a side strip's tile shows past its slot toward the screen's bottom, in its widths: a revealed
 * hand's lying face, a concealed one's standing back.
 */
const SIDE_EDGE_SHARE = Math.max(LYING_BODY.edge, STANDING_BACK_EDGE_SHARE);

/** A side strip's drawn gap runs along the light, so it adds the edge it shows and keeps the top strip's clear table. */
const SIDE_DRAWN_GAP = OPPONENT_DRAWN_GAP + SIDE_EDGE_SHARE;

/** The core's height past the centre, in river tiles: a gap and a top or bottom river's rows on each side. */
const CORE_TILES = 2 * (RIVER_GAP_SHARE + RIVER_ROWS["run-on"] * TILE_ASPECT * LYING_Y_SHARE);

/** What the side rivers' rows take of the board's width beside the centre, in river tiles. */
const SIDE_REACH_TILES = 2 * RIVER_ROWS.wrap * TILE_ASPECT;

/** A top or bottom river reserves twenty discards: two rows of six and a third of eight, one sideways. */
const RESERVED_THIRD_ROW = 8;
const ROWS_BEFORE_RUN_ON = (RIVER_ROWS["run-on"] - 1) * TILE_ASPECT * LYING_Y_SHARE;
const RUN_ON_REACH_TILES = RESERVED_THIRD_ROW - 1 + TILE_ASPECT;

/** A side river's wrapped last row reserves what those twenty discards leave past its full rows. */
const WRAP_LAST_ROW_TILES = RESERVED_THIRD_ROW - RIVER_ROW_SIZE;

/** The latest discard's gap from the tile before it and the row above (px), across the light; along it, the geometry
 * adds the tile edge that falls into it. */
const LATEST_DISCARD_GAP = 7;

/** A phone's latest discard keeps the desktop gap's share of this river tile (px), never under two pixels. */
const LATEST_GAP_RIVER_TILE = 50;
const PHONE_LATEST_GAP_MIN = 2;

/** Off a phone the right river's first tile's edge keeps this far above a bottom row run past the centre's corner (px). */
const RIVER_CORNER_CLEAR = 3;

/** A landscape board under this height is a phone's (px). */
const PHONE_HEIGHT = 520;

/** A desktop board's chrome grows past the regular record only from this height (px). */
const REGULAR_CHROME_HEIGHT = 760;

/** A phone's table column, which the opponents' side strips stand at the edges of, is at least this many river tiles wide. */
const TABLE_COLUMN_TILES = 25;

/** The least bar beside the table column on each side (px). */
const BAR_MIN = 96;

/** The page's gutter around every board but a phone's (px). */
const PAGE_GUTTER = 10;

/** Chrome is small on a board narrower than this or a phone's height (px). */
const SMALL_CHROME_WIDTH = 1100;

/** Chrome is large on a board at least this wide and tall (px). */
const LARGE_CHROME_WIDTH = 2000;
const LARGE_CHROME_HEIGHT = 1200;

type ChromeTier = "small" | "regular" | "large";

/**
 * A board's chrome px: the decisions' least control, the switches' chip size, the replay's controls,
 * the opponents' badges and the decisions' least widths.
 */
interface TierChrome {
    readonly controlH: number;
    readonly switchH: number;
    readonly movesH: number;
    readonly replayGap: number;
    /** A plate's one-line pill, every seat's alike. */
    readonly pillH: number;
    readonly actionMinW: number;
    /** The board's and its badges' text size. */
    readonly text: number;
    /** The turn cue's bar under a badge's pill. */
    readonly cueW: number;
    /** The play switches' letter size. */
    readonly switchText: number;
    /** A call's word's cap on the river tile height that sets its size. */
    readonly calloutCap: number;
}

const REGULAR_CHROME: TierChrome = {
    actionMinW: 96,
    calloutCap: 40,
    controlH: 48,
    cueW: 3,
    movesH: 52,
    pillH: 30,
    replayGap: 6,
    switchH: 40,
    switchText: 22,
    text: 17,
};

const TIER_CHROME: Readonly<Record<ChromeTier, TierChrome>> = {
    large: {
        ...REGULAR_CHROME,
        calloutCap: 56,
        cueW: 4,
        movesH: 60,
        pillH: 42,
        replayGap: 8,
        switchH: 44,
        switchText: 24,
        text: 24,
    },
    regular: REGULAR_CHROME,
    small: {
        ...REGULAR_CHROME,
        actionMinW: 64,
        calloutCap: 20,
        movesH: 40,
        pillH: 24,
        replayGap: 4,
        switchH: 44,
        switchText: 17,
        text: 12,
    },
};

/** The page's cog: its side, a share of the river tile within a floor and cap. */
const MENU_RIVER_SHARE = 56 / 60;
const MENU_MIN = 40;
const MENU_MAX = 56;

/**
 * Off a phone the own tile is at most this many river tiles (floored to a pixel), so the own hand reads as the table's
 * largest; the bars give up the counters' row before it goes under the wanted share, and it
 * never goes under the least, which a window whose width binds its river tile reaches, its side felt down to the side
 * rivers' fourth rows' reserve.
 */
const OWN_BY_RIVER_OFF_PHONE = 1.45;
const OWN_BY_RIVER_WANTED = 1.3;
const OWN_BY_RIVER_LEAST = 1.2;

/** Off a phone the centre is this many river tiles tall, the side rivers' rows running on past it into the corners. */
const DESKTOP_CENTRE_TILES = 4.5;

/** Off a phone the gap between the centre and a river, in river tiles. */
const DESKTOP_RIVER_GAP_SHARE = 0.15;

/**
 * A desktop's vertical stack's gaps, in river tiles: under the top hand's tile edge to the top river's reserved third
 * row, and from the bottom river's reserved third row to the own melds' rise.
 */
const TOP_HAND_GAP = 0.1;
const OWN_ROW_GAP = 0.2;

/** A width-bound desktop's table stands this many river tiles taller than its stack needs, the air under the top hand. */
const TOP_HAND_AIR = 0.3;

/**
 * A phone's own tile: at least this wide (px), at most as wide as a full hand allows clear of both side strips' stacked
 * depth; its centre never under this height, nor under this width (px).
 */
const PHONE_OWN_FLOOR = 36;
const PHONE_CENTRE_MIN_HEIGHT = 68;
const PHONE_CENTRE_MIN_WIDTH = 100;

/**
 * A phone box too short for the face floor at the own tile's floor (a browser's bars shown) takes the own tile down to
 * the tap floor's width (px, the look spec's 32x42 safety limit) where that lifts the river tile.
 */
const PHONE_OWN_TAP_FLOOR = 32;
const PHONE_OWN_GIVEN_FOR_RIVER = 2;

/**
 * A phone's chrome past a desktop's: its margin, the gaps under the top strip and over the own row, and its counters'
 * least wanted dora tile where its left bar holds it.
 */
interface PhoneChrome extends TierChrome {
    readonly doraW: number;
    readonly m: number;
    readonly sep: number;
    readonly coreGap: number;
}

/**
 * A phone's chrome over the small tier's, which it keeps as a floor: its margins, gaps and control, its switches as tall
 * as it.
 */
const PHONE_CHROME: PhoneChrome = {
    ...TIER_CHROME.small,
    controlH: 40,
    coreGap: 6,
    doraW: 15,
    m: 4,
    sep: 6,
    switchH: 40,
};

/** A phone's chrome grows with its river tile past this one (px). */
const PHONE_CHROME_RIVER = 24;

/**
 * A phone's felt, where its lanes stand above the own row, is at most this many times as wide as the board is tall,
 * wider only for a full hand at the own tile's floor.
 */
const PHONE_FELT_BY_HEIGHT = 1.78;

export {
    BAR_MIN,
    CORE_TILES,
    DESKTOP_CENTRE_TILES,
    DESKTOP_RIVER_GAP_SHARE,
    FACE_FLOOR,
    FULL_HAND,
    LARGE_CHROME_HEIGHT,
    LARGE_CHROME_WIDTH,
    LATEST_DISCARD_GAP,
    LATEST_GAP_RIVER_TILE,
    LYING_X_SHARE,
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    MELD_GAP_TIGHT,
    MELD_UNITS,
    MENU_MAX,
    MENU_MIN,
    MENU_RIVER_SHARE,
    OPPONENT_DRAWN_GAP,
    OWN_BY_RIVER_LEAST,
    OWN_BY_RIVER_OFF_PHONE,
    OWN_BY_RIVER_WANTED,
    OWN_DRAWN_GAP,
    OWN_MELD_SCALE,
    OWN_ROW_GAP,
    PAGE_GUTTER,
    PHONE_CENTRE_MIN_HEIGHT,
    PHONE_CENTRE_MIN_WIDTH,
    PHONE_CHROME,
    PHONE_CHROME_RIVER,
    PHONE_FELT_BY_HEIGHT,
    PHONE_HEIGHT,
    PHONE_LATEST_GAP_MIN,
    PHONE_OWN_FLOOR,
    PHONE_OWN_GIVEN_FOR_RIVER,
    PHONE_OWN_TAP_FLOOR,
    REGULAR_CHROME_HEIGHT,
    RESERVED_MELD_UNITS,
    RIVER_CORNER_CLEAR,
    RIVER_GAP_SHARE,
    ROWS_BEFORE_RUN_ON,
    RUN_ON_REACH_TILES,
    SIDEWAYS_UNITS,
    SIDE_DRAWN_GAP,
    SIDE_EDGE_SHARE,
    SIDE_LANE_GAP,
    SIDE_REACH_TILES,
    SMALL_CHROME_WIDTH,
    STACKED_DEPTH,
    TABLE_COLUMN_TILES,
    TIER_CHROME,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    TILE_UNITS,
    TOP_HAND_AIR,
    TOP_HAND_BACK_EDGE_SHARE,
    TOP_HAND_EDGE_SHARE,
    TOP_HAND_GAP,
    UPRIGHT_DEPTH,
    WRAP_LAST_ROW_TILES,
};
export type { ChromeTier, PhoneChrome, TierChrome };
