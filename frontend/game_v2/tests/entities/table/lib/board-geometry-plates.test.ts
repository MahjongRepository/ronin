import { assert, describe, expect, it } from "vitest";

import {
    type PlateSeat,
    lengthOf,
    overlaps,
    shownPlate,
    slotAreas,
    windowGeometry,
} from "#tests/fixtures/board-geometry";
import {
    SIDE_LANE_GAP,
    TOP_HAND_EDGE_SHARE,
    UPRIGHT_DEPTH,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry } from "@/entities/table/lib/board-geometry";

/**
 * Whether a desktop's counters stand at the table's top-left corner, level with its top: ending at least 0.8 river
 * tiles short of the left lane's inner edge above the left strip's line, or in the bar short of the strip, or on a barless
 * board 12px short of the top strip above the left strip's line; their dora in one row, 0.6 to 0.8 river tiles.
 */
function countersPlace(geometry: BoardGeometry): Record<string, boolean> {
    const { lengths, tracks } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const { "strip-left": stripLeft = [], "strip-top": stripTop = [] } = slotAreas(tracks);
    const laneInner = length("col-left") + length("strip-depth") + SIDE_LANE_GAP;
    const countersRight = length("counters-x") + length("counters-w");
    const countersBottom = length("counters-top") + length("counters-h");
    return {
        countersAtCorner:
            length("counters-top") === 0 &&
            length("counters-x") >= 6 &&
            (countersRight <= length("col-left") - 6 + 0.001 ||
                (countersRight <= laneInner - 0.8 * length("rw") + 0.1 &&
                    countersBottom <= (stripLeft[1] ?? 0) - 6 + 0.1) ||
                (geometry.arrangement !== "bars" &&
                    countersRight + 12 <= (stripTop[0] ?? 0) + 0.1 &&
                    countersBottom <= (stripLeft[1] ?? 0) - 6 + 0.1)),
        countersWhole:
            length("dora-w") >= 0.6 * length("rw") &&
            length("dora-w") <= 0.8 * length("rw") &&
            length("counters-w") >= 5 * length("dora-w") + 2 * length("dora-pad") - 0.001,
    };
}

/** How far a plate's pill keeps short of its hand's inner edge, the pill centred across the plate's box. */
function pillGap(board: BoardGeometry, seat: PlateSeat, handEdge: number): number {
    const plate = shownPlate(board, seat);
    const inset = (lengthOf(board, "badge-h") - lengthOf(board, "plate-pill-h")) / 2;
    return {
        bottom: handEdge - (plate.bottom - inset),
        left: plate.left + inset - handEdge,
        right: handEdge - (plate.right - inset),
        top: plate.top + inset - handEdge,
    }[seat];
}

/** Where a board's plates stand against their own hands and the other seats' tiles. */
function platePlaces(board: BoardGeometry): Readonly<Record<string, boolean>> {
    const {
        hand,
        "strip-left": left,
        "strip-right": right,
        "strip-top": top,
        switches,
    } = board.areas;
    assert(hand && left && right && top && switches);
    const ownRowTop = Math.floor(hand.top - lengthOf(board, "own-meld-rise"));
    const laneDepth = lengthOf(board, "strip-depth");
    const own = shownPlate(board, "bottom");
    const far = shownPlate(board, "top");
    const rightPillEdge =
        right.right - laneDepth - pillGap(board, "right", right.right - laneDepth);
    const centred =
        lengthOf(board, "own-start") + (lengthOf(board, "ow") - (own.right - own.left)) / 2;
    return {
        ownAiry: pillGap(board, "bottom", ownRowTop) >= 12,
        ownOffSwitches: !overlaps(own, switches),
        ownOnFirstTile:
            Math.abs(own.left - Math.max(centred, left.right + 6)) < 0.01 ||
            Math.abs(own.left - (switches.right + 6)) < 0.01,
        sidesOffStackedMelds:
            pillGap(board, "left", left.left + laneDepth) >= 6 &&
            pillGap(board, "right", right.right - laneDepth) >= 6,
        sidesUncovered:
            !overlaps(shownPlate(board, "left"), top) &&
            !overlaps(shownPlate(board, "right"), { ...hand, top: ownRowTop }),
        topAiry:
            pillGap(
                board,
                "top",
                top.top + (UPRIGHT_DEPTH + TOP_HAND_EDGE_SHARE) * lengthOf(board, "rw"),
            ) >= 12,
        topInLineWithRight:
            Math.abs(far.right - rightPillEdge) < 0.01 &&
            Math.abs(far.right - far.left - (own.right - own.left)) < 0.01 &&
            far.left >= lengthOf(board, "cx") + lengthOf(board, "hx") &&
            far.right <= right.left,
    };
}

describe("boardGeometry's plates", () => {
    it.each([
        [1280, 720],
        [1440, 900],
        [2560, 1440],
        [1024, 768],
        [1366, 657],
        [1280, 632],
        [1366, 550],
        [800, 600],
        [1502, 1551],
        [960, 1000],
        [768, 954],
        [667, 375],
        [932, 430],
        [896, 275],
        [891, 331],
        [808, 275],
        [844, 251],
    ])(
        "stands a %ix%i board's every name by its own hand, the own and top ones with more air, the own one clear of the play switches, the top one's end level with the right one's outer edge, none under another seat's tiles",
        (width, height) => {
            expect(platePlaces(windowGeometry({ height, width }))).toEqual({
                ownAiry: true,
                ownOffSwitches: true,
                ownOnFirstTile: true,
                sidesOffStackedMelds: true,
                sidesUncovered: true,
                topAiry: true,
                topInLineWithRight: true,
            });
        },
    );

    it.each([
        [1280, 720],
        [1440, 900],
        [2560, 1440],
        [1024, 768],
        [1366, 550],
        [800, 600],
        [1502, 1551],
    ])(
        "stands a %ix%i desktop's counters' dora in one row of 0.6 to 0.8 river tiles at the table's top-left corner",
        (width, height) => {
            expect(countersPlace(windowGeometry({ height, width }, 10))).toEqual({
                countersAtCorner: true,
                countersWhole: true,
            });
        },
    );
});
