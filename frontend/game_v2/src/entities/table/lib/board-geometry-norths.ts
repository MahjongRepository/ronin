import { type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

import {
    FACE_FLOOR,
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    TILE_ASPECT,
    WRAP_LAST_ROW_TILES,
} from "./board-constants";
import { type BoardGeometry, shellTracks } from "./board-geometry";
import { type BoardRect } from "./board-geometry-frame";

export type NorthsSeat = Exclude<SeatPosition, "left">;

export const NORTHS_SEATS: readonly NorthsSeat[] = ["bottom", "right", "top"];
export const NORTHS_IN_ROW: Readonly<Record<NorthsSeat, number>> = { bottom: 2, right: 4, top: 2 };

const NORTHS_BY_RIVER = 0.7;
const OWN_LIFT_CLEAR = 20;
const PAIR_ACROSS = 2;
const PAIR_DOWN = 2 * TILE_ASPECT * LYING_Y_SHARE;
const COLUMN_ACROSS = TILE_ASPECT;
const COLUMN_DOWN = NORTHS_IN_ROW.right * LYING_Y_SHARE;

interface Rack {
    readonly at: (name: string) => number;
    readonly board: BoardGeometry;
    readonly edge: number;
    readonly gap: number;
    readonly tile: number;
}

type RackStrips = Readonly<Record<"hand" | "left" | "right" | "top", BoardRect>>;

function stripsOf({ areas }: BoardGeometry): RackStrips | null {
    const { hand, "strip-left": left, "strip-right": right, "strip-top": top } = areas;
    return hand === undefined || left === undefined || right === undefined || top === undefined
        ? null
        : { hand, left, right, top };
}

function ownRackFoot({ arrangement }: BoardGeometry, { hand, left }: RackStrips): number {
    if (arrangement === "corner") {
        return left.bottom;
    }
    return hand.left < left.right
        ? Math.min(left.bottom, hand.top - OWN_LIFT_CLEAR)
        : Number.POSITIVE_INFINITY;
}

function bottomRack({ board, edge, gap, tile }: Rack, strips: RackStrips): BoardRect {
    const bottom = Math.min(ownRackFoot(board, strips) - edge, strips.hand.bottom);
    const right = strips.left.right - gap;
    return {
        bottom,
        left: right - PAIR_ACROSS * tile,
        right,
        top: bottom - PAIR_DOWN * tile,
    };
}

function wrappedRiverTop(at: Rack["at"]): number {
    const wrappedRow =
        ((WRAP_LAST_ROW_TILES - 1) * at("rw") + at("rh")) * LYING_Y_SHARE + at("latest-drop-gap");
    return at("cy") + at("h") - at("river-right-lift") - wrappedRow;
}

function rightRack({ at, edge, tile }: Rack, { right: lane }: RackStrips): BoardRect {
    const topPlateFoot =
        at("plate-top-y") + at("plate-top-rise") - (at("badge-h") - at("plate-pill-h")) / 2;
    const rightPlateTop = at("plate-right-y") - at("plate-right-along") - at("plate-right-w");
    const height = COLUMN_DOWN * tile;
    const left = lane.left - COLUMN_ACROSS * tile;
    const centred = (topPlateFoot + rightPlateTop - height - edge) / 2;
    const top =
        left < at("reach-right")
            ? Math.min(centred, wrappedRiverTop(at) - at("g") - edge - height)
            : centred;
    return { bottom: top + height, left, right: lane.left, top };
}

function tileBesideTopHand(
    { areas }: BoardGeometry,
    { right: lane, top }: RackStrips,
    { across, gap }: Readonly<Record<"across" | "gap", number>>,
): number {
    const overLane = Math.min(
        ((areas["corner"]?.left ?? lane.left) - across - gap) / PAIR_ACROSS,
        (lane.top - top.top - gap) / (PAIR_DOWN + LYING_BODY.edge),
    );
    return Math.floor(Math.max((lane.left - across - gap) / PAIR_ACROSS, overLane));
}

function topRack({ gap, tile }: Rack, { top: strip }: RackStrips): BoardRect {
    const left = strip.right + gap;
    return {
        bottom: strip.top + PAIR_DOWN * tile,
        left,
        right: left + PAIR_ACROSS * tile,
        top: strip.top,
    };
}

export function norths(board: BoardGeometry): BoardGeometry {
    const strips = stripsOf(board);
    if (strips === null) {
        return board;
    }
    function at(name: string): number {
        return board.lengths[name] ?? 0;
    }
    const gap = at("g") + MELD_GAP_EXTRA;
    const wanted = Math.round(NORTHS_BY_RIVER * at("rw"));
    const tile = Math.min(
        Math.max(FACE_FLOOR, wanted),
        tileBesideTopHand(board, strips, { across: strips.top.right + gap, gap: at("g") }),
    );
    const rack = { at, board, edge: LYING_BODY.edge * tile, gap, tile };
    const areas = Object.freeze({
        ...board.areas,
        "norths-bottom": bottomRack(rack, strips),
        "norths-right": rightRack(rack, strips),
        "norths-top": topRack(rack, strips),
    });
    const height = board.lengths["table-h"] ?? board.box.height;
    return Object.freeze({
        ...board,
        areas,
        lengths: Object.freeze({ ...board.lengths, "norths-tile": tile }),
        tracks: Object.freeze(shellTracks(areas, { height, width: board.box.width })),
    });
}
