import { LYING_BODY } from "../../../src/entities/tile/lib/tile-body.ts";
import {
    type BoardMeasure,
    DECISIONS_COVER_GROUPS,
    DECISIONS_COVER_SEAT,
    isFurnitureOverlap,
    ownRiverUnderDecisions,
    racksUnderDecisions,
} from "../board-measure.ts";
import {
    type Box,
    EPSILON,
    type Point,
    type Size,
    boxCorners,
    contains,
    convexHull,
    describeBox,
    describeQuad,
    describeSize,
    findOverlaps,
    intersects,
    longSide,
    near,
    polygonGap,
    sameBox,
} from "../boxes.ts";
import { type BoardOptions, type PageMeasure, type PageReport, type Viewport } from "../model.ts";
import { MIN_TEXT_PX } from "../text.ts";
import { FLOOR, MID_DESKTOP, NOTCH_PHONE } from "../viewports.ts";

/**
 * The smallest face-up tile on the table in landscape, in CSS pixels, readable at a glance: a river's, another seat's
 * hand's or melds'. The geometry's own floor is lower (a 2px river tile), which is how a phone's browser box shipped
 * unreadable, so the check pins the face.
 */
const MIN_FACE: Size = { height: 17, width: 13 };

/**
 * The least visible gap between two seats' rivers, and between a river and the centre, in CSS pixels, measured between
 * the tiles' shown corners: rivers never touch each other or the centre, so each reads as its seat's block (a phone's
 * composition keeps 0.3 of a river tile, 6px on the 667x375 floor; a desktop's 0.15).
 */
export const MIN_RIVER_GAP = 3;

/** How far under its floor a face the camera shows may measure: sub-pixel rounding of its box, never the camera's. */
export const SHOWN_FACE_SLACK = 0.25;
/**
 * The least gap between an opponent's strip and any river, so neither reads as a row of the other: 8px drawn on a 2x
 * screen.
 */
const MIN_STRIP_GAP = 4;
/** The least felt a desktop shows between two of a side seat's melds, past their drawn edges (px). */
const MIN_MELD_FELT = 3;
/** A top seat's stacked kan may come down to its river's third row, never onto a tile there at rest. */
const MIN_STACK_GAP = 0;

function boxGap(first: Box, second: Box): number {
    return Math.max(
        second.left - (first.left + first.width),
        first.left - (second.left + second.width),
        second.top - (first.top + first.height),
        first.top - (second.top + second.height),
    );
}

const OWN_DISCARDS_UNDER_DECISIONS = "bottom-discards-under-decisions";
const RACKS_UNDER_DECISIONS = "norths-under-decisions";
const ACCEPTED_OVERLAPS: ReadonlySet<string> = new Set(
    [
        ["actions", OWN_DISCARDS_UNDER_DECISIONS],
        ["actions", RACKS_UNDER_DECISIONS],
    ].map((pair) => pair.toSorted().join(" x ")),
);

/** What a phone's decisions may also stand over: the right seat's strip, its backs, its melds and its Norths. */
const PHONE_ACCEPTED_OVERLAPS: ReadonlySet<string> = new Set(
    DECISIONS_COVER_GROUPS.map((group) => ["actions", group].toSorted().join(" x ")),
);

const OWN_HAND = "bottom-hand";
const RIVER_AREA = /-discards$/u;
const STRIP_AREA = /-(?:hand|melds|norths)$/u;

/** Whether the pair is a river and a seat's melds or an opponent's hand, which meet the latest discard only at rest. */
function isStripRiverPair(pair: string): boolean {
    const groups = pair.split(" x ");
    return (
        groups.some((group) => RIVER_AREA.test(group)) &&
        groups.some((group) => STRIP_AREA.test(group) && group !== OWN_HAND)
    );
}

/**
 * The areas that overlap, but for the spec's accepted overlaps: the decisions over the own river, and a plate. A river
 * meets a strip with its latest discard at rest, as it lies once the next discard comes.
 */
function findAreaOverlaps(board: BoardMeasure): string[] {
    const ownUnderDecisions = ownRiverUnderDecisions(board);
    const racksCovered = racksUnderDecisions(board);
    const grouped = board.grouped.map((entry) => {
        if (
            entry.group === "bottom-discards" &&
            ownUnderDecisions.some((tile) => sameBox(tile, entry.box))
        ) {
            return { ...entry, group: OWN_DISCARDS_UNDER_DECISIONS };
        }
        if (racksCovered.some((tile) => sameBox(tile, entry.box))) {
            return { ...entry, group: RACKS_UNDER_DECISIONS };
        }
        return entry;
    });
    const resting = [
        ...grouped.filter(({ group }) => !RIVER_AREA.test(group)),
        ...board.restingRiverTiles.map(({ box, group }) => ({ box, group: `${group}-discards` })),
    ];
    return [
        ...findOverlaps(grouped).filter((pair) => !isStripRiverPair(pair)),
        ...findOverlaps(resting).filter(isStripRiverPair),
    ].filter(
        (pair) =>
            !ACCEPTED_OVERLAPS.has(pair) &&
            !(board.family === "phone" && PHONE_ACCEPTED_OVERLAPS.has(pair)) &&
            !isFurnitureOverlap(pair),
    );
}

export function checkBoardContent(board: BoardMeasure, report: PageReport): void {
    const { boardClient: client, boardScroll: scroll } = board;
    report.expect(
        scroll.width <= client.width + EPSILON && scroll.height <= client.height + EPSILON,
        `board content overflows its box: scroll ${describeSize(scroll)} > client ${describeSize(client)}`,
    );
    report.expect(
        board.tiles.length > 0 && board.hiddenTiles === 0,
        `${board.hiddenTiles} hidden tile(s)`,
    );
    const outside = board.tiles.filter(({ box }) => !contains(board.board, box));
    report.expect(outside.length === 0, `${outside.length} tile(s) outside the board`);
    const strayPlates = board.nameplates.filter((plate) => !contains(board.board, plate));
    report.expect(strayPlates.length === 0, `${strayPlates.length} nameplate(s) outside the board`);
    const overlaps = findAreaOverlaps(board);
    report.expect(overlaps.length === 0, `areas overlap: ${overlaps.join(", ")}`);
    report.expect(
        board.clippedWords.length === 0,
        `text cut short: ${board.clippedWords.join(", ")}`,
    );

    const small = board.fonts.filter((font) => font.px < MIN_TEXT_PX);
    report.expect(board.fonts.length > 0, "no board text measured");
    report.expect(
        small.length === 0,
        `text under ${MIN_TEXT_PX}px: ${small.map((font) => `${font.name} ${font.px}px`).join(", ")}`,
    );
}

function checkAside(board: BoardMeasure, frame: Box, report: PageReport): void {
    const { aside } = board;
    if (aside === null) {
        return;
    }
    report.expect(!intersects(aside.box, board.board), "the aside overlaps the board");
    report.expect(
        contains(frame, aside.box),
        `the aside ${describeBox(aside.box)} leaves the page`,
    );
    const scrolls = aside.scroll.height > aside.box.height + EPSILON;
    report.expect(
        !scrolls || aside.overflowY === "auto" || aside.overflowY === "scroll",
        "the aside's controls overflow it with no way to scroll to them",
    );
}

/**
 * The board stays on the screen, and the aside beside it on the screen, or on the page where a storybook's switches lie below the board.
 */
export function checkPlacement(
    board: BoardMeasure,
    { measure, screen }: { readonly measure: PageMeasure; readonly screen: Box },
    report: PageReport,
): void {
    const pageExtent = { height: measure.scrollHeight, left: 0, top: 0, width: measure.innerWidth };
    report.expect(
        contains(screen, board.board),
        `the board ${describeBox(board.board)} leaves the viewport`,
    );
    const asideBelow =
        board.aside !== null &&
        board.aside.story &&
        board.aside.box.top >= board.board.top + board.board.height - EPSILON;
    checkAside(board, asideBelow ? pageExtent : screen, report);
}

/**
 * The local hand stays on the screen, at least the viewport's floor where it has one (a phone's tap target), and its
 * tiles are never smaller than any river, other seat's hand or meld, or dora tile. Its sizes are the
 * tiles' slots, the tap targets, so a held-back face's recess inside its slot does not count, but a smaller slot does.
 */
export function checkLocalHand(
    board: BoardMeasure,
    { floor, screen }: { readonly floor: Size | undefined; readonly screen: Box },
    report: PageReport,
): void {
    const hidden = board.localTiles.filter((tile) => !contains(screen, tile));
    report.expect(hidden.length === 0, `${hidden.length} local hand tile(s) outside the viewport`);
    const unread = board.localTileSizes.filter(
        (tile) => !Number.isFinite(tile.width) || !Number.isFinite(tile.height),
    );
    report.expect(
        unread.length === 0,
        `${unread.length} local hand tile(s) whose slot could not be measured (no .hand-tile)`,
    );
    if (floor !== undefined) {
        const small = board.localTileSizes.filter(
            (tile) => tile.width < floor.width - EPSILON || tile.height < floor.height - EPSILON,
        );
        report.expect(
            small.length === 0,
            `local hand tiles under ${describeSize(floor)}: ${small.map(describeSize).join(", ")}`,
        );
    }
    const smallestOwn = Math.min(
        ...board.localTileSizes.map((tile) => Math.max(tile.width, tile.height)),
    );
    const largestOther = Math.max(0, ...board.otherTiles.map(longSide));
    report.expect(
        smallestOwn >= largestOther - EPSILON,
        `a local hand tile (${smallestOwn.toFixed(1)}px) is smaller than another tile on the board (${largestOther.toFixed(1)}px)`,
    );
}

/**
 * A side strip's full hand, as its place reserves it whatever the seat holds and as the table's camera shows it, stays
 * clear of the furiten mark, the play switches and the decision's controls and timer on the board (the cog reserves no
 * room, a panel's controls stand over the board it covers; a phone's decisions may stand over the right strip,
 * `DECISIONS_COVER_SEAT`): a full concealed hand is the strips' binding capacity.
 */
export function checkHandReach(board: BoardMeasure, report: PageReport): void {
    const decisions = [
        ...(board.decisionBand?.buttons ?? []),
        ...(board.timer === null ? [] : [board.timer]),
    ];
    const others = [
        ...board.switches.map((control) => control.box),
        ...(board.furiten === null ? [] : [board.furiten]),
    ];
    const unread = board.handReach.filter((reach) => reach.quad.length === 0);
    report.expect(
        unread.length === 0,
        `a side hand's full reach could not be read (--geo-full-reach, --bh): ${unread.map((reach) => reach.group).join(", ")}`,
    );
    const crowded = board.handReach.filter(
        (reach) =>
            reach.quad.length > 0 &&
            [
                ...others,
                ...(board.family === "phone" && reach.group === DECISIONS_COVER_SEAT
                    ? []
                    : decisions),
            ].some((control) => polygonGap(reach.quad, boxCorners(control)) === 0),
    );
    report.expect(
        crowded.length === 0,
        `a side hand's full reach meets the furiten mark, a switch or a decision control: ${crowded.map((reach) => `${reach.group} ${describeQuad(reach.quad)}`).join(", ")}`,
    );
}

/** The least share of the river tile an opponent's hand keeps where the table also holds set-aside Norths. */
const HAND_BESIDE_NORTHS = 0.83;

/**
 * An opponent's concealed hand stands at the river tile's size, or in a mode that sets Norths aside at one size for every
 * seat, at most a sixth under it (the spec's Proportions).
 */
export function checkHandScale(board: BoardMeasure, report: PageReport): void {
    const { hands, river } = board.tileScale;
    if (river === null) {
        return;
    }
    const [first = river] = hands;
    const shared = board.keepsNorths && first >= HAND_BESIDE_NORTHS * river ? first : river;
    const off = hands.filter((width) => Math.abs(width - shared) > 0.5);
    report.expect(
        off.length === 0,
        `opponent hand tiles off the shared ${shared}px width beside a ${river}px river tile: ${off.slice(0, 3).join(", ")}px`,
    );
}

/** The derived proportions the gate holds at a reference viewport, as the spec's Proportions table gives them. */
interface DerivedProportions {
    /** River tile width over own hand tile width: the own hand leads the river by this ratio. */
    readonly riverToOwn: number;
    /** The pinwheel's gap, in river tiles, between a river and the centre and between neighbouring rivers. */
    readonly riverGap: number;
    /** The top river's gap to the centre where it also holds the tile edge its rows drop toward the centre. */
    readonly topRiverGap?: number;
}

/**
 * The derived proportions the gate holds, at the three reference viewports the spec derives them for (Proportions),
 * each within `DERIVED_TOLERANCE`: a drift past it changes the approved composition. The spec's other ratios are left to
 * review; the opponent's hand at the river tile holds everywhere (`checkHandScale`).
 */
const DERIVED: ReadonlyMap<string, DerivedProportions> = new Map([
    [FLOOR, { riverGap: 0.32, riverToOwn: 0.51, topRiverGap: 0.74 }],
    [NOTCH_PHONE, { riverGap: 0.29, riverToOwn: 0.49, topRiverGap: 0.71 }],
    [MID_DESKTOP, { riverGap: 0.16, riverToOwn: 0.74, topRiverGap: 0.56 }],
]);
const DERIVED_TOLERANCE = 0.02;

/**
 * How far a whole-pixel length may stand off a derived share at its reference (px): the geometry lays the river tile, the
 * own tile and the pinwheel's gaps in whole pixels, so a river tile's step moves each by up to a pixel.
 */
const WHOLE_PIXEL = 1;

/**
 * How many pixels of own tile a phone's solve may give for a larger river tile (`board-constants.ts`'s
 * `PHONE_OWN_GIVEN_FOR_RIVER`, not importable here; the spec's joint solve).
 */
const PHONE_OWN_GIVEN_FOR_RIVER = 2;

/** How far apart two boxes stand: the larger of their gaps across and down, 0 where they touch or overlap. */
function separation(first: Box, second: Box): number {
    return Math.max(0, boxGap(first, second));
}

/** Each seat's river that holds a settled tile, by its nearest one's distance from the centre, in pixels. */
function riverGapsFromCenter(board: BoardMeasure, center: Box): ReadonlyMap<string, number> {
    const gaps = new Map<string, number>();
    for (const { box, group } of board.settledRiverTiles) {
        gaps.set(group, Math.min(gaps.get(group) ?? Infinity, separation(box, center)));
    }
    return gaps;
}

/**
 * At a reference viewport, the own hand tile leads the river tile by the spec's ratio, every seat's river that holds a
 * tile stands the pinwheel's gap from the centre, and no two seats' rivers stand closer than that gap (a sparse river
 * stands farther from its neighbour, so that gap has no upper bound). The river tile and the gaps are whole pixels, so
 * each may stand a pixel off its share beyond the tolerance, and a phone's river tile may stand at the ratio of an own
 * tile up to `PHONE_OWN_GIVEN_FOR_RIVER` larger, the own tile the solve gave for it.
 */
export function checkDerivedProportions(
    board: BoardMeasure,
    viewport: string,
    report: PageReport,
): void {
    const derived = DERIVED.get(viewport);
    const { own, river } = board.tileScale;
    if (derived === undefined || river === null || own === null) {
        return;
    }
    const ownGiven = board.family === "phone" ? PHONE_OWN_GIVEN_FOR_RIVER : 0;
    const slack = DERIVED_TOLERANCE * own + WHOLE_PIXEL;
    const leastRiver = derived.riverToOwn * own - slack;
    const mostRiver = derived.riverToOwn * (own + ownGiven) + slack;
    report.expect(
        river >= leastRiver && river <= mostRiver,
        `the river tile is ${(river / own).toFixed(3)} of the own tile (${river.toFixed(1)}px / ${own.toFixed(1)}px), not ${derived.riverToOwn} (${leastRiver.toFixed(1)}px to ${mostRiver.toFixed(1)}px)`,
    );
    const { center } = board;
    const gapSlack = Math.max(DERIVED_TOLERANCE * river, WHOLE_PIXEL);
    if (center !== null) {
        const off = [...riverGapsFromCenter(board, center)].filter(([seat, gap]) => {
            if (board.compassDora !== null && (seat === "top" || seat === "bottom")) {
                return false;
            }
            const share =
                seat === "top" ? (derived.topRiverGap ?? derived.riverGap) : derived.riverGap;
            const expected = river * share + (board.compassDora === null ? 0 : 2);
            return Math.abs(gap - expected) > gapSlack;
        });
        report.expect(
            off.length === 0,
            `rivers off the pinwheel's ${derived.riverGap} of a river tile from the centre: ${off.map(([seat, gap]) => `${seat} ${(gap / river).toFixed(3)} (${gap.toFixed(1)}px)`).join(", ")}`,
        );
    }
    const least = (derived.riverGap - DERIVED_TOLERANCE) * river;
    const crowded = new Set<string>();
    for (const [index, first] of board.riverTiles.entries()) {
        for (const second of board.riverTiles.slice(index + 1)) {
            if (first.group !== second.group && separation(first.box, second.box) < least) {
                crowded.add([first.group, second.group].toSorted().join(" x "));
            }
        }
    }
    report.expect(
        crowded.size === 0,
        `rivers closer than ${derived.riverGap} of a river tile (${least.toFixed(1)}px): ${[...crowded].join(", ")}`,
    );
}

/**
 * Every river's tiles and another seat's face-up tiles stay readable in landscape: at the face floor, or on a browser
 * box with its bars shown at the river tile its geometry test pins for it, so a regression under that still fails.
 */
export function checkFaces(board: BoardMeasure, viewport: Viewport, report: PageReport): void {
    const floor: Size = viewport.barsShown?.riverFloor ?? MIN_FACE;
    function underFloor(tile: Box): boolean {
        const sideways = tile.width > tile.height;
        const across = sideways ? floor.height : floor.width;
        const down = (sideways ? floor.width : floor.height) * LYING_BODY.topShare;
        return tile.width < across - SHOWN_FACE_SLACK || tile.height < down - SHOWN_FACE_SLACK;
    }
    const smallRiver = board.riverTiles.filter(({ box }) => underFloor(box));
    report.expect(
        smallRiver.length === 0,
        `river tiles under ${describeSize(floor)} (${board.tileScale.river}px river tile): ${smallRiver
            .slice(0, 3)
            .map(({ box, group }) => `${group} ${describeBox(box)}`)
            .join(", ")}`,
    );
    const small = board.opponentFaces.filter((tile) => underFloor(tile));
    report.expect(
        small.length === 0,
        `face-up tiles of other seats under ${describeSize(floor)}: ${small.slice(0, 3).map(describeBox).join(", ")}`,
    );
}

export function checkNorthsFaces(board: BoardMeasure, report: PageReport): void {
    const small = board.northsTileWidths.filter((width) => width < MIN_FACE.width - EPSILON);
    report.expect(
        small.length === 0,
        `set-aside Norths under ${MIN_FACE.width}px: ${small.map((width) => width.toFixed(1)).join(", ")}`,
    );
}

/** A count of set-aside Norths laps its own tile alone, clear of every other tile, control and piece of the centre. */
export function checkNorthsCounts(board: BoardMeasure, report: PageReport): void {
    const covered = board.northsCounts.flatMap(({ box: count, group: seat }) => [
        ...board.grouped
            .filter(
                ({ box, group }) =>
                    group !== `${seat}-norths` &&
                    !group.startsWith("nameplate") &&
                    group !== "actions" &&
                    intersects(count, box),
            )
            .map(({ group }) => `${seat} count x ${group}`),
        ...[...board.menu, ...board.stickerButton]
            .filter((button) => intersects(count, button))
            .map(() => `${seat} count x button`),
    ]);
    report.expect(
        covered.length === 0,
        `counts of set-aside Norths over another piece: ${[...new Set(covered)].join(", ")}`,
    );
}

/**
 * The rivers keep their pinwheel's gaps: no river's tile comes within a few pixels of another seat's river or of the
 * centre, so a dense board still reads as four blocks, never one pile (look spec, Rivers).
 */
export function checkRiverGaps(board: BoardMeasure, report: PageReport): void {
    const touching = new Set<string>();
    const shownGap = MIN_RIVER_GAP;
    if (!Number.isFinite(board.edgeShare)) {
        throw new Error("the board writes no --tile-edge-share");
    }
    const drawn = board.riverQuads.map(({ group, quad }) => ({
        group,
        shape: withDrawnEdge(quad, board.edgeShare),
    }));
    for (const [index, first] of drawn.entries()) {
        for (const second of drawn.slice(index + 1)) {
            if (first.group !== second.group && polygonGap(first.shape, second.shape) < shownGap) {
                touching.add([first.group, second.group].toSorted().join(" x "));
            }
        }
        if (board.centerQuad !== null && polygonGap(first.shape, board.centerQuad) < shownGap) {
            touching.add(`${first.group} x center`);
        }
    }
    report.expect(
        touching.size === 0,
        `rivers within ${shownGap}px of each other or the centre: ${[...touching].join(", ")}`,
    );
}

function withDrawnEdge(quad: readonly Point[], share: number): readonly Point[] {
    const lefts = quad.map(({ left }) => left);
    const tops = quad.map(({ top }) => top);
    const width = Math.max(...lefts) - Math.min(...lefts);
    const height = Math.max(...tops) - Math.min(...tops);
    const edge = share * (height > width ? width : (width * 3) / 4);
    return convexHull([...quad, ...quad.map(({ left, top }) => ({ left, top: top + edge }))]);
}

/** A desktop's side melds show felt between them, so one never reads as the next one's tiles. */
export function checkSideMeldsApart(board: BoardMeasure, report: PageReport): void {
    const touching = board.sideMelds.flatMap((meld, index) =>
        board.sideMelds
            .slice(index + 1)
            .filter((next) => next.group === meld.group && near(meld.box, next.box, MIN_MELD_FELT))
            .map((next) => `${meld.group} ${boxGap(meld.box, next.box).toFixed(1)}px`),
    );
    report.expect(
        touching.length === 0,
        `side melds within ${MIN_MELD_FELT}px of each other: ${touching.join(", ")}`,
    );
}

/**
 * An opponent's strip stands apart from the rivers, so its backs or faces never read as a river's row (look spec); the
 * latest discard counts at rest, the gap it lies apart by gone with the next discard.
 */
export function checkStripsApart(board: BoardMeasure, report: PageReport): void {
    const adjacent = new Map<string, number>();
    for (const strip of board.stripTiles) {
        const stacked = board.topStackTiles.some((tile) => sameBox(tile, strip.box));
        for (const river of board.restingRiverTiles) {
            if (near(strip.box, river.box, stacked ? MIN_STACK_GAP : MIN_STRIP_GAP)) {
                const pair = `${strip.group} strip x ${river.group} river`;
                const gap = boxGap(strip.box, river.box);
                adjacent.set(pair, Math.min(gap, adjacent.get(pair) ?? gap));
            }
        }
    }
    report.expect(
        adjacent.size === 0,
        `strips within ${MIN_STRIP_GAP}px of a river: ${[...adjacent].map(([pair, gap]) => `${pair} ${gap.toFixed(1)}px`).join(", ")}`,
    );
    const covered = board.riverTiles.filter((river) =>
        board.topStackBodies.some((body) => near(body, river.box, -SHOWN_FACE_SLACK)),
    );
    report.expect(
        covered.length === 0,
        `the top strip's stacked kans cover ${covered.length} discard(s): ${covered.map(({ box }) => describeBox(box)).join(", ")}`,
    );
}

/**
 * A call shown by its seat stays on the board and never lies over the local hand's tiles, which take the taps; it may
 * cover a decision control, the timer or what an open offer refers to, for the moment it shows.
 */
export function checkCallouts(
    board: BoardMeasure,
    options: BoardOptions,
    report: PageReport,
): void {
    const outside = board.callouts.filter((callout) => !contains(board.board, callout));
    report.expect(outside.length === 0, `${outside.length} call(s) off the board`);
    if (options.showsCallouts === true) {
        report.expect(board.calloutPeaks.length > 0, "no call to measure as it enters");
    }
    if (options.showsCallouts === true || board.callouts.length > 0) {
        report.expect(board.calloutEntranceFound, "no callout-show keyframes to measure calls by");
    }
    const peaksOutside = board.calloutPeaks.filter((peak) => !contains(board.board, peak));
    report.expect(
        peaksOutside.length === 0,
        `call(s) off the board as they enter: ${peaksOutside.map(describeBox).join(", ")}`,
    );
    const overRiichi = board.riichiCalls.filter(({ callout, tile }) => intersects(callout, tile));
    report.expect(
        overRiichi.length === 0,
        `riichi call(s) over their own riichi tile: ${overRiichi.map(({ tile }) => describeBox(tile)).join(", ")}`,
    );
    const overHand = board.callouts.filter((callout) =>
        board.localTiles.some((tile) => intersects(callout, tile)),
    );
    report.expect(
        overHand.length === 0,
        `call(s) over the local hand: ${overHand.map(describeBox).join(", ")}`,
    );
}
