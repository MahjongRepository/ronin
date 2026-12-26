import { LYING_BODY } from "@/entities/tile";

import {
    FACE_FLOOR,
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    MELD_GAP_TIGHT,
    MELD_UNITS,
    OPPONENT_DRAWN_GAP,
    OWN_DRAWN_GAP,
    SIDE_DRAWN_GAP,
    SIDE_EDGE_SHARE,
    STACKED_DEPTH,
    TILE_UNITS,
    UPRIGHT_DEPTH,
} from "./board-constants";

/** An opponent's strip seat: the own row is the hand's slot, its melds scaled by their container. */
type StripSeat = "left" | "top" | "right";

/** A laid meld's length and depth from its seat's edge, in its tiles' widths. */
interface MeldShape {
    readonly units: number;
    readonly depth: number;
}

/** What a strip holds: its hand's tiles (a drawn one counted, and apart) and its melds, newest first. */
interface StripContent {
    readonly hand: number;
    readonly drawn: boolean;
    readonly melds: readonly MeldShape[];
    /** A mode that sets Norths aside keeps their one tile's place at the melds' far end, laid or not. */
    readonly keepsNorth?: boolean;
}

/** The set-aside Norths' one tile, upright. */
const NORTH_SHAPE: MeldShape = { depth: UPRIGHT_DEPTH, units: 1 };

/** What a strip's line lays from its hand outward: its melds, then its Norths' tile where it keeps one. */
function lineShapes({ keepsNorth, melds }: StripContent): readonly MeldShape[] {
    return keepsNorth === true ? [...melds, NORTH_SHAPE] : melds;
}

/** A reserved control or hand in strip coordinates, extending inward from `depth`. */
interface StripObstacle {
    readonly from: number;
    readonly to: number;
    readonly depth: number;
}

/**
 * A side strip's length limits and the nearby controls its melds must clear; its hand stands centred on `handLine`,
 * where its melds may lie on past that.
 */
interface SideStripRoom {
    readonly handLine?: number;
    readonly line: number;
    readonly deepLine: number;
    /** The North's tile lies behind the line's end, on the felt past its seat's own edge, so its line keeps its room. */
    readonly northBehind?: boolean;
    readonly obstacles: readonly StripObstacle[];
}

/**
 * The top strip's room (px): its anchor (where its hand ends, its area's right edge), its line's start, and its depth to
 * its river's third row at rest, which a kan's stack must end above.
 */
interface TopStripRoom {
    readonly anchor: number;
    readonly start: number;
    readonly depth: number;
    /** How far in from its start the line's melds must end, clear of what stands in under its end (px). */
    readonly inset?: number;
}

/**
 * What the viewport leaves the opponents' strips: their rooms, the river tile, the gap between melds and the felt a side
 * strip shows at least between two of its pieces, past the edge the upper one draws into their gap (px).
 */
interface StripRooms {
    readonly sideFelt?: number;
    readonly rw: number;
    /** The hands' tile where it is narrower than the river's (px). */
    readonly handTile?: number;
    readonly floor?: number;
    readonly gap: number;
    readonly left: SideStripRoom;
    readonly right: SideStripRoom;
    readonly top: TopStripRoom;
}

/** A meld's place in its strip's frame (px): along the line, its tile's width and its rise toward the table. */
interface MeldPlace {
    readonly along: number;
    readonly tile: number;
    readonly rise: number;
}

/** A strip's line laid out: its melds' places, a kept North's after them, and as in `StripLayout`. */
interface LineLayout {
    readonly melds: readonly MeldPlace[];
    readonly depth: number;
    readonly hand: number;
}

/**
 * A strip laid out: its melds' places, its Norths' where it keeps one, its depth as drawn and where its hand starts
 * along its line (px).
 */
interface StripLayout extends LineLayout {
    readonly north: MeldPlace | null;
}

/** A meld deeper than this many river-tile widths takes its side strip's stacked room. */
const SHALLOW_DEPTH = 1.5;
const LAYOUT_EPSILON = 0.001;

interface LaidMeld extends MeldPlace {
    readonly end: number;
    readonly depth: number;
}

function sum(values: readonly number[]): number {
    return values.reduce((total, value) => total + value, 0);
}

/** The opponents' hands' tile (px). */
function handTileOf({ handTile, rw }: StripRooms): number {
    return handTile ?? rw;
}

/** An opponent's drawn tile's gap, a whole pixel; a side strip's is deeper by the tile edge it shows. */
function drawnGap(rw: number, seat: StripSeat): number {
    return Math.round((seat === "top" ? OPPONENT_DRAWN_GAP : SIDE_DRAWN_GAP) * rw);
}

/** A hand on its seat's line: its tiles, a drawn one counted, at the river tile's width (px). */
interface HandLine {
    readonly tiles: number;
    readonly drawn: boolean;
    readonly rw: number;
    readonly seat: StripSeat;
}

/** A hand's length along its line (px): its tiles edge to edge and a drawn tile's gap. */
function handLength({ drawn, rw, seat, tiles }: HandLine): number {
    return tiles * rw + (drawn ? drawnGap(rw, seat) : 0);
}

/** A full hand's tiles, a drawn one counted, and the tiles each meld takes from it. */
const FULL_HAND_TILES = 14;
const TILES_PER_MELD = 3;

/** The hand a strip's melds fit beside: its fullest, with a drawn tile and its gap, so a draw never resizes them (px). */
function reservedHandLength(content: StripContent, rw: number, seat: StripSeat): number {
    const tiles = Math.max(content.hand, FULL_HAND_TILES - TILES_PER_MELD * content.melds.length);
    return handLength({ drawn: true, rw, seat, tiles });
}

const MELD_COUNTS = [1, 2, 3, 4] as const;

/** The counts of melds one steady size must fit: with a North's place kept, a closed hand's none too. */
function steadyCounts(keepsNorth?: boolean): readonly number[] {
    return keepsNorth === true ? [0, ...MELD_COUNTS] : MELD_COUNTS;
}

/** A seat at its turn with `count` kans, the deepest melds: what any count of melds must fit. */
function kansContent(count: number, keepsNorth?: boolean): StripContent {
    return {
        drawn: true,
        hand: FULL_HAND_TILES - TILES_PER_MELD * count,
        keepsNorth,
        melds: Array.from({ length: count }, () => ({ depth: STACKED_DEPTH, units: MELD_UNITS })),
    };
}

interface MeldLine {
    readonly tile: number;
    readonly gap: number;
}

interface SideFit extends MeldLine {
    readonly rw: number;
    readonly handEnd: number;
    readonly handGap: number;
}

/** The gap between a side strip's melds, whose edges run into it, at their tile (px). */
function sideMeldGap({ gap, sideFelt }: StripRooms, tile: number): number {
    return sideFelt === undefined ? gap : Math.max(gap, sideFelt + LYING_BODY.edge * tile);
}

/** The gap between a side hand and its melds (px): the upper of the two draws its edge into it, the left seat's its hand. */
function sideHandGap(seat: "left" | "right", rooms: StripRooms, tile: number): number {
    const { gap, rw, sideFelt } = rooms;
    return sideFelt === undefined || seat === "right"
        ? sideMeldGap(rooms, tile)
        : Math.max(gap, sideFelt + SIDE_EDGE_SHARE * rw);
}

function placeSideMelds(
    shapes: readonly MeldShape[],
    { tile, gap }: MeldLine,
    end: number,
): readonly LaidMeld[] {
    return shapes.map((meld, index) => {
        const remaining = shapes.slice(index);
        const along =
            end -
            sum(remaining.map((shape) => shape.units)) * LYING_Y_SHARE * tile -
            (remaining.length - 1) * gap;
        return {
            along,
            depth: meld.depth * tile,
            end: along + meld.units * LYING_Y_SHARE * tile,
            rise: 0,
            tile,
        };
    });
}

function fitSideMelds(
    shapes: readonly MeldShape[],
    room: SideStripRoom,
    fit: SideFit,
): Omit<LineLayout, "hand"> | null {
    const { handEnd, handGap, rw } = fit;
    const offsets = placeSideMelds(shapes, fit, 0);
    const endLimits = offsets.map((meld) => {
        const limit = meld.depth < SHALLOW_DEPTH * rw ? room.line : room.deepLine;
        return limit - meld.end;
    });
    let end = Math.min(...endLimits);
    const minimumEnd = Math.max(...offsets.map((meld) => handEnd + handGap - meld.along));
    while (end + LAYOUT_EPSILON >= minimumEnd) {
        const melds = placeSideMelds(shapes, fit, end);
        let shift = 0;
        for (const meld of melds) {
            for (const obstacle of room.obstacles) {
                if (
                    meld.depth > obstacle.depth + LAYOUT_EPSILON &&
                    meld.along < obstacle.to - LAYOUT_EPSILON &&
                    meld.end > obstacle.from + LAYOUT_EPSILON
                ) {
                    shift = Math.max(shift, meld.end - obstacle.from);
                }
            }
        }
        if (shift === 0) {
            return {
                depth: Math.max(UPRIGHT_DEPTH * rw, ...melds.map((meld) => meld.depth)),
                melds,
            };
        }
        end -= shift;
    }
    return null;
}

function getTileCandidates(rw: number, floor: number): readonly number[] {
    const largest = Math.max(floor, rw);
    return Array.from({ length: Math.ceil(largest - floor) + 1 }, (_value, step) =>
        Math.max(floor, largest - step),
    );
}

/** The narrower gaps to try, widest first, once the face floor does not fit the line at the room's gap (px). */
function getTighterGaps(gap: number): readonly number[] {
    return Array.from({ length: Math.max(0, Math.ceil(gap - MELD_GAP_TIGHT)) }, (_value, step) =>
        Math.max(MELD_GAP_TIGHT, gap - step - 1),
    );
}

/**
 * Where even the face floor at the tightest gap does not fit the line (a phone box too short to reserve four kans), the
 * melds shrink under the floor, all together, to end on the line beside the hand: a rare dense seat on a short box
 * takes smaller meld faces, never a smaller river tile and never a meld past its line over the own row or the board's
 * edge.
 */
function shrunkSideMelds(
    shapes: readonly MeldShape[],
    room: SideStripRoom,
    { gap, handEnd, rw }: Omit<SideFit, "handGap" | "tile">,
): Omit<LineLayout, "hand"> {
    const line = Math.min(room.line, room.deepLine);
    const units = sum(shapes.map((shape) => shape.units));
    const tile = Math.max(0, (line - handEnd - shapes.length * gap) / (units * LYING_Y_SHARE));
    const melds = placeSideMelds(shapes, { gap, tile }, line);
    return {
        depth: Math.max(UPRIGHT_DEPTH * rw, ...melds.map((meld) => meld.depth)),
        melds,
    };
}

/**
 * A side hand starts where a full hand stands centred on its line, the same place call after call, nearer the line's
 * start only as far as its melds, laid at the line's end, leave it short (px).
 */
function sideHandStart(
    seat: "left" | "right",
    content: StripContent,
    { line, melds, rooms }: { line: number; melds: readonly MeldPlace[]; rooms: StripRooms },
): number {
    const rw = handTileOf(rooms);
    const gap = sideHandGap(seat, rooms, melds[0]?.tile ?? rw);
    const centred = (line - handLength({ drawn: true, rw, seat, tiles: FULL_HAND_TILES })) / 2;
    const inLine = melds.filter((meld) => meld.rise >= 0);
    const meldsStart = Math.min(Infinity, ...inLine.map((meld) => meld.along));
    const room = meldsStart - gap - reservedHandLength(content, rw, seat);
    return Math.max(0, Math.min(centred, room));
}

/**
 * Side melds form one line toward their owner's right, oldest at the end, at the one size that fits any count of melds,
 * so a call never resizes those laid; the hand centred.
 */
function sideLayout(seat: "left" | "right", content: StripContent, rooms: StripRooms): LineLayout {
    const laid = sideMeldsLayout(seat, content, rooms);
    const hand = sideHandStart(seat, content, {
        line: rooms[seat].handLine ?? rooms[seat].line,
        melds: laid.melds,
        rooms,
    });
    return { ...laid, hand };
}

function sideMeldsLayout(
    seat: "left" | "right",
    content: StripContent,
    rooms: StripRooms,
): Omit<LineLayout, "hand"> {
    const { line, northBehind } = rooms[seat];
    if (content.keepsNorth !== true || northBehind !== true) {
        return sideLineLayout(seat, content, rooms);
    }
    const laid = sideLineLayout(seat, { ...content, keepsNorth: false }, rooms);
    const fullest = sideLineLayout(seat, kansContent(MELD_COUNTS.length), rooms);
    const tile = Math.min(...fullest.melds.map((meld) => meld.tile));
    const north = {
        along: line - LYING_Y_SHARE * tile,
        rise: -(UPRIGHT_DEPTH * tile + rooms.gap),
        tile,
    };
    return { ...laid, melds: [...laid.melds, north] };
}

/** How long a side strip's line must be to hold any count of melds at `tile` and its North's tile (px). */
function sideLineNeed(seat: "left" | "right", rooms: StripRooms, tile: number): number {
    const gap = sideMeldGap(rooms, tile);
    return Math.max(
        ...steadyCounts(true).map(
            (count) =>
                reservedHandLength(kansContent(count), handTileOf(rooms), seat) +
                sideHandGap(seat, rooms, tile) +
                count * gap +
                (count * MELD_UNITS + NORTH_SHAPE.units) * LYING_Y_SHARE * tile,
        ),
    );
}

/** How long the top strip's line must be to hold any count of melds at `tile` and its North's tile (px). */
function topLineNeed(rooms: StripRooms, tile: number): number {
    return Math.max(
        ...steadyCounts(true).map(
            (count) =>
                reservedHandLength(kansContent(count), handTileOf(rooms), "top") +
                (count + 1) * rooms.gap +
                (count * MELD_UNITS + NORTH_SHAPE.units) * tile,
        ),
    );
}

function sideLineLayout(
    seat: "left" | "right",
    content: StripContent,
    rooms: StripRooms,
): Omit<LineLayout, "hand"> {
    const { rw } = rooms;
    const shapes = lineShapes(content);
    if (shapes.length === 0) {
        return { depth: UPRIGHT_DEPTH * rw, melds: [] };
    }
    function fitAt(held: StripContent, tile: number): Omit<LineLayout, "hand"> | null {
        const heldEnd = reservedHandLength(held, handTileOf(rooms), seat);
        return fitSideMelds(lineShapes(held), rooms[seat], {
            gap: sideMeldGap(rooms, tile),
            handEnd: heldEnd,
            handGap: sideHandGap(seat, rooms, tile),
            rw,
            tile,
        });
    }
    const handEnd = reservedHandLength(content, handTileOf(rooms), seat);
    const faceFloor = rooms.floor ?? FACE_FLOOR;
    const tiles = getTileCandidates(rw, faceFloor);
    const steady = tiles.find((tile) =>
        steadyCounts(content.keepsNorth).every(
            (count) => fitAt(kansContent(count, content.keepsNorth), tile) !== null,
        ),
    );
    for (const tile of steady === undefined ? tiles : [steady, ...tiles]) {
        const layout = fitAt(content, tile);
        if (layout) {
            return layout;
        }
    }
    const floor = { handEnd, rw, tile: faceFloor };
    for (const gap of getTighterGaps(rooms.gap)) {
        const layout = fitSideMelds(shapes, rooms[seat], { ...floor, gap, handGap: gap });
        if (layout) {
            return layout;
        }
    }
    return shrunkSideMelds(shapes, rooms[seat], {
        gap: Math.min(rooms.gap, MELD_GAP_TIGHT),
        handEnd,
        rw,
    });
}

/** How deep a top strip's stack is drawn, in its tiles' widths: its two slots and the edge the nearer tile shows below. */
const STACK_PAINTED_DEPTH = STACKED_DEPTH * LYING_Y_SHARE + LYING_BODY.edge;

/** The top strip's melds' tile and gap on a line, and how far along it they end. */
interface TopMeldLine extends MeldLine {
    readonly end: number;
}

/** The largest tile that `held` leaves its melds on a top line `room` long, their gaps `gap` wide (px). */
function topLineTile(held: StripContent, rw: number, { gap, room }: TopLineRoom): number {
    const shapes = lineShapes(held);
    const units = sum(shapes.map((shape) => shape.units));
    const hand = reservedHandLength(held, rw, "top");
    return (room - hand - shapes.length * gap) / Math.max(units, 1);
}

interface TopLineRoom {
    readonly gap: number;
    readonly room: number;
}

function placeTopMelds(
    shapes: readonly MeldShape[],
    { end, gap, tile }: TopMeldLine,
): readonly MeldPlace[] {
    return shapes.map((_shape, index) => {
        const remaining = shapes.slice(index);
        const units = sum(remaining.map((shape) => shape.units));
        return { along: end - (units * tile + (remaining.length - 1) * gap), rise: 0, tile };
    });
}

/**
 * The top strip's melds' line `room` long: at the one size that fits any count of melds, so a call never resizes those
 * laid, and a kan's stack ends above the river's third row, never under the face floor. Where the floor does not fit beside the hand at the room's gap, the melds close their gaps at the floor,
 * else shrink under it at the tightest gap, as a side strip's do.
 */
function topMeldLine(content: StripContent, rooms: StripRooms, room: number): MeldLine {
    const { gap, rw } = rooms;
    const floor = rooms.floor ?? FACE_FLOOR;
    function fit(lineGap: number): number {
        return topLineTile(content, handTileOf(rooms), { gap: lineGap, room });
    }
    if (fit(gap) >= floor) {
        const steady = steadyCounts(content.keepsNorth).map((count) =>
            topLineTile(kansContent(count, content.keepsNorth), handTileOf(rooms), { gap, room }),
        );
        const clear = rooms.top.depth / STACK_PAINTED_DEPTH;
        return { gap, tile: Math.max(floor, Math.min(rw, clear, fit(gap), ...steady)) };
    }
    const closed = getTighterGaps(gap).find((tighter) => fit(tighter) >= floor);
    if (closed !== undefined) {
        return { gap: closed, tile: floor };
    }
    const tightest = Math.min(gap, MELD_GAP_TIGHT);
    return { gap: tightest, tile: Math.max(0, fit(tightest)) };
}

/**
 * The top strip's melds in one line from its end, at one size (`topMeldLine`). Where the line's inset moves its melds
 * in, they keep the whole line's size and slide while a drawn tile still fits beside the hand, else they take the inset
 * line's.
 */
function topLayout(content: StripContent, rooms: StripRooms): LineLayout {
    const { top } = rooms;
    const rw = handTileOf(rooms);
    const shapes = lineShapes(content);
    const units = shapes.map((shape) => shape.units);
    const count = units.length;
    const room = top.anchor - top.start;
    const slid = room - (top.inset ?? 0);
    const handLen = reservedHandLength(content, rw, "top");
    const drawnHand = handLength({
        drawn: true,
        rw,
        seat: "top",
        tiles: content.hand - (content.drawn ? 1 : 0) + 1,
    });
    const whole = topMeldLine(content, rooms, room);
    const kept =
        slid - sum(units) * whole.tile - Math.max(0, count - 1) * whole.gap >=
        drawnHand + whole.gap;
    const line = kept ? whole : topMeldLine(content, rooms, slid);
    const end = handLen + Math.max(line.gap, slid - handLen);
    return { depth: 0, hand: 0, melds: placeTopMelds(shapes, { ...line, end }) };
}

function stripLayout(seat: StripSeat, content: StripContent, rooms: StripRooms): StripLayout {
    const laid = seat === "top" ? topLayout(content, rooms) : sideLayout(seat, content, rooms);
    return {
        ...laid,
        melds: laid.melds.slice(0, content.melds.length),
        north: laid.melds[content.melds.length] ?? null,
    };
}

function placeLengths(name: string, { along, rise, tile }: MeldPlace): [string, number][] {
    return [
        [`${name}-along`, along],
        [`${name}-tile`, tile],
        [`${name}-rise`, rise],
    ];
}

/** A strip's layout as lengths (px): its melds, its Norths and a side strip's depth as drawn. */
function seatLengths(
    seat: StripSeat,
    { depth, hand, melds, north }: StripLayout,
): [string, number][] {
    const places = [
        ...melds.flatMap((meld, index) => placeLengths(`${seat}-meld-${index}`, meld)),
        ...(north === null ? [] : placeLengths(`${seat}-north`, north)),
    ];
    const frame: Record<StripSeat, [string, number][]> = {
        left: [
            ["left-depth", depth],
            ["left-hand-along", hand],
        ],
        right: [
            ["right-depth", depth],
            ["right-hand-along", hand],
        ],
        top: [],
    };
    return [...frame[seat], ...places];
}

/** The strips' layouts as the lengths their stylesheet places them from, by seat (px). */
function stripLengths(
    rooms: StripRooms,
    contents: Readonly<Record<StripSeat, StripContent>>,
): Readonly<Record<string, number>> {
    return Object.fromEntries(
        (["left", "top", "right"] as const).flatMap((seat) =>
            seatLengths(seat, stripLayout(seat, contents[seat], rooms)),
        ),
    );
}

/** What the own melds keep before the row's end for rounding (px). */
const OWN_MELDS_SLACK = 2;

/**
 * The own row from the hand's start (px): its width to the board's edge, its hand's tile and river gap, and its melds'
 * largest tile.
 */
interface OwnRow {
    readonly width: number;
    readonly ow: number;
    readonly gap: number;
    readonly cap: number;
    readonly keepsNorth?: boolean;
}

/** The largest tile (px) at which `count` own melds `units` long fit beside the hand at its fullest, never under the face floor. */
function ownMeldFit(
    { cap, gap, keepsNorth, ow, width }: OwnRow,
    { count, units }: Readonly<Record<"count" | "units", number>>,
): number {
    const tiles = FULL_HAND_TILES - TILES_PER_MELD * count;
    const hand = tiles * ow + (tiles - 1) * (ow / TILE_UNITS) + 2 * OWN_DRAWN_GAP * ow;
    const north = keepsNorth === true ? NORTH_SHAPE.units : 0;
    const gaps = (count - 1 + north) * (gap + MELD_GAP_EXTRA) + OWN_MELDS_SLACK;
    return Math.max(FACE_FLOOR, Math.min(cap, (width - hand - gaps) / (count * units + north)));
}

/** The own melds' one tile, at which any count of them fits beside the hand, so no call resizes those laid. */
function ownMeldTile(row: OwnRow): number {
    return Math.min(...MELD_COUNTS.map((count) => ownMeldFit(row, { count, units: MELD_UNITS })));
}

export {
    drawnGap,
    handLength,
    ownMeldFit,
    ownMeldTile,
    sideLineNeed,
    stripLayout,
    stripLengths,
    topLineNeed,
};
export type {
    MeldShape,
    MeldPlace,
    SideStripRoom,
    StripContent,
    StripLayout,
    StripRooms,
    StripSeat,
    StripObstacle,
    TopStripRoom,
};
