import { type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY, RIVER_ROW_SIZE } from "@/entities/tile";

import { FACE_FLOOR, LYING_Y_SHARE, TILE_ASPECT, TILE_EDGE_SHARE } from "./board-constants";
import { type BoardGeometry, shellTracks } from "./board-geometry";
import { tallestCallButton } from "./board-geometry-decisions";
import { type BoardRect, type BoardSlots } from "./board-geometry-frame";
import { pillBox } from "./table-view";

const NORTHS = 4;
const PAIR = 2;
const NORTHS_BY_RIVER = 0.75;
const GAP_LEAST = 3;

const EDGE = LYING_BODY.edge;
const UPRIGHT_DEPTH = TILE_ASPECT * LYING_Y_SHARE + EDGE;

interface Surroundings {
    readonly board: BoardGeometry;
    readonly at: (name: string) => number;
    readonly gap: number;
    readonly band: BoardSlots["band"];
}

interface Rack {
    readonly area: BoardRect;
    readonly inLine: number;
}

function uprightRack(left: number, top: number, tile: number, inLine = NORTHS): BoardRect {
    const rows = NORTHS / inLine;
    return {
        bottom: top + rows * TILE_ASPECT * LYING_Y_SHARE * tile,
        left,
        right: left + inLine * tile,
        top,
    };
}

function sidewaysRack(left: number, top: number, tile: number, inLine = NORTHS): BoardRect {
    const columns = NORTHS / inLine;
    return {
        bottom: top + inLine * LYING_Y_SHARE * tile,
        left,
        right: left + columns * TILE_ASPECT * tile,
        top,
    };
}

function sideRiverRun(at: (name: string) => number): number {
    return (
        (RIVER_ROW_SIZE - 1) * LYING_Y_SHARE * at("rw") +
        LYING_Y_SHARE * at("rh") +
        at("latest-drop-gap") +
        TILE_EDGE_SHARE * at("rw")
    );
}

function leftRiverFoot({ at }: Surroundings): number {
    return at("cy") - at("h") + sideRiverRun(at);
}

function rightRiverFoot({ at }: Surroundings): number {
    return at("cy") + at("h") - at("river-right-lift") + TILE_EDGE_SHARE * at("rw");
}

function rightRiverHead(around: Surroundings): number {
    return rightRiverFoot(around) - sideRiverRun(around.at);
}

function ownRackFoot({ board, gap }: Surroundings): number {
    const own = pillBox(board, "bottom");
    const mark = board.areas["furiten"];
    const underMark =
        mark !== undefined && mark.left < own.right && own.left < mark.right && mark.top < own.top;
    return underMark ? mark.top - gap : own.top;
}

/** The top of the lowest row of a prompt's buttons, or of a replay's controls. */
function controlsTop({ at, band, board }: Surroundings): number {
    const { actions } = board.areas;
    if (actions === undefined) {
        return Number.POSITIVE_INFINITY;
    }
    return band === "replay" ? actions.top : actions.bottom - tallestCallButton(at("decision-h"));
}

/** How far a rack's column may run under those controls: a prompt's pass, so its buttons may hide the first North, a replay's stay. */
function depthUnderControls({ band }: Surroundings, tile: number): number {
    return (band === "replay" ? -EDGE : LYING_Y_SHARE) * tile;
}

function roomForOwn(around: Surroundings): number {
    const own = pillBox(around.board, "bottom");
    const overRiver = own.left < around.at("cx") - around.at("hx");
    const head = overRiver ? leftRiverFoot(around) + around.gap : Number.NEGATIVE_INFINITY;
    return (ownRackFoot(around) - head) / UPRIGHT_DEPTH;
}

function topRack(around: Surroundings, tile: number): Rack {
    const { at, board, gap } = around;
    const plate = pillBox(board, "top");
    const row = uprightRack(plate.right - NORTHS * tile, plate.bottom, tile);
    const riverEnd = at("reach-right") - at("rh");
    const onRiver = row.left < riverEnd && row.bottom + EDGE * tile > rightRiverHead(around) - gap;
    return onRiver
        ? {
              area: uprightRack(plate.right - PAIR * tile, plate.bottom, tile, PAIR),
              inLine: PAIR,
          }
        : { area: row, inLine: NORTHS };
}

function rightRack(around: Surroundings, tile: number): Rack {
    const { at, board, gap } = around;
    const plate = pillBox(board, "right");
    const buttonsTop = controlsTop(around) - gap;
    function besidePlate(inLine: number, foot: number): BoardRect {
        const { bottom, right } = sidewaysRack(0, 0, tile, inLine);
        return sidewaysRack(plate.left - gap - right, foot - bottom, tile, inLine);
    }
    function clearOfRiver({ left, top }: BoardRect): boolean {
        return left >= at("reach-right") || top >= rightRiverFoot(around) + gap;
    }
    const plateFoot = plate.bottom - EDGE * tile;
    const column = besidePlate(
        NORTHS,
        Math.min(plateFoot, buttonsTop + depthUnderControls(around, tile)),
    );
    if (clearOfRiver(column)) {
        return { area: column, inLine: NORTHS };
    }
    const under = sidewaysRack(plate.right - TILE_ASPECT * tile, plate.bottom + gap, tile);
    if (under.bottom + EDGE * tile <= buttonsTop) {
        return { area: under, inLine: NORTHS };
    }
    const square = besidePlate(PAIR, Math.min(plateFoot, buttonsTop - EDGE * tile));
    if (clearOfRiver(square)) {
        return { area: square, inLine: PAIR };
    }
    return {
        area: sidewaysRack(square.left, rightRiverFoot(around) + gap, tile, PAIR),
        inLine: PAIR,
    };
}

function racksBesidePlates(
    around: Surroundings,
    tile: number,
): Readonly<Record<SeatPosition, Rack>> {
    const { board, gap } = around;
    const own = pillBox(board, "bottom");
    const left = pillBox(board, "left");
    const ownFoot = ownRackFoot(around) - EDGE * tile;
    return {
        bottom: {
            area: uprightRack(own.left, ownFoot - TILE_ASPECT * LYING_Y_SHARE * tile, tile),
            inLine: NORTHS,
        },
        left: { area: sidewaysRack(left.right + gap, left.top, tile), inLine: NORTHS },
        right: rightRack(around, tile),
        top: topRack(around, tile),
    };
}

export function northRacks(board: BoardGeometry, { band }: BoardSlots): BoardGeometry {
    if (board.lengths["rw"] === undefined || board.areas.hand === undefined) {
        return board;
    }
    function at(name: string): number {
        return board.lengths[name] ?? 0;
    }
    const around = { at, band, board, gap: Math.max(GAP_LEAST, at("g") / 2) };
    const wanted = Math.round(NORTHS_BY_RIVER * at("rw"));
    const room = Math.floor(roomForOwn(around));
    const tile = Math.max(FACE_FLOOR, Math.min(wanted, room));
    const racks = racksBesidePlates(around, tile);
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
            "norths-bottom-line": NORTHS * tile,
            "norths-left-line": NORTHS * LYING_Y_SHARE * tile,
            "norths-right-line": racks.right.inLine * LYING_Y_SHARE * tile,
            "norths-tile": tile,
            "norths-top-line": racks.top.inLine * tile,
        }),
        tracks: Object.freeze(shellTracks(areas, { height, width: board.box.width })),
    });
}
