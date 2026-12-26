import { type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

import {
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    OWN_DRAWN_GAP,
    SIDE_EDGE_SHARE,
    SIDE_LANE_GAP,
    TILE_ASPECT,
    TILE_EDGE_SHARE,
    TILE_UNITS,
} from "./board-constants";
import { type BoardGeometry, shellTracks } from "./board-geometry";
import { PLATE_GAP } from "./board-geometry-controls";
import { fitCallButtons, ownThirteenthEnd, phoneTimer } from "./board-geometry-decisions";
import { type BoardRect, type BoardSlots } from "./board-geometry-frame";
import { HAND_TILES, fullReach, sideLane } from "./board-geometry-table";
import {
    type SideStripRoom,
    type StripRooms,
    type StripSeat,
    drawnGap,
    kansContent,
    sideLineNeed,
    steadyCounts,
    stripLayout,
    topLineNeed,
} from "./strip-layout";

type SideSeat = Exclude<StripSeat, "top">;
type Areas = BoardGeometry["areas"];

/** A full own hand's width in own tiles, its drawn tile apart. */
const OWN_HAND = HAND_TILES + (HAND_TILES - 1) / TILE_UNITS + OWN_DRAWN_GAP;

/** What a North keeps clear of a control or the felt's edge, and at least where the room is short (px). */
const AIR = 4;
const LEAST_AIR = 2;

/** The Norths' count: its text by its tile and at least (px), and its label's width and half height in that text. */
const COUNT_TEXT_SHARE = 0.42;
const COUNT_TEXT_LEAST = 11;
const COUNT_WIDTH = 1.9;
const COUNT_HALF_HEIGHT = 0.625;

/** How much of its text the count's label laps over its tile's edge, the top one more, over the left plate's corner. */
const COUNT_LAP = 0.2;
const TOP_COUNT_LAP = 0.45;

/** The steps an opponents' hand's tile is tried at, down to the least share of the river tile (px). */
const HAND_STEP = 0.5;
const HAND_LEAST = 0.9;

const LYING_DEPTH = TILE_ASPECT * LYING_Y_SHARE;
const STRIP_SEATS: readonly StripSeat[] = ["left", "right", "top"];

/** A board's lengths by name, those it has not named none. */
function lengthsOf({ lengths }: BoardGeometry): (name: string) => number {
    return (name) => lengths[name] ?? 0;
}

function tableFoot(board: BoardGeometry): number {
    return board.lengths["table-h"] ?? board.box.height;
}

function countText(tile: number): number {
    return Math.max(COUNT_TEXT_LEAST, COUNT_TEXT_SHARE * tile);
}

/** The own row's end past its hand or melds that its Norths take: a gap and their tile. */
function ownNorthLength(board: BoardGeometry): number {
    const at = lengthsOf(board);
    return at("g") + MELD_GAP_EXTRA + at("own-meld-tile");
}

/** A phone's felt widened into its rails, both sides alike, as far as a full own row with its Norths needs and its buttons leave. */
function widenFelt(board: BoardGeometry): BoardGeometry {
    const at = lengthsOf(board);
    const { switches } = board.areas;
    if (board.family !== "phone") {
        return board;
    }
    const left = at("felt-left");
    const right = at("felt-right");
    const railSwitches = switches !== undefined && switches.right <= left ? switches : null;
    const short = OWN_HAND * at("ow") + ownNorthLength(board) + 2 * AIR - (right - left);
    const past = Math.max(
        0,
        Math.min(
            short / 2,
            (railSwitches?.left ?? left) - AIR,
            board.box.width - AIR - at("menu-size") - AIR - right,
        ),
    );
    return {
        ...board,
        areas:
            railSwitches === null
                ? board.areas
                : {
                      ...board.areas,
                      switches: {
                          ...railSwitches,
                          left: railSwitches.left - past,
                          right: railSwitches.right - past,
                      },
                  },
        lengths: { ...board.lengths, "felt-left": left - past, "felt-right": right + past },
    };
}

/** Where the own row may lie across the board (px). */
function ownRowSpan(board: BoardGeometry): Readonly<Record<"from" | "to", number>> {
    const at = lengthsOf(board);
    if (board.family === "phone") {
        return { from: at("felt-left") + LEAST_AIR, to: at("felt-right") - LEAST_AIR };
    }
    const stickers = board.lengths["stickers-top"];
    const button =
        board.arrangement !== "bars" &&
        stickers !== undefined &&
        stickers < at("hand-top") + at("oh");
    return {
        from: at("own-start") - SIDE_LANE_GAP,
        to: button ? at("stickers-left") - LEAST_AIR : at("col-right") - AIR,
    };
}

/** The own row with its Norths' place at its end: moved within its span to hold both, its hand's tile smaller only where it cannot. */
function extendOwnRow(board: BoardGeometry, hand: BoardRect): BoardGeometry {
    const at = lengthsOf(board);
    const { from, to } = ownRowSpan(board);
    const north = ownNorthLength(board);
    const ow = Math.min(at("ow"), Math.floor((to - from - north) / OWN_HAND));
    const width = OWN_HAND * ow + north;
    const left = Math.max(from, Math.min(at("own-start"), to - width));
    const oh = ow * TILE_ASPECT;
    const top = hand.bottom - oh;
    return {
        ...board,
        areas: { ...board.areas, hand: { bottom: hand.bottom, left, right: left + width, top } },
        lengths: {
            ...board.lengths,
            "hand-top": top,
            oh,
            ow,
            "own-row-w": width,
            "own-start": left,
        },
    };
}

/** The least tile a seat's melds take at any count of kans beside a hand at its turn, its Norths' too where it `keepsNorth`. */
function steadyTile(seat: StripSeat, rooms: StripRooms, keepsNorth: boolean): number {
    const tiles = steadyCounts(true).flatMap((count) => {
        const { melds, north } = stripLayout(seat, kansContent(count, keepsNorth), rooms);
        return [...melds, ...(north === null ? [] : [north])].map(({ tile }) => tile);
    });
    return Math.min(...tiles);
}

/** The opponents' strips as they are being placed: their areas and the rooms their melds are laid out in. */
interface Strips {
    readonly areas: Areas;
    readonly rooms: StripRooms;
}

/** The top strip slid toward the right strip's lane as far as its line with a North needs and the page's button leaves. */
function slideTopStrip(board: BoardGeometry, { areas, rooms }: Strips): Strips {
    const at = lengthsOf(board);
    const { corner, "strip-top": area } = areas;
    if (area === undefined) {
        return { areas, rooms };
    }
    const { anchor, start } = rooms.top;
    const button =
        corner === undefined || board.family === "phone" || board.arrangement === "bars"
            ? Infinity
            : corner.right - at("menu-size") - AIR;
    const last = Math.min(at("col-right") - sideLane(rooms.rw), button);
    const need = topLineNeed(rooms, steadyTile("top", rooms, false));
    const end = Math.max(anchor, Math.min(last, start + need));
    return {
        areas: { ...areas, "strip-top": { ...area, right: end } },
        rooms: { ...rooms, top: { ...rooms.top, anchor: end } },
    };
}

/** How far down the table a desktop's side seat's line may run: clear of the controls in its lane and, the right one's, of the own Norths. */
function sideSpan(board: BoardGeometry, seat: SideSeat): Readonly<Record<"from" | "to", number>> {
    const at = lengthsOf(board);
    const {
        corner,
        furiten,
        hand,
        "strip-left": lane,
        "strip-right": rightLane,
        switches,
    } = board.areas;
    const edge = SIDE_EDGE_SHARE * at("rw");
    const foot = tableFoot(board);
    if (seat === "right") {
        const tile = at("own-meld-tile");
        const count = board.family === "phone" ? 2 * COUNT_HALF_HEIGHT * countText(tile) : 0;
        const cogInLane =
            corner !== undefined &&
            rightLane !== undefined &&
            corner.right - at("menu-size") < rightLane.right;
        return {
            from: cogInLane ? corner.top + at("menu-size") + AIR : at("m"),
            to:
                (hand?.bottom ?? foot) -
                LYING_DEPTH * tile -
                at("own-meld-lift") -
                count -
                edge -
                LEAST_AIR,
        };
    }
    const foots = [switches, furiten].flatMap((control) =>
        control !== undefined && lane !== undefined && control.left < lane.right
            ? [control.top - AIR]
            : [],
    );
    const countersOverLane =
        lane !== undefined &&
        at("counters-x") < lane.right &&
        at("counters-x") + at("counters-w") > lane.left;
    return {
        from: countersOverLane ? at("counters-top") + at("counters-h") + PLATE_GAP : 0,
        to: Math.min(foot, ...(board.arrangement === "bars" ? [] : foots)) - edge,
    };
}

/** A desktop's side strip, its line as long as any count of melds and a North need, slid within its span to hold them; its hand stays centred where it was. */
function extendSideStrip(board: BoardGeometry, { areas, rooms }: Strips, seat: SideSeat): Strips {
    const area = areas[`strip-${seat}`];
    if (area === undefined) {
        return { areas, rooms };
    }
    const { from, to } = sideSpan(board, seat);
    const need = sideLineNeed(seat, rooms, steadyTile(seat, rooms, false));
    const line = Math.min(to - from, Math.max(need, rooms[seat].line));
    const origin =
        seat === "left"
            ? Math.max(from, Math.min(area.top, to - line))
            : Math.max(from + line, Math.min(area.bottom, to));
    const handLine = 2 * Math.abs((area.top + area.bottom) / 2 - origin);
    const room: SideStripRoom = { handLine, line, obstacles: [] };
    return {
        areas: {
            ...areas,
            [`strip-${seat}`]: { ...area, [seat === "left" ? "top" : "bottom"]: origin },
        },
        rooms: { ...rooms, [seat]: room },
    };
}

/** Whether a phone's side strips' Norths and count fit behind their lines' ends, on the felt past the table column. */
function fitsBehind(board: BoardGeometry, { areas, rooms }: Strips): boolean {
    const at = lengthsOf(board);
    const { "strip-left": left, switches } = areas;
    const tile = steadyTile("left", rooms, false);
    const depth = TILE_ASPECT * tile + rooms.gap + COUNT_WIDTH * countText(tile);
    const underSwitches =
        left !== undefined &&
        switches !== undefined &&
        switches.right > left.left - depth &&
        switches.bottom > left.bottom - LYING_Y_SHARE * tile - AIR &&
        switches.top < left.bottom + TILE_EDGE_SHARE * tile;
    return (
        !underSwitches &&
        depth <= at("col-left") - at("felt-left") &&
        depth <= at("felt-right") - at("col-right")
    );
}

/** Whether a phone's right strip runs down past the own row's top, beside its Norths. */
function rightBesideOwnRow({ areas }: Strips, { areas: { hand } }: BoardGeometry): boolean {
    const right = areas["strip-right"];
    return (
        hand !== undefined &&
        right !== undefined &&
        right.bottom > hand.top &&
        right.left < hand.right
    );
}

function placeStrips(board: BoardGeometry, rooms: StripRooms): Strips {
    const strips = slideTopStrip(board, { areas: board.areas, rooms });
    if (board.family !== "phone") {
        return extendSideStrip(board, extendSideStrip(board, strips, "left"), "right");
    }
    if (rightBesideOwnRow(strips, board)) {
        return extendSideStrip(board, strips, "right");
    }
    const northBehind = fitsBehind(board, strips);
    return {
        ...strips,
        rooms: {
            ...strips.rooms,
            left: { ...strips.rooms.left, northBehind },
            right: { ...strips.rooms.right, northBehind },
        },
    };
}

/** The opponents' hands' tile at which neither they nor any seat's melds give up more of their size `without` Norths than they must (px). */
function fitHandTile(rooms: StripRooms, without: StripRooms): number {
    const { rw } = rooms;
    const melds = STRIP_SEATS.map((seat) => steadyTile(seat, without, false));
    function leastKept(handTile: number): number {
        const kept = STRIP_SEATS.map(
            (seat, index) =>
                steadyTile(seat, { ...rooms, handTile }, true) / (melds[index] ?? Infinity),
        );
        return Math.min(handTile / rw, ...kept);
    }
    let best = { kept: leastKept(rw), tile: rw };
    for (
        let tile = rw - HAND_STEP;
        tile / rw > Math.max(best.kept, HAND_LEAST);
        tile -= HAND_STEP
    ) {
        const kept = leastKept(tile);
        best = kept > best.kept ? { kept, tile } : best;
    }
    return best.tile;
}

/**
 * Where the middle of a seat's count stands from its tile's corner in its frame, along its line and toward the table,
 * its text's size and its label's box (px).
 */
type CountPlace = Readonly<Record<"along" | "height" | "inward" | "text" | "width", number>>;

function placeCount(text: number, along: number, inward: number): CountPlace {
    return {
        along,
        height: 2 * COUNT_HALF_HEIGHT * text,
        inward,
        text,
        width: COUNT_WIDTH * text,
    };
}

/** Where a count beside the own North may run to: the table column's edge, or a control standing in that corner (px). */
function ownCornerEnd(board: BoardGeometry): number {
    const at = lengthsOf(board);
    const stickers = board.lengths["stickers-top"];
    const foot = at("hand-top") + at("oh");
    const inCorner =
        stickers !== undefined && stickers < foot + at("own-meld-tile") * TILE_EDGE_SHARE;
    return Math.min(at("col-right"), inCorner ? at("stickers-left") - LEAST_AIR : Infinity);
}

/** The own count: beside its tile where the corner under the right strip holds it, else over it, a desktop's from the end of its hand or melds, off the right hand. */
function ownCountPlace(board: BoardGeometry): CountPlace {
    const at = lengthsOf(board);
    const tile = at("own-meld-tile");
    const text = countText(tile);
    const end = (board.areas.hand?.right ?? 0) + (COUNT_WIDTH - COUNT_LAP) * text;
    if (board.family !== "phone" && end <= ownCornerEnd(board)) {
        const beside = tile + (COUNT_WIDTH / 2 - COUNT_LAP) * text;
        return placeCount(text, beside, (LYING_DEPTH * tile) / 2);
    }
    const offHand = (COUNT_WIDTH / 2) * text - at("g") - 1;
    const over = LYING_DEPTH * tile + (COUNT_HALF_HEIGHT - COUNT_LAP) * text;
    return placeCount(text, board.family === "phone" ? tile / 2 : offHand, over);
}

/** An opponent's count: on its tile's side toward the table, a tile's behind its line away from it, and the left one's back over its tile where the own hand stands beside it. */
function countPlace(seat: StripSeat, { areas, rooms }: Strips): CountPlace {
    const tile = steadyTile(seat, rooms, true);
    const text = countText(tile);
    if (seat === "top") {
        const depth = (LYING_DEPTH + LYING_BODY.edge) * tile;
        const offLeftLane = tile + LEAST_AIR - (COUNT_WIDTH / 2) * text;
        return placeCount(
            text,
            Math.min(tile / 2, offLeftLane),
            depth + (COUNT_HALF_HEIGHT - TOP_COUNT_LAP) * text,
        );
    }
    const middle = (LYING_Y_SHARE * tile) / 2;
    const past = (COUNT_WIDTH / 2 - COUNT_LAP) * text;
    if (rooms[seat].northBehind === true) {
        return placeCount(text, middle, -past);
    }
    const { hand, "strip-left": lane } = areas;
    const besideHand =
        seat === "left" &&
        hand !== undefined &&
        lane !== undefined &&
        lane.top + rooms.left.line > hand.top;
    const room = besideHand ? hand.left - lane.left - 1 - (COUNT_WIDTH / 2) * text : Infinity;
    return placeCount(text, middle, Math.min(TILE_ASPECT * tile + past, room));
}

/** Every seat's count's place as the lengths its stylesheet reads (px). */
function countLengths(board: BoardGeometry, strips: Strips): Readonly<Record<string, number>> {
    const places: Readonly<Record<SeatPosition, CountPlace>> = {
        bottom: ownCountPlace(board),
        left: countPlace("left", strips),
        right: countPlace("right", strips),
        top: countPlace("top", strips),
    };
    const lengths = Object.entries(places).flatMap(([seat, place]) =>
        Object.entries(place).map(
            ([name, length]) => [`norths-count-${seat}-${name}`, length] as const,
        ),
    );
    return Object.fromEntries(lengths);
}

function presentAreas(areas: Areas): Readonly<Record<string, BoardRect>> {
    return Object.fromEntries(
        Object.entries(areas).flatMap(([name, area]) => (area === undefined ? [] : [[name, area]])),
    );
}

/** A phone's decisions ending at the own hand's thirteenth tile where it now stands, starting as much further left as the left lane leaves, their buttons fitted again and their timer over the drawn tile. */
function moveDecisions(board: BoardGeometry, slots: BoardSlots): BoardGeometry {
    const { actions } = board.areas;
    if (board.family !== "phone" || slots.band === "replay" || actions === undefined) {
        return board;
    }
    const at = lengthsOf(board);
    const right = ownThirteenthEnd(at);
    const laneEnd = at("col-left") + sideLane(at("rw"));
    const left = Math.min(actions.left, Math.max(laneEnd, actions.left + right - actions.right));
    const band = { ...actions, left, right };
    const timer = phoneTimer(at);
    return {
        ...board,
        areas: { ...board.areas, actions: band },
        lengths: {
            ...board.lengths,
            ...Object.fromEntries(
                fitCallButtons({ at, frame: { family: board.family, slots } }, band),
            ),
            "actions-left": left,
            "actions-right": board.box.width - right,
            "timer-shift": timer.right - right,
            "timer-w": timer.right - timer.left,
        },
    };
}

/** A board with a place for every seat's set-aside Norths, one tile past the far end of its melds, held from the round's start. */
export function norths(board: BoardGeometry, slots: BoardSlots): BoardGeometry {
    const { hand } = board.areas;
    if (board.lengths["rw"] === undefined || board.strips === null || hand === undefined) {
        return board;
    }
    const own = moveDecisions(extendOwnRow(widenFelt(board), hand), slots);
    const { areas, rooms } = placeStrips(own, board.strips);
    const handTile = fitHandTile(rooms, board.strips);
    const strips = { ...rooms, handTile };
    const tracks = shellTracks(presentAreas(areas), {
        height: tableFoot(board),
        width: board.box.width,
    });
    return Object.freeze({
        ...own,
        areas: Object.freeze(areas),
        lengths: Object.freeze({
            ...own.lengths,
            ...countLengths(own, { areas, rooms: strips }),
            dg: drawnGap(handTile, "top"),
            "full-reach": fullReach(handTile, "left"),
            "opponent-tile": handTile,
            "opponent-tile-h": TILE_ASPECT * handTile,
            "side-dg": drawnGap(handTile, "left"),
        }),
        strips,
        tracks: Object.freeze(tracks),
    });
}
