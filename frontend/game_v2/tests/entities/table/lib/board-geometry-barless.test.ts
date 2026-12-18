import { describe, expect, it } from "vitest";

import { replayOf, slotAreas, windowGeometry } from "#tests/fixtures/board-geometry";
import {
    LYING_Y_SHARE,
    SIDE_LANE_GAP,
    TILE_EDGE_SHARE,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardRect } from "@/entities/table/lib/board-geometry-frame";

/**
 * Whether a barless desktop lays its felt edge to edge: the cog over the right lane's top above the side lines, the
 * switches in the left lane, the side lines ending above the furiten mark over them, and the table centred in the
 * window, its spare height above and below it.
 */
function barlessPlaces({ box, lengths, tracks }: BoardGeometry): Record<string, boolean> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const areas = slotAreas(tracks);
    const lane = length("strip-depth") + SIDE_LANE_GAP;
    const [cogLeft = 0, cogTop = 0, cogRight = 0] = areas["corner"] ?? [];
    const [switchesLeft = 0, switchesTop = 0, switchesRight = 0] = areas["switches"] ?? [];
    const [, furitenTop = 0, , furitenBottom = 0] = areas["furiten"] ?? [];
    const spareAbove = length("table-top");
    const spareBelow = box.height - spareAbove - length("table-h");
    const leftLineEnd = areas["strip-left"]?.[3] ?? 0;
    const rightLineEnd = areas["strip-right"]?.[3] ?? 0;
    const linesEnd = Math.max(leftLineEnd, rightLineEnd);
    return {
        cogOverRightLane:
            cogLeft >= length("col-right") - lane - 0.001 &&
            cogRight <= length("col-right") + 0.001 &&
            cogTop + length("menu-size") <= length("lines-start"),
        feltEdgeToEdge: length("felt-left") <= 0 && length("felt-right") >= box.width,
        linesAboveFoot: linesEnd <= furitenTop && furitenBottom <= switchesTop,
        spareSplit: Math.min(spareAbove, spareBelow) > 0 && Math.abs(spareAbove - spareBelow) <= 1,
        switchesInLeftLane:
            switchesLeft >= length("col-left") - 0.001 &&
            switchesRight <= length("col-left") + lane + 0.001,
    };
}

function pocketEdges(
    lengths: Readonly<Record<string, number>>,
): Record<"bottom" | "left" | "right" | "top", number> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    return {
        bottom: length("cy") - length("h") - 6,
        left: length("col-left") + length("strip-depth") + SIDE_LANE_GAP + 6,
        right: Math.min(length("reach-top-left"), length("cx") - length("hx")) - 6,
        top:
            length("m") +
            length("strip-depth") * LYING_Y_SHARE +
            TILE_EDGE_SHARE * length("rw") +
            6,
    };
}

/** Whether `area` stands, a real box, within a pocket desktop's pocket. */
function inPocket(geometry: BoardGeometry, area: BoardRect | undefined): boolean {
    const pocket = pocketEdges(geometry.lengths);
    return (
        area !== undefined &&
        area.left >= pocket.left - 0.001 &&
        area.right <= pocket.right + 0.001 &&
        area.top >= pocket.top - 0.001 &&
        area.bottom <= pocket.bottom + 0.001 &&
        area.top < area.bottom
    );
}

/**
 * Whether a pocket desktop's play switches stand as a column at the pocket's left, under the centre's middle and over
 * the own row, the furiten mark and the notices beside them.
 */
function switchesLow({ areas, lengths }: BoardGeometry): boolean {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const { furiten, switches, toasts } = areas;
    return (
        switches !== undefined &&
        furiten !== undefined &&
        toasts !== undefined &&
        Math.abs(switches.left - pocketEdges(lengths).left) < 0.001 &&
        switches.top >= length("cy") &&
        switches.bottom <= length("hand-top") - length("own-meld-rise") &&
        furiten.top >= length("cy") &&
        furiten.left >= switches.right &&
        toasts.left >= switches.right
    );
}

function pocketPlaces(geometry: BoardGeometry): Record<string, boolean> {
    const { areas, box, lengths } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const linesEnd = Math.max(areas["strip-left"]?.bottom ?? 0, areas["strip-right"]?.bottom ?? 0);
    return {
        feltEdgeToEdge: length("felt-left") <= 0 && length("felt-right") >= box.width,
        linesToOwnPill:
            linesEnd <= length("hand-top") + length("oh") - length("pill-h") - 2 + 0.001,
        switchesLow: switchesLow(geometry),
    };
}

describe("boardGeometry without bars", () => {
    it.each([
        [1502, 1551],
        [1024, 1366],
        [960, 1080],
    ])(
        "lays a width-bound %ix%i desktop's felt edge to edge with no bars: the cog over the right lane's top and the switches and furiten in the left lane's foot, the side strips' lines between the counters and the switches, the table centred in the window, its spare height above and below it",
        (width, height) => {
            expect(barlessPlaces(windowGeometry({ height, width }))).toEqual({
                cogOverRightLane: true,
                feltEdgeToEdge: true,
                linesAboveFoot: true,
                spareSplit: true,
                switchesInLeftLane: true,
            });
        },
    );

    it.each([
        { arrangement: "pocket", height: 768, width: 1024 },
        { arrangement: "corner", height: 740, width: 580 },
    ])(
        "lays a $width x $height desktop out barless in the arrangement that reaches the larger river tile, the corner where the pocket does not hold its controls: $arrangement",
        ({ arrangement, height, width }) => {
            expect(windowGeometry({ height, width }).arrangement).toBe(arrangement);
        },
    );

    it("lays a 1024x768 pocket desktop's felt edge to edge, its play switches a column of every chip low at the pocket's left and its side strips' lines down to the own pill", () => {
        const geometry = windowGeometry({ height: 768, width: 1024 });

        expect({ ...pocketPlaces(geometry), switches: geometry.switches }).toEqual({
            feltEdgeToEdge: true,
            linesToOwnPill: true,
            switches: "letters",
            switchesLow: true,
        });
    });

    it("keeps a width-bound 864x736 pocket desktop's field in the pocket of its shortened table and its play switches low, live and replay", () => {
        const live = windowGeometry({ height: 736, width: 864 });
        for (const geometry of [live, replayOf(live)]) {
            expect({
                arrangement: geometry.arrangement,
                fieldInPocket: inPocket(geometry, geometry.areas["field"]),
                shortened: (geometry.lengths["table-h"] ?? Infinity) < geometry.box.height,
                switchesLow: switchesLow(geometry),
            }).toEqual({
                arrangement: "pocket",
                fieldInPocket: true,
                shortened: true,
                switchesLow: true,
            });
        }
    });

    it("keeps a 700x540 window's live desktop in the pocket, its play switches a low column without the locked sorting", () => {
        const geometry = windowGeometry({ height: 540, width: 700 }, 10);

        expect({
            arrangement: geometry.arrangement,
            switches: geometry.switches,
            switchesLow: switchesLow(geometry),
        }).toEqual({
            arrangement: "pocket",
            switches: "short-letters",
            switchesLow: true,
        });
    });
});
