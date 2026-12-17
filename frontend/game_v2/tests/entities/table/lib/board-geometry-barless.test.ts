import { describe, expect, it } from "vitest";

import { replayOf, slotAreas, windowGeometry } from "#tests/fixtures/board-geometry";
import {
    LYING_Y_SHARE,
    SIDE_LANE_GAP,
    TILE_EDGE_SHARE,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry } from "@/entities/table/lib/board-geometry";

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

function pocketPlaces({ areas, box, lengths }: BoardGeometry): Record<string, boolean> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const pocket = pocketEdges(lengths);
    const { switches } = areas;
    const linesEnd = Math.max(areas["strip-left"]?.bottom ?? 0, areas["strip-right"]?.bottom ?? 0);
    return {
        feltEdgeToEdge: length("felt-left") <= 0 && length("felt-right") >= box.width,
        linesToOwnPill:
            linesEnd > (switches?.bottom ?? Infinity) &&
            linesEnd <= length("hand-top") + length("oh") - length("pill-h") - 2 + 0.001,
        switchesOnPocketFoot:
            Math.abs((switches?.bottom ?? 0) - pocket.bottom) < 0.001 &&
            Math.abs((switches?.left ?? 0) - pocket.left) < 0.001,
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
        { arrangement: "corner", height: 660, width: 580 },
    ])(
        "lays a $width x $height desktop out barless in the arrangement that reaches the larger river tile, the corner where the pocket does not hold its controls: $arrangement",
        ({ arrangement, height, width }) => {
            expect(windowGeometry({ height, width }).arrangement).toBe(arrangement);
        },
    );

    it("lays a 1024x768 pocket desktop's felt edge to edge, its play switches at the pocket's bottom-left and its side strips' lines down to the own pill", () => {
        expect(pocketPlaces(windowGeometry({ height: 768, width: 1024 }))).toEqual({
            feltEdgeToEdge: true,
            linesToOwnPill: true,
            switchesOnPocketFoot: true,
        });
    });

    it("keeps a width-bound 864x736 pocket desktop's switches, furiten and field in the pocket of its shortened table, live and replay", () => {
        const live = windowGeometry({ height: 736, width: 864 });
        for (const geometry of [live, replayOf(live)]) {
            const pocket = pocketEdges(geometry.lengths);
            const stack = [
                geometry.areas["switches"],
                geometry.areas["furiten"],
                geometry.areas["field"],
            ];

            expect({
                arrangement: geometry.arrangement,
                shortened: (geometry.lengths["table-h"] ?? Infinity) < geometry.box.height,
                stackInPocket: stack.every(
                    (area) =>
                        area !== undefined &&
                        area.left >= pocket.left - 0.001 &&
                        area.right <= pocket.right + 0.001 &&
                        area.top >= pocket.top - 0.001 &&
                        area.bottom <= pocket.bottom + 0.001 &&
                        area.top < area.bottom,
                ),
            }).toEqual({ arrangement: "pocket", shortened: true, stackInPocket: true });
        }
    });
});
