import {
    FACE_FLOOR,
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    SIDE_EDGE_SHARE,
    SIDE_LANE_GAP,
    TILE_ASPECT,
} from "./board-constants";
import { type BoardGeometry, shellTracks } from "./board-geometry";
import { PLATE_GAP } from "./board-geometry-controls";
import { fitCallButtons, phoneCallsEnd, phoneTimer } from "./board-geometry-decisions";
import { type BoardRect, type BoardSlots } from "./board-geometry-frame";
import { fullReach, sideLane } from "./board-geometry-table";
import { ownGapLengths, ownHandWidth, ownTileWithin } from "./own-hand";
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

/** What a North keeps clear of a control or the felt's edge, and at least where the room is short (px). */
const AIR = 4;
const LEAST_AIR = 2;

/** The steps the opponents' tile is tried at (px). */
const TILE_STEP = 0.5;

const LYING_DEPTH = TILE_ASPECT * LYING_Y_SHARE;
const STRIP_SEATS: readonly StripSeat[] = ["left", "right", "top"];

/** A board's lengths by name, those it has not named none. */
function lengthsOf({ lengths }: BoardGeometry): (name: string) => number {
    return (name) => lengths[name] ?? 0;
}

function tableFoot(board: BoardGeometry): number {
    return board.lengths["table-h"] ?? board.box.height;
}

/** The cog and the leave button on its left where they stand on a desktop's felt, not in a bar or over the table. */
function cornerOnFelt({
    areas: { corner },
    arrangement,
    family,
    lengths,
}: BoardGeometry): BoardRect | null {
    const cog = lengths["menu-size"] ?? 0;
    const inTheWay =
        family !== "phone" && arrangement !== "bars" && (lengths["menu-rise"] ?? 0) === 0;
    return corner === undefined || !inTheWay
        ? null
        : {
              ...corner,
              bottom: corner.top + cog,
              left: Math.min(corner.right - cog, lengths["leave-left"] ?? Infinity),
          };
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
    const short = ownHandWidth(at("ow")) + ownNorthLength(board) + 2 * AIR - (right - left);
    const past = Math.max(
        0,
        Math.min(
            short / 2,
            (railSwitches?.left ?? left) - AIR,
            board.box.width - AIR - at("menu-size") - AIR - right,
        ),
    );
    const switchesLeft = Math.floor((railSwitches?.left ?? left) - past);
    return {
        ...board,
        areas:
            railSwitches === null
                ? board.areas
                : {
                      ...board.areas,
                      switches: {
                          ...railSwitches,
                          left: switchesLeft,
                          right: switchesLeft + railSwitches.right - railSwitches.left,
                      },
                  },
        lengths: { ...board.lengths, "felt-left": left - past, "felt-right": right + past },
    };
}

/** Where the own row may lie across the board (px). */
function ownRowSpan(board: BoardGeometry): Readonly<Record<"from" | "to", number>> {
    const at = lengthsOf(board);
    if (board.family === "phone") {
        return { from: Math.ceil(at("felt-left") + LEAST_AIR), to: at("felt-right") - LEAST_AIR };
    }
    const stickers = board.lengths["stickers-top"];
    const button =
        board.arrangement !== "bars" &&
        stickers !== undefined &&
        stickers < at("hand-top") + at("oh");
    return {
        from: Math.ceil(at("own-start") - SIDE_LANE_GAP),
        to: button ? at("stickers-left") - LEAST_AIR : at("col-right") - AIR,
    };
}

/** The own row with its Norths' place in the board's corner, its melds beside them: moved left only as far as its full hand needs, its hand's tile smaller only where that is not enough. */
function extendOwnRow(board: BoardGeometry, hand: BoardRect): BoardGeometry {
    const at = lengthsOf(board);
    const { from, to } = ownRowSpan(board);
    const north = ownNorthLength(board);
    const ow = ownTileWithin(to - from - north, at("ow"));
    const wanted = Math.min(at("own-start"), to - north - ownHandWidth(ow));
    const left = Math.max(from, Math.floor(wanted));
    const oh = ow * TILE_ASPECT;
    const top = hand.bottom - oh;
    return {
        ...board,
        areas: { ...board.areas, hand: { bottom: hand.bottom, left, right: to, top } },
        lengths: {
            ...board.lengths,
            ...Object.fromEntries(ownGapLengths(ow)),
            "hand-top": top,
            oh,
            ow,
            "own-row-w": to - left,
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

/** A desktop's cog and leave button on the felt moved out of the right strip's lane, whose corner is its seat's Norths', where the top strip's line leaves it the room beside the lane. */
function moveCorner(board: BoardGeometry, rooms: StripRooms): BoardGeometry {
    const at = lengthsOf(board);
    const corner = cornerOnFelt(board);
    const right = at("col-right") - sideLane(rooms.rw);
    const cogLeft = right - at("menu-size");
    const { anchor, start } = rooms.top;
    const topEnd = Math.max(anchor, start + topLineNeed(rooms, steadyTile("top", rooms, false)));
    if (corner === null) {
        return board;
    }
    const left = right - (corner.right - corner.left);
    return topEnd > left - AIR
        ? board
        : {
              ...board,
              areas: { ...board.areas, corner: { ...corner, left: cogLeft, right } },
              lengths: { ...board.lengths, "leave-left": left },
          };
}

/** The opponents' strips as they are being placed: their areas and the rooms their melds are laid out in. */
interface Strips {
    readonly areas: Areas;
    readonly rooms: StripRooms;
}

/** The top strip slid toward the right strip's lane as far as its line with a North needs and the page's button leaves. */
function slideTopStrip(board: BoardGeometry, { areas, rooms }: Strips): Strips {
    const at = lengthsOf(board);
    const { "strip-top": area } = areas;
    if (area === undefined) {
        return { areas, rooms };
    }
    const { anchor, start } = rooms.top;
    const corner = cornerOnFelt(board);
    const last = Math.min(
        at("col-right") - sideLane(rooms.rw),
        corner === null ? Infinity : corner.left - AIR,
    );
    const need = topLineNeed(rooms, steadyTile("top", rooms, false));
    const end = Math.max(anchor, Math.min(last, start + need));
    return {
        areas: { ...areas, "strip-top": { ...area, right: end } },
        rooms: { ...rooms, top: { ...rooms.top, anchor: end } },
    };
}

/** How far down the table a side seat's line may run: clear of the controls in its lane and, the right one's, of the own Norths, or over a phone's own row where its lanes end there. */
function sideSpan(board: BoardGeometry, seat: SideSeat): Readonly<Record<"from" | "to", number>> {
    const at = lengthsOf(board);
    const { furiten, hand, "strip-left": lane, "strip-right": rightLane, switches } = board.areas;
    const edge = SIDE_EDGE_SHARE * at("rw");
    const foot = tableFoot(board);
    if (board.family === "phone" && !rightBesideOwnRow(board)) {
        const overhang = seat === "left" ? edge : 0;
        return { from: at("m"), to: (hand?.top ?? foot) - overhang - LEAST_AIR };
    }
    if (seat === "right") {
        const tile = at("own-meld-tile");
        const corner = cornerOnFelt(board);
        const inLane = corner !== null && rightLane !== undefined && corner.right > rightLane.left;
        return {
            from: inLane ? corner.bottom + AIR : at("m"),
            to:
                (hand?.bottom ?? foot) -
                LYING_DEPTH * tile -
                at("own-meld-lift") -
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

/** A side strip, slid within its span to hold any count of melds and a North, its line running on to the corner at its seat's right; its hand stays centred where it was. */
function extendSideStrip(board: BoardGeometry, { areas, rooms }: Strips, seat: SideSeat): Strips {
    const area = areas[`strip-${seat}`];
    if (area === undefined) {
        return { areas, rooms };
    }
    const { from, to } = sideSpan(board, seat);
    const need = sideLineNeed(seat, rooms, steadyTile(seat, rooms, false));
    const held = Math.min(to - from, Math.max(need, rooms[seat].line));
    const origin =
        seat === "left"
            ? Math.max(from, Math.min(area.top, to - held))
            : Math.max(from + held, Math.min(area.bottom, to));
    const line = seat === "left" ? to - origin : origin - from;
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

/** Whether a phone's right strip runs down past the own row's top, beside its Norths. */
function rightBesideOwnRow({ areas: { hand, "strip-right": right } }: BoardGeometry): boolean {
    return (
        hand !== undefined &&
        right !== undefined &&
        right.bottom > hand.top &&
        right.left < hand.right
    );
}

/** The opponents' strips with their Norths' room, a phone's left one as it was where the lanes stand beside the own row. */
function placeStrips(board: BoardGeometry, rooms: StripRooms): Strips {
    const slid = slideTopStrip(board, { areas: board.areas, rooms });
    const strips = extendSideStrip(board, slid, "right");
    return board.family === "phone" && rightBesideOwnRow(board)
        ? strips
        : extendSideStrip(board, strips, "left");
}

/** The largest tile, the river's at most, that every opponent's hand and melds can all take, at any count of melds (px). */
function fitTile(rooms: StripRooms): number {
    const { floor = FACE_FLOOR, rw } = rooms;
    for (let tile = rw; tile > floor; tile -= TILE_STEP) {
        const shared = { ...rooms, rw: tile };
        if (STRIP_SEATS.every((seat) => steadyTile(seat, shared, true) >= tile)) {
            return tile;
        }
    }
    return Math.min(rw, floor);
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
    const right = phoneCallsEnd(at);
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
    const row = moveDecisions(extendOwnRow(widenFelt(board), hand), slots);
    const own = moveCorner(row, board.strips);
    const { areas, rooms } = placeStrips(own, board.strips);
    const tile = fitTile(rooms);
    const strips = { ...rooms, rw: tile };
    const tracks = shellTracks(presentAreas(areas), {
        height: tableFoot(board),
        width: board.box.width,
    });
    return Object.freeze({
        ...own,
        areas: Object.freeze(areas),
        lengths: Object.freeze({
            ...own.lengths,
            dg: drawnGap(tile, "top"),
            "full-reach": fullReach(tile, "left"),
            "opponent-tile": tile,
            "opponent-tile-h": TILE_ASPECT * tile,
            "side-dg": drawnGap(tile, "left"),
        }),
        strips,
        tracks: Object.freeze(tracks),
    });
}
