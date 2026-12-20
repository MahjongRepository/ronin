import { type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

import { FACE_FLOOR, LYING_Y_SHARE, SIDE_EDGE_SHARE, TILE_ASPECT } from "./board-constants";
import { type BoardGeometry, shellTracks } from "./board-geometry";
import { type BoardRect } from "./board-geometry-frame";
import { pillBox } from "./table-view";

const NORTHS = 4;
const PAIR = 2;

const NORTHS_BY_RIVER = 0.75;
const PLATE_CLEAR_BY_RIVER = 0.6;
const PLATE_CLEAR_LEAST = 8;
const GAP_LEAST = 3;

const DECISIONS_OVER_HAND = 6;
const TALLEST_BUTTON_BY_DECISION = 1.06;

const EDGE = LYING_BODY.edge;

interface Surroundings {
    readonly board: BoardGeometry;
    readonly at: (name: string) => number;
    readonly gap: number;
    readonly plateClear: number;
    readonly hand: BoardRect;
    readonly left: BoardRect;
    readonly right: BoardRect;
    readonly top: BoardRect;
}

interface Rack {
    readonly area: BoardRect;
    readonly inLine: number;
}

function surroundingsOf(board: BoardGeometry): Surroundings | null {
    const { hand, "strip-left": left, "strip-right": right, "strip-top": top } = board.areas;
    if (hand === undefined || left === undefined || right === undefined || top === undefined) {
        return null;
    }
    function at(name: string): number {
        return board.lengths[name] ?? 0;
    }
    return {
        at,
        board,
        gap: Math.max(GAP_LEAST, at("g") / 2),
        hand,
        left,
        plateClear: Math.max(PLATE_CLEAR_LEAST, PLATE_CLEAR_BY_RIVER * at("rw")),
        right,
        top,
    };
}

function uprightWidth(tile: number, inLine: number): number {
    return inLine * tile;
}

function uprightHeight(tile: number, inLine: number): number {
    return (NORTHS / inLine) * TILE_ASPECT * LYING_Y_SHARE * tile;
}

function sidewaysWidth(tile: number, inLine: number): number {
    return (NORTHS / inLine) * TILE_ASPECT * tile;
}

function sidewaysHeight(tile: number, inLine: number): number {
    return inLine * LYING_Y_SHARE * tile;
}

function tableEnds({ board }: Surroundings): { readonly bottom: number; readonly right: number } {
    const { box, lengths } = board;
    return {
        bottom: lengths["table-h"] ?? box.height,
        right: Math.min(box.width, lengths["felt-right"] ?? box.width),
    };
}

function decisionRowTop({ at, hand }: Surroundings): number {
    return (
        hand.top -
        at("own-meld-rise") -
        DECISIONS_OVER_HAND -
        TALLEST_BUTTON_BY_DECISION * at("decision-h")
    );
}

function ownRowEnd({ board, plateClear }: Surroundings): number {
    return pillBox(board, "right").left - plateClear;
}

function rightRiverFoot({ at }: Surroundings): number {
    return at("cy") + at("h") - at("river-right-lift") + EDGE * at("rw");
}

function ownRack(around: Surroundings, tile: number): Rack {
    const { at, board, gap, hand } = around;
    if (board.arrangement === "corner") {
        const left = hand.right + gap;
        const bottom = (board.lengths["stickers-top"] ?? hand.bottom) - gap - EDGE * tile;
        return {
            area: {
                bottom,
                left,
                right: left + uprightWidth(tile, PAIR),
                top: bottom - uprightHeight(tile, PAIR),
            },
            inLine: PAIR,
        };
    }
    const right = ownRowEnd(around);
    const left = right - uprightWidth(tile, NORTHS);
    const height = uprightHeight(tile, NORTHS);
    const overDecisions = decisionRowTop(around) - gap - EDGE * tile - height;
    const top =
        left < at("reach-right")
            ? Math.max(overDecisions, rightRiverFoot(around) + gap)
            : overDecisions;
    return { area: { bottom: top + height, left, right, top }, inLine: NORTHS };
}

function topRackCorner({ at, board, gap, plateClear, top }: Surroundings): {
    readonly left: number;
    readonly top: number;
} {
    return {
        left: pillBox(board, "left").right + plateClear,
        top: top.bottom + EDGE * at("rw") + gap,
    };
}

function topRack(around: Surroundings, tile: number): Rack {
    const { left, top } = topRackCorner(around);
    return {
        area: {
            bottom: top + uprightHeight(tile, NORTHS),
            left,
            right: left + uprightWidth(tile, NORTHS),
            top,
        },
        inLine: NORTHS,
    };
}

function tilesInLineWithin(room: number, tile: number): number {
    return sidewaysHeight(tile, NORTHS) + EDGE * tile <= room ? NORTHS : PAIR;
}

function rightRack({ board, gap, plateClear, right: strip }: Surroundings, tile: number): Rack {
    const right = strip.left - gap;
    const top = Math.max(strip.top, pillBox(board, "top").bottom + plateClear);
    const inLine = tilesInLineWithin(pillBox(board, "right").top - gap - top, tile);
    return {
        area: {
            bottom: top + sidewaysHeight(tile, inLine),
            left: right - sidewaysWidth(tile, inLine),
            right,
            top,
        },
        inLine,
    };
}

function sideStripFoot({ at }: Surroundings, strip: BoardRect): number {
    return strip.bottom + SIDE_EDGE_SHARE * at("rw");
}

function leftRack(around: Surroundings, tile: number): Rack {
    const { board, gap, left: strip, plateClear } = around;
    const foot = sideStripFoot(around, strip);
    if (board.arrangement === "pocket") {
        const top = foot + gap;
        return {
            area: {
                bottom: top + sidewaysHeight(tile, PAIR),
                left: strip.left,
                right: strip.left + sidewaysWidth(tile, PAIR),
                top,
            },
            inLine: PAIR,
        };
    }
    const left = strip.right + gap;
    const head = pillBox(board, "left").bottom + gap;
    const overPlate = Math.min(foot, pillBox(board, "bottom").top - plateClear);
    const overDecisions = Math.min(overPlate, decisionRowTop(around) - gap);
    const drawnFoot =
        tilesInLineWithin(overDecisions - head, tile) === NORTHS ? overDecisions : overPlate;
    const inLine = tilesInLineWithin(drawnFoot - head, tile);
    const bottom = drawnFoot - EDGE * tile;
    return {
        area: {
            bottom,
            left,
            right: left + sidewaysWidth(tile, inLine),
            top: bottom - sidewaysHeight(tile, inLine),
        },
        inLine,
    };
}

function roomForOwn(around: Surroundings): number {
    const { at, board, gap, hand, right } = around;
    if (board.arrangement !== "corner") {
        return (ownRowEnd(around) - at("reach-bottom-right") - gap) / NORTHS;
    }
    const foot = board.lengths["stickers-top"] ?? hand.bottom;
    return Math.min(
        (tableEnds(around).right - hand.right - 2 * gap) / PAIR,
        (foot - sideStripFoot(around, right) - 2 * gap) / (uprightHeight(1, PAIR) + EDGE),
    );
}

function roomForTop(around: Surroundings): number {
    const { at, gap } = around;
    const { left, top } = topRackCorner(around);
    const riverTop = at("reach-top-row3") - LYING_Y_SHARE * at("rh") - at("latest-drop-gap");
    return Math.max(
        (at("reach-top-left") - gap - left) / NORTHS,
        (riverTop - gap - top) / (uprightHeight(1, NORTHS) + EDGE),
    );
}

function roomForLeft(around: Surroundings): number {
    const { board, gap, hand, left } = around;
    return board.arrangement === "pocket"
        ? Math.min(
              (hand.left - gap - left.left) / sidewaysWidth(1, PAIR),
              (tableEnds(around).bottom - sideStripFoot(around, left) - gap) /
                  (sidewaysHeight(1, PAIR) + EDGE),
          )
        : Number.POSITIVE_INFINITY;
}

export function norths(board: BoardGeometry): BoardGeometry {
    const around = surroundingsOf(board);
    if (around === null) {
        return board;
    }
    const room = Math.min(roomForOwn(around), roomForTop(around), roomForLeft(around));
    const wanted = Math.round(NORTHS_BY_RIVER * around.at("rw"));
    const tile = Math.max(FACE_FLOOR, Math.min(wanted, Math.floor(room)));
    const racks: Readonly<Record<SeatPosition, Rack>> = {
        bottom: ownRack(around, tile),
        left: leftRack(around, tile),
        right: rightRack(around, tile),
        top: topRack(around, tile),
    };
    const areas = Object.freeze({
        ...board.areas,
        "norths-bottom": racks.bottom.area,
        "norths-left": racks.left.area,
        "norths-right": racks.right.area,
        "norths-top": racks.top.area,
    });
    const height = board.lengths["table-h"] ?? board.box.height;
    return Object.freeze({
        ...board,
        areas,
        lengths: Object.freeze({
            ...board.lengths,
            "norths-bottom-line": racks.bottom.inLine * tile,
            "norths-left-line": racks.left.inLine * LYING_Y_SHARE * tile,
            "norths-right-line": racks.right.inLine * LYING_Y_SHARE * tile,
            "norths-tile": tile,
            "norths-top-line": racks.top.inLine * tile,
        }),
        tracks: Object.freeze(shellTracks(areas, { height, width: board.box.width })),
    });
}
