import { describe, expect, it } from "vitest";

import { slotAreas, windowGeometry } from "#tests/fixtures/board-geometry";
import {
    FULL_HAND,
    LYING_Y_SHARE,
    SIDE_LANE_GAP,
    TILE_EDGE_SHARE,
    TOP_HAND_BACK_EDGE_SHARE,
} from "@/entities/table/lib/board-constants";
import { LYING_BODY, RIVER_ROW_SIZE, STANDING_OVERHANG } from "@/entities/tile";

function ownRowDepth(lengths: Readonly<Record<string, number>>): number {
    return Math.max(
        STANDING_OVERHANG * (lengths["ow"] ?? 0),
        TILE_EDGE_SHARE * (lengths["own-meld-tile"] ?? 0),
    );
}

/** Whether a desktop's own tile is 1.2 to 1.45 river tiles, floored to a pixel. */
function ownTileByRiver(lengths: Readonly<Record<string, number>>): boolean {
    const rw = lengths["rw"] ?? 0;
    const ow = lengths["ow"] ?? 0;
    return ow >= 1.2 * rw && ow <= Math.floor(1.45 * rw);
}

/** A desktop's own row's room: the table between its side strips' lanes (px). */
function rowBetweenLanes(lengths: Readonly<Record<string, number>>): number {
    const lane = (lengths["strip-depth"] ?? 0) + SIDE_LANE_GAP;
    return (lengths["col-right"] ?? 0) - (lengths["col-left"] ?? 0) - 2 * lane;
}

describe("boardGeometry", () => {
    it.each([
        { chrome: "regular", family: "desktop", height: 900, width: 1440 },
        { chrome: "large", family: "desktop", height: 1440, width: 2560 },
        { chrome: "small", family: "desktop", height: 600, width: 800 },
        { chrome: "small", family: "desktop", height: 540, width: 1024 },
        { chrome: "small", family: "desktop", height: 900, width: 1100 },
        { chrome: "regular", family: "desktop", height: 900, width: 1120 },
        { chrome: "regular", family: "desktop", height: 657, width: 1366 },
        { chrome: "regular", family: "desktop", height: 540, width: 1280 },
        { chrome: "regular", family: "desktop", height: 770, width: 1440 },
    ])(
        "gives a $width x $height window a $family board with $chrome chrome in a 10px gutter, whichever is applied, its 6x4.5 centre and its own row at 1.2 to 1.45 river tiles (a full hand between the side strips' lanes) stacked from the top hand to the bottom edge, the height's slack between the top hand and the core",
        ({ chrome, family, height, width }) => {
            for (const applied of [0, 10]) {
                const geometry = windowGeometry({ height, width }, applied);
                const { box, lengths } = geometry;
                function length(name: string): number {
                    return lengths[name] ?? Number.NaN;
                }

                expect(geometry).toMatchObject({
                    box: { height: height - 20, width: width - 20 },
                    chrome,
                    family,
                    gutter: 10,
                });
                const rw = length("rw");
                const slackAbove =
                    length("core-top") - length("rh") - TOP_HAND_BACK_EDGE_SHARE * rw - 0.1 * rw;
                const slackBelow =
                    length("hand-top") - length("own-meld-rise") - length("river-foot");

                expect({
                    centre: [length("w"), length("c")],
                    handBetweenLanes: FULL_HAND * length("ow") <= rowBetweenLanes(lengths) + 0.001,
                    ownByRiver: ownTileByRiver(lengths),
                    ownRowOnBottom: length("hand-top") + length("oh") + ownRowDepth(lengths),
                    slackAbove: slackAbove >= -0.001 && slackBelow >= -0.001,
                }).toEqual({
                    centre: [RIVER_ROW_SIZE * rw, 4.5 * rw],
                    handBetweenLanes: true,
                    ownByRiver: true,
                    ownRowOnBottom: expect.closeTo(lengths["table-h"] ?? box.height, 6),
                    slackAbove: true,
                });
            }
        },
    );

    it.each([
        [816, 544, "bars"],
        [1024, 1366, "corner"],
        [800, 672, "pocket"],
    ])(
        "stands a width-bound %ix%i %s desktop's table no taller than its stack or its side strips' lines under the counters need, centred in the window: a barred one's own row hugging the bottom river and its top hand the core, the spare height lies above and below the table, every slot inside it",
        (width, height, arrangement) => {
            const geometry = windowGeometry({ height, width });
            const { box, lengths, tracks } = geometry;
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const table = length("table-h");
            const barless = geometry.arrangement !== "bars";
            const slotBottoms = Object.values(slotAreas(tracks)).map((area) => area[3] ?? 0);
            const spareAbove = length("table-top");
            const spareBelow = box.height - spareAbove - table;

            expect(geometry.arrangement).toBe(arrangement);
            expect({
                ownRowOnTableBottom: length("hand-top") + length("oh") + ownRowDepth(lengths),
                ownRowToCore:
                    length("hand-top") - length("own-meld-rise") - length("river-foot") < 1 ||
                    barless,
                slotsInTable: Math.max(...slotBottoms) <= table,
                spareOutside: Math.min(spareAbove, spareBelow) > 0,
                spareSplit: Math.abs(spareAbove - spareBelow) <= 1,
                topHandToCore:
                    length("core-top") - length("rh") - TOP_HAND_BACK_EDGE_SHARE * length("rw") <
                        0.5 * length("rw") || barless,
            }).toEqual({
                ownRowOnTableBottom: expect.closeTo(table, 6),
                ownRowToCore: true,
                slotsInTable: true,
                spareOutside: true,
                spareSplit: true,
                topHandToCore: true,
            });
        },
    );

    it.each([
        { across: 1366, axis: "height" },
        { across: 1920, axis: "height" },
        { across: 768, axis: "width" },
        { across: 1080, axis: "width" },
    ])(
        "never shrinks a desktop's river tile as its window grows in $axis from $across across",
        ({ across, axis }) => {
            const tiles = Array.from({ length: 701 }, (_unused, step) => {
                const along = 600 + step;
                const box =
                    axis === "height"
                        ? { height: along, width: across }
                        : { height: across, width: along + 200 };
                return windowGeometry(box).lengths["rw"] ?? 0;
            });

            expect(tiles.filter((rw, step) => rw < (tiles[step - 1] ?? 0))).toEqual([]);
        },
    );

    it.each([
        { height: 375, width: 667 },
        { height: 900, width: 1440 },
        { height: 657, width: 1366 },
        { height: 844, width: 390 },
    ])(
        "keeps the left river's longest reach and the top river's third row with the latest gap below the core's top in a $width x $height window",
        ({ height, width }) => {
            const { lengths } = windowGeometry({ height, width });
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }

            expect(
                Math.min(
                    length("cy") +
                        length("h") -
                        (5 * length("rw") + length("rh")) * LYING_Y_SHARE -
                        length("latest-drop-gap"),
                    length("reach-top-row3") -
                        length("rh") * LYING_Y_SHARE -
                        length("latest-drop-gap"),
                ),
            ).toBeGreaterThanOrEqual(length("core-top") - 0.001);
        },
    );

    it("gives an empty box no sizes", () => {
        expect(windowGeometry({ height: 0, width: 0 }).lengths).toEqual({});
    });
});

describe("boardGeometry's rivers", () => {
    it.each([
        [1440, 900],
        [896, 275],
    ])("centres the wall and compass between the painted river tiles at %ix%i", (width, height) => {
        const { lengths } = windowGeometry({ height, width });
        function length(name: string): number {
            return lengths[name] ?? Number.NaN;
        }
        const halfHeight = length("h") - length("compass-inset");
        const topRiverFoot =
            length("cy") - halfHeight - length("g-top") + LYING_BODY.edge * length("rw");
        const bottomRiverTop = length("cy") + halfHeight + length("g");
        const wallTop = length("compass-top");
        const panelFoot = wallTop + length("compass-dora-row") + length("compass-panel-height");

        expect(wallTop - topRiverFoot).toBeCloseTo(bottomRiverTop - panelFoot);
    });

    it.each([
        [667, 375],
        [1366, 657],
        [1728, 988],
        [2560, 1440],
    ])(
        "keeps the right river's first tile's edge clear above the bottom river, whose first row a sideways tile runs past the centre's corner, in a %ix%i window",
        (width, height) => {
            const { lengths } = windowGeometry({ height, width });
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const centreFoot = length("cy") + length("h");
            const rightEdgeFoot =
                centreFoot - length("river-right-lift") + TILE_EDGE_SHARE * length("rw");

            expect(centreFoot + length("g") - rightEdgeFoot).toBeGreaterThanOrEqual(2);
        },
    );
});
