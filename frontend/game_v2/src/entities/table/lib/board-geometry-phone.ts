import { RIVER_ROW_SIZE } from "@/entities/tile";

import {
    FACE_FLOOR,
    FULL_HAND,
    LYING_X_SHARE,
    PAGE_GUTTER,
    PHONE_CENTRE_MIN_HEIGHT,
    PHONE_CENTRE_MIN_WIDTH,
    PHONE_CHROME,
    PHONE_FELT_BY_HEIGHT,
    PHONE_OWN_FLOOR,
    PHONE_OWN_GIVEN_FOR_RIVER,
    PHONE_OWN_TAP_FLOOR,
    type PhoneChrome,
    RESERVED_MELD_UNITS,
    TABLE_COLUMN_TILES,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
} from "./board-constants";
import {
    FIELD_GAP,
    NOTICE_FIELD_EMS,
    NOTICE_TEXT_MIN,
    PHONE_SWITCH_COLUMNS,
    PLATE_GAP,
    countersAt,
    plateBoxHeight,
} from "./board-geometry-controls";
import {
    ACTIONS_GAP,
    PHONE_DECISION_GAP,
    actionText,
    bandHoldsPrompt,
    phoneActions,
    phoneDecisionHeight,
    phonePromptHeight,
} from "./board-geometry-decisions";
import {
    type BoardEdges,
    type BoardFrame,
    type BoardLengths,
    type BoardRect,
    PANEL_GAP,
    chromeLengths,
    cornerLengths,
    menuSize,
    panelLengths,
    phoneChrome,
} from "./board-geometry-frame";
import {
    RAIL_GAP,
    phoneRailRoom,
    phoneReplayBlock,
    phoneReplayPlace,
} from "./board-geometry-replay";
import {
    STEP_IN_GAP,
    STRIP_CONTROL_CLEAR,
    coreLengths,
    fullReach,
    meldsLineReach,
    ownRow,
    phoneLatestDrop,
    phoneLatestGap,
    phoneRowTop,
    phoneSideReach,
    ponsReach,
    rightRiverLift,
    riverGap,
    riverRows,
    sideLane,
    sideRiverReach,
    tightMeldsReach,
} from "./board-geometry-table";
import { ownGapLengths } from "./own-hand";
import { ownMeldFit } from "./strip-layout";

/** No phone's river tile passes this share of its height, nor goes under `PHONE_SMALLEST_RIVER` (px). */
const PHONE_MAX_RIVER_SHARE = 10;
const PHONE_SMALLEST_RIVER = 2;

/** The own melds' tile on a row that reserves its length for four. */
function fourMeldsOwnTile(row: Readonly<Record<"cap" | "gap" | "ow" | "width", number>>): number {
    return ownMeldFit(row, { count: 4, units: RESERVED_MELD_UNITS });
}

/**
 * A phone's table column, centred: `TABLE_COLUMN_TILES` river tiles wide, wider where the core and both side lanes need
 * more (a centre at its least width over a small river tile), as far as the bars keep `barLeast` wide enough that
 * the top strip's line holds four reserved melds at the face floor beside its centred hand, and with both side lanes `beside` the
 * own row where they run down past it. Its edges (px).
 */
function phoneColumn(
    {
        barLeast,
        beside,
        width,
    }: { readonly barLeast: number; readonly beside: boolean; readonly width: number },
    { centreWidth, ow, rw }: Readonly<Record<"centreWidth" | "ow" | "rw", number>>,
): Readonly<Record<"left" | "right", number>> {
    const lane = sideLane(rw);
    const core = centreWidth + 2 * sideRiverReach(rw, riverGap(rw));
    const topMelds =
        2 * (meldsLineReach(rw, { share: LYING_X_SHARE }) - fullReach(rw, "top") / 2 + lane);
    const columnWidth = Math.max(
        TABLE_COLUMN_TILES * rw,
        core + 2 * (lane + PLATE_GAP),
        Math.min(width - 2 * barLeast, topMelds),
        beside ? FULL_HAND * ow + 2 * (lane + STEP_IN_GAP) : 0,
    );
    const left = (width - columnWidth) / 2;
    return { left, right: left + columnWidth };
}

/** A phone's panel's free box: equal gaps, a replay's right one moved clear of its controls by its shell. */
function phonePanel(): BoardEdges {
    return { bottom: PANEL_GAP, left: PANEL_GAP, right: PANEL_GAP, top: PANEL_GAP };
}

/** A phone's felt keeps the page gutter's air past the own row and the side lanes. */
const FELT_AIR = PAGE_GUTTER;

/** A full hand at the own tile's floor and the felt's air beside it: the narrowest felt a phone wants (px). */
const LEAST_FELT = FULL_HAND * PHONE_OWN_FLOOR + 2 * FELT_AIR;

/**
 * A phone's rail beside its felt, either side alike: as wide as the widest of the cog, a replay's controls standing in
 * it and a column of play switches needs, the margin and the rail's gap (px).
 */
function phoneRail(
    chrome: PhoneChrome,
    { replayWidth, rw }: Readonly<Record<"replayWidth" | "rw", number>>,
): number {
    return chrome.m + Math.max(menuSize(rw), replayWidth, chrome.switchH) + RAIL_GAP;
}

/**
 * The width a phone's felt wants with its lanes above the own row (px): `PHONE_FELT_BY_HEIGHT` of the board's height, or
 * `LEAST_FELT` where that is wider, within its rails (`rail` each); a board too narrow for `LEAST_FELT` within them
 * narrows its rails first, down to none. The own tile is never larger than a full hand and its air in it holds.
 */
function phoneFeltWanted({
    height,
    rail,
    width,
}: Readonly<Record<"height" | "rail" | "width", number>>): number {
    return Math.min(
        Math.max(PHONE_FELT_BY_HEIGHT * height, LEAST_FELT),
        phoneFeltWithin({ rail, width }),
    );
}

/** The widest a phone's felt with its lanes above the own row stands within its rails (`phoneFeltWanted`), px. */
function phoneFeltWithin({ rail, width }: Readonly<Record<"rail" | "width", number>>): number {
    return Math.max(width - 2 * rail, Math.min(width, LEAST_FELT));
}

/**
 * A phone's felt, the table's one rectangle (its edges, px): with the lanes above the own row, centred, as wide as it
 * wants (`phoneFeltWanted`), never narrower than the table column and its air; with the lanes beside the own row (a
 * browser's short box), as wide as its rails (`rail` each) leave it, holding the column and its air, that air giving way
 * to the rails, down to their controls without the rails' gap, before the column narrows.
 */
function phoneFelt({
    beside,
    column,
    height,
    rail,
    width,
}: {
    readonly beside: boolean;
    readonly column: Readonly<Record<"left" | "right", number>>;
    readonly height: number;
    readonly rail: number;
    readonly width: number;
}): Readonly<Record<"left" | "right", number>> {
    if (beside) {
        const left = Math.min(rail, Math.max(column.left - FELT_AIR, rail - RAIL_GAP));
        return { left, right: width - left };
    }
    const wanted = phoneFeltWanted({ height, rail, width });
    const across = Math.min(width, Math.max(column.right - column.left + 2 * FELT_AIR, wanted));
    const left = (width - across) / 2;
    return { left, right: left + across };
}

function lengthsAt(laid: BoardLengths): (name: string) => number {
    return (name) => laid[name] ?? 0;
}

/**
 * A phone's lengths at a river and own tile, in px; whether its places fit them: the centre at its least height, both
 * side strips' lines a full concealed hand long (three pons may reach into the top margin) from the top margin to the
 * bars' foot (above the own row, or `beside` it at the board's foot), both bars as wide as the wider one's contents need,
 * the felt (`phoneFelt`) within its rails holding the own row and its air, the own tile no larger than the felt's wanted
 * width holds a full hand in, and whether the decisions' band holds `call_prompt`'s rows and a replay's controls their place.
 */
function phoneLayout(
    frame: BoardFrame,
    { beside, ow, rw }: { readonly beside: boolean; readonly ow: number; readonly rw: number },
): {
    readonly band: BoardRect;
    readonly fits: boolean;
    readonly holdsMelds: boolean;
    readonly holdsPrompt: boolean;
    readonly holdsReplay: boolean;
    readonly lanesFit: boolean;
    readonly lengths: BoardLengths;
    readonly ownCap: number;
} {
    const { box } = frame;
    const { height, width } = box;
    const chrome = phoneChrome(rw);
    const { controlH, coreGap, m, sep } = chrome;
    const rh = rw * TILE_ASPECT;
    const gap = riverGap(rw);
    const railRoom = phoneRailRoom({ height, m, rw });
    const replayWidth = phoneReplayBlock(chrome, railRoom.bottom - railRoom.top).width;
    const rail = phoneRail(chrome, { replayWidth: beside ? replayWidth : 0, rw });
    const barLeast = Math.max(
        phoneLeftBarLeast(chrome),
        phoneRightBarLeast(chrome, replayWidth, rw),
    );
    const centreWidth = Math.max(RIVER_ROW_SIZE * rw, PHONE_CENTRE_MIN_WIDTH);
    const column = phoneColumn({ barLeast, beside, width }, { centreWidth, ow, rw });
    const felt = phoneFelt({ beside, column, height, rail, width });
    const ownStart = Math.round((width - FULL_HAND * ow) / 2);
    const ownEnd = beside ? width - ownStart : felt.right - FELT_AIR;
    const { handTop, oh, ownMeldLift, ownMeldRise, ownMeldTile } = ownRow({
        height,
        margin: m,
        meldsLiftedOverFoot: true,
        ow,
        ownMeldTile: fourMeldsOwnTile({
            cap: ow,
            gap,
            ow,
            width: ownEnd - ownStart,
        }),
    });
    const rowTop = phoneRowTop({ handTop, ownMeldRise, rw });
    const foot = beside ? height - m : rowTop;
    const line = foot - m;
    const coreTop = m + rh + sep + (frame.topGap ?? 0);
    const rows = riverRows(rw, gap);
    const latestDrop = phoneLatestDrop(rw);
    const topEdge = Math.ceil(TILE_EDGE_SHARE * rw);
    const topEdgeHeld = Math.max(0, Math.min(topEdge, topEdge + PHONE_TOP_EDGE_CLEAR - gap));
    const spareRoom =
        handTop - coreGap - (frame.coreLift ?? 0) - 2 * (latestDrop + rows) - topEdgeHeld - coreTop;
    const edgeRoomPastHeld = frame.topEdgeRoom
        ? Math.max(
              0,
              Math.min(
                  topEdge - topEdgeHeld,
                  spareRoom - PHONE_CENTRE_MIN_HEIGHT + CENTRE_EDGE_GIVE,
              ),
          )
        : 0;
    const edgeRoom = topEdgeHeld + edgeRoomPastHeld;
    const topGap = gap + edgeRoom;
    const centreTop = coreTop + latestDrop + rows + edgeRoom;
    const centreRoom = spareRoom - edgeRoomPastHeld;
    const decisionH = phoneDecisionHeight(height);
    const roomy = layLengths(centreRoom);
    const roomyBand = phoneActions(lengthsAt(roomy));
    const bandShort =
        phonePromptHeight(roomyBand.right - roomyBand.left, decisionH) -
        (roomyBand.bottom - roomyBand.top);
    const centreGivesBand = Math.max(0, Math.min(bandShort, centreRoom - PHONE_CENTRE_MIN_HEIGHT));
    const lengths = centreGivesBand > 0 ? layLengths(centreRoom - centreGivesBand) : roomy;
    function layLengths(heightRoom: number): BoardLengths {
        const cy = centreTop + heightRoom / 2;
        return Object.fromEntries([
            ...chromeLengths(chrome),
            ["action-text", actionText(decisionH, chrome.actionMinW)],
            ["decision-h", decisionH],
            ["decision-gap", PHONE_DECISION_GAP],
            ["badge-h", plateBoxHeight(chrome)],
            ...cornerLengths(rw),
            ...panelLengths(phonePanel()),
            ["col-left", column.left],
            ["col-right", column.right],
            ["control-h", controlH],
            ["core-top", coreTop],
            ["felt-left", felt.left],
            ["felt-right", felt.right],
            ["hand-top", handTop],
            ["lines-end", foot],
            ["m", m],
            ["oh", oh],
            ["ow", ow],
            ...ownGapLengths(ow),
            ["own-end", ownEnd],
            ["own-meld-lift", ownMeldLift],
            ["own-meld-rise", ownMeldRise],
            ["own-meld-tile", ownMeldTile],
            ["own-start", ownStart],
            ...coreLengths(
                { cx: width / 2, cy, height: heightRoom, rw, width: centreWidth },
                {
                    drop: latestDrop,
                    gap,
                    latestGap: phoneLatestGap(rw),
                    rightLift: rightRiverLift(rw, gap),
                    topGap,
                },
            ),
            ["side-reach", phoneSideReach(rw, line, frame.faceFloor)],
        ]);
    }
    const at = lengthsAt(lengths);
    const band = phoneActions(at);
    const lanesFit =
        spareRoom >= PHONE_CENTRE_MIN_HEIGHT &&
        fullReach(rw, "left") <= rowTop - m &&
        ponsReach(rw, frame.faceFloor) <= foot &&
        column.left >= barLeast - 0.001;
    const ownCap = beside
        ? Infinity
        : Math.floor((phoneFeltWanted({ height, rail, width }) - 2 * FELT_AIR) / FULL_HAND);
    const handInFelt =
        beside ||
        (ow <= ownCap && felt.right - felt.left <= phoneFeltWithin({ rail, width }) + 0.001);
    const replay = phoneReplayPlace({
        beside,
        chrome,
        feltRight: felt.right,
        height,
        lineEnd: foot,
        rw,
        width,
    });
    return {
        band,
        fits: lanesFit && handInFelt,
        holdsMelds: tightMeldsReach(rw, frame.faceFloor) <= line + STRIP_CONTROL_CLEAR,
        holdsPrompt: bandHoldsPrompt(band, decisionH),
        holdsReplay: replay.block.height <= replay.room.bottom - replay.room.top,
        lanesFit,
        lengths,
        ownCap,
    };
}

/**
 * A phone's layout at a river and own tile: its side lanes at the table column's edges above the own row, or beside the
 * own row, the lanes and bars running down past it, where above it they do not fit, or do not hold `PHONE_LINE_MELDS`
 * or the decisions' band `call_prompt` or a replay's controls, and beside it they fit. Lanes that stand above it are
 * never moved beside it for an own tile larger than the felt holds: that own tile does not fit.
 */
function phoneLaid(
    frame: BoardFrame,
    tiles: Readonly<Record<"ow" | "rw", number>>,
): ReturnType<typeof phoneLayout> {
    if (frame.beside !== undefined) {
        return phoneLayout(frame, { ...tiles, beside: frame.beside });
    }
    const above = phoneLayout(frame, { ...tiles, beside: false });
    if (holdsAbove(above)) {
        return above;
    }
    const beside = phoneLayout(frame, { ...tiles, beside: true });
    return beside.fits || !above.fits ? beside : above;
}

/** Whether a phone's lanes stand above its own row at a layout's tiles, all they hold held, the felt aside. */
function holdsAbove(laid: ReturnType<typeof phoneLayout>): boolean {
    return laid.lanesFit && laid.holdsMelds && laid.holdsPrompt && laid.holdsReplay;
}

/** How far the decisions' band may move for the top river's edge room and still count as kept (px). */
const BAND_KEPT_TOLERANCE = 0.5;

/**
 * A phone laid at `tiles` with its top river's edge given room off the centre's top, where the centre's spare height
 * allows, everything the plain layout holds still holds and its decisions' band keeps its place and width; else the
 * plain layout. The tiles never change for it.
 */
function phoneLaidWithEdgeRoom(
    frame: BoardFrame,
    tiles: Readonly<Record<"ow" | "rw", number>>,
): ReturnType<typeof phoneLayout> {
    const plain = phoneLaid(frame, tiles);
    const roomy = phoneLaid({ ...frame, topEdgeRoom: true }, tiles);
    const keeps = (["fits", "holdsMelds", "holdsPrompt", "holdsReplay"] as const).every(
        (check) => !plain[check] || roomy[check],
    );
    const bandKept =
        roomy.band.left <= plain.band.left + BAND_KEPT_TOLERANCE &&
        roomy.band.right >= plain.band.right - BAND_KEPT_TOLERANCE &&
        roomy.band.top <= plain.band.top + BAND_KEPT_TOLERANCE;
    return keeps && bandKept ? roomy : plain;
}

/** `lengths` laid again at their own tiles with the top river's edge room (`phoneLaidWithEdgeRoom`). */
function withEdgeRoom(frame: BoardFrame, lengths: BoardLengths): BoardLengths {
    return phoneLaidWithEdgeRoom(frame, { ow: lengths["ow"] ?? 0, rw: lengths["rw"] ?? 0 }).lengths;
}

/**
 * A phone's lengths at the largest river tile that fits above `ownFloor`, then the largest own tile that fits with it,
 * at most as wide as lets a full hand stand within the board's width less its margins and at least 4/3 of the river
 * tile, never under the floor, which wins where both cannot hold, and `holdingPrompt` its band `call_prompt`'s rows;
 * null where no pair fits. The own tile is the largest whose right bar holds a replay's column, else the least.
 */
function phoneSolve(
    frame: BoardFrame,
    { holdingPrompt, ownFloor }: { readonly holdingPrompt: boolean; readonly ownFloor: number },
): BoardLengths | null {
    const { box } = frame;
    const widest = Math.max(ownFloor, Math.floor((box.width - 2 * PHONE_CHROME.m) / FULL_HAND));
    for (
        let rw = Math.floor(box.height / PHONE_MAX_RIVER_SHARE);
        rw >= PHONE_SMALLEST_RIVER;
        rw -= 1
    ) {
        const least = Math.max(ownFloor, Math.ceil(TILE_ASPECT * rw));
        for (let ow = widest; ow >= least; ow -= 1) {
            const laid = phoneLaid(frame, { ow, rw });
            if (
                laid.fits &&
                (laid.holdsPrompt || !holdingPrompt) &&
                (laid.holdsReplay || ow === least)
            ) {
                return laid.lengths;
            }
        }
    }
    return null;
}

/** What a prompt's rows held in the decisions' band may cost the river tile under the face floor (px). */
const PROMPT_RIVER_COST = 1;

/**
 * A phone's lengths above `ownFloor`, its band holding `call_prompt`'s rows, unless that takes the river tile under the
 * face floor and more than `PROMPT_RIVER_COST` under what a band short of them keeps: the rows of a wide prompt then
 * reach over the river for its moment, where a river too small to read would last the game.
 */
function phoneSolveHoldingPrompt(frame: BoardFrame, ownFloor: number): BoardLengths | null {
    const holding = phoneSolve(frame, { holdingPrompt: true, ownFloor });
    const river = holding?.["rw"] ?? 0;
    if (river >= FACE_FLOOR) {
        return holding;
    }
    const short = phoneSolve(frame, { holdingPrompt: false, ownFloor });
    return (short?.["rw"] ?? 0) > river + (holding === null ? 0 : PROMPT_RIVER_COST)
        ? short
        : holding;
}

/** Whether a phone's smaller own tile buys a larger river tile, or at the same one a replay's controls their place. */
function winsOver(frame: BoardFrame, smaller: BoardLengths, larger: BoardLengths): boolean {
    function holdsReplay(lengths: BoardLengths): boolean {
        const tiles = { ow: lengths["ow"] ?? 0, rw: lengths["rw"] ?? 0 };
        return phoneLaid(frame, tiles).holdsReplay;
    }
    const gained = (smaller["rw"] ?? 0) - (larger["rw"] ?? 0);
    return gained > 0 || (gained === 0 && holdsReplay(smaller) && !holdsReplay(larger));
}

function phoneLengthsRiverFirst(frame: BoardFrame): BoardLengths {
    const solved = phoneSolveHoldingPrompt(frame, PHONE_OWN_FLOOR);
    if (solved !== null && (solved["rw"] ?? 0) >= FACE_FLOOR) {
        return withEdgeRoom(frame, solved);
    }
    const tapFloored = phoneSolveHoldingPrompt(frame, PHONE_OWN_TAP_FLOOR);
    if (tapFloored !== null && (solved === null || winsOver(frame, tapFloored, solved))) {
        return withEdgeRoom(frame, tapFloored);
    }
    return solved === null
        ? phoneLayout(frame, { beside: false, ow: PHONE_OWN_TAP_FLOOR, rw: PHONE_SMALLEST_RIVER })
              .lengths
        : withEdgeRoom(frame, solved);
}

function phoneOwnAtRiver(
    frame: BoardFrame,
    {
        holdingPrompt,
        ownCeiling,
        ownFloor,
        rw,
        smallestWanted,
    }: {
        readonly holdingPrompt: boolean;
        readonly ownCeiling: number;
        readonly ownFloor: number;
        readonly rw: number;
        readonly smallestWanted: number;
    },
): BoardLengths | null {
    const widest = Math.min(
        ownCeiling,
        Math.max(ownFloor, Math.floor((frame.box.width - 2 * PHONE_CHROME.m) / FULL_HAND)),
    );
    const least = Math.max(ownFloor, Math.ceil(TILE_ASPECT * rw));
    for (let ow = widest; ow >= Math.max(least, smallestWanted); ow -= 1) {
        const laid = phoneLaid(frame, { ow, rw });
        if (
            laid.fits &&
            (laid.holdsPrompt || !holdingPrompt) &&
            (laid.holdsReplay || ow === least)
        ) {
            return laid.lengths;
        }
    }
    return null;
}

function phoneOwnFitCeiling(
    frame: BoardFrame,
    { ownCeiling, ownFloor }: { readonly ownCeiling: number; readonly ownFloor: number },
): number | null {
    const widest = Math.min(
        ownCeiling,
        Math.max(ownFloor, Math.floor((frame.box.width - 2 * PHONE_CHROME.m) / FULL_HAND)),
    );
    for (let ow = widest; ow >= ownFloor; ow -= 1) {
        if (phoneLaid(frame, { ow, rw: FACE_FLOOR }).fits) {
            return ow;
        }
    }
    return null;
}

function phoneSolveOwnLed(
    frame: BoardFrame,
    pass: {
        readonly holdingPrompt: boolean;
        readonly ownCeiling: number;
        readonly ownFloor: number;
    },
): BoardLengths | null {
    const fitsAtFaceFloor = phoneOwnFitCeiling(frame, pass);
    if (fitsAtFaceFloor === null) {
        return null;
    }
    const bounded = { ...pass, ownCeiling: fitsAtFaceFloor };
    const tallestRiver = Math.floor(frame.box.height / PHONE_MAX_RIVER_SHARE);
    let largestOwn = 0;
    for (let rw = FACE_FLOOR; rw <= tallestRiver; rw += 1) {
        const laid = phoneOwnAtRiver(frame, { ...bounded, rw, smallestWanted: largestOwn + 1 });
        largestOwn = laid?.["ow"] ?? largestOwn;
    }
    if (largestOwn === 0) {
        return null;
    }
    for (let rw = tallestRiver; rw >= FACE_FLOOR; rw -= 1) {
        const laid = phoneOwnAtRiver(frame, {
            ...bounded,
            rw,
            smallestWanted: largestOwn - PHONE_OWN_GIVEN_FOR_RIVER,
        });
        if (laid !== null) {
            return laid;
        }
    }
    return null;
}

const PHONE_OWN_LED_RANGES = [
    { ownCeiling: Infinity, ownFloor: PHONE_OWN_FLOOR },
    { ownCeiling: PHONE_OWN_FLOOR - 1, ownFloor: PHONE_OWN_TAP_FLOOR },
] as const;

/**
 * Whether a phone's lanes stand above its own row at some river tile with the own tile its felt holds, all they hold
 * held: such a box never moves its lanes beside the own row for a larger own tile than its felt holds.
 */
function lanesHoldAbove(frame: BoardFrame): boolean {
    for (let rw = FACE_FLOOR; rw <= Math.floor(frame.box.height / PHONE_MAX_RIVER_SHARE); rw += 1) {
        const { ownCap } = phoneLayout(frame, { beside: false, ow: PHONE_OWN_FLOOR, rw });
        if (
            ownCap >= PHONE_OWN_FLOOR &&
            holdsAbove(phoneLayout(frame, { beside: false, ow: ownCap, rw }))
        ) {
            return true;
        }
    }
    return false;
}

function phoneLengths(unsettled: BoardFrame): BoardLengths {
    const frame =
        unsettled.beside === undefined && lanesHoldAbove(unsettled)
            ? { ...unsettled, beside: false }
            : unsettled;
    const anyBands = PHONE_OWN_LED_RANGES.map((range) =>
        phoneSolveOwnLed(frame, { ...range, holdingPrompt: false }),
    );
    for (const [index, range] of PHONE_OWN_LED_RANGES.entries()) {
        const promptBand =
            anyBands[index] === null
                ? null
                : phoneSolveOwnLed(frame, { ...range, holdingPrompt: true });
        if (promptBand !== null) {
            return withEdgeRoom(frame, promptBand);
        }
    }
    const anyBand = anyBands.find((laid) => laid !== null);
    return anyBand === undefined || anyBand === null
        ? phoneLengthsRiverFirst(frame)
        : withEdgeRoom(frame, anyBand);
}

function phoneLeftBarLeast(chrome: PhoneChrome): number {
    const counters = countersAt(FACE_FLOOR).width;
    const switches = PHONE_SWITCH_COLUMNS * chrome.switchH;
    const notices = NOTICE_FIELD_EMS * NOTICE_TEXT_MIN;
    return chrome.m + Math.max(counters, switches, notices) + FIELD_GAP;
}

function phoneRightBarLeast(chrome: PhoneChrome, replayWidth: number, rw: number): number {
    return ACTIONS_GAP + Math.max(menuSize(rw), replayWidth) + chrome.m;
}

/** How much shorter than its least a phone's centre may stand to give the top river's edge its room (px). */
const CENTRE_EDGE_GIVE = 1;

const PHONE_TOP_EDGE_CLEAR = 3;

export { phoneLengths };
