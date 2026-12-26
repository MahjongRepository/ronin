import { assert, describe, expect, it } from "vitest";

import {
    NO_INSETS,
    UNPLACED,
    holdsWidestPhonePrompt,
    slotAreas,
    windowGeometry,
    windowInput,
} from "#tests/fixtures/board-geometry";
import {
    LATEST_DISCARD_GAP,
    LYING_Y_SHARE,
    SIDE_LANE_GAP,
    TILE_EDGE_SHARE,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";

/**
 * Where a desktop's decisions' band stands along the own row's top: from the bottom river's first tile, right of the
 * notices' toasts, to short of the right strip's lane, under the centre and the right river's first tile and its edge,
 * over the own row's melds' rise; its controls at least 40px tall with labels at least 14px.
 */
function bandPlace(geometry: BoardGeometry): Record<string, boolean> {
    const { lengths, tracks } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const areas = slotAreas(tracks);
    const [left = 0, top = 0, right = 0, bottom = 0] = areas["actions"] ?? [];
    const toastsRight = areas["toasts"]?.[2] ?? Infinity;
    const riverStart = length("cx") - length("hx");
    return {
        clear:
            left >= toastsRight &&
            right <= length("col-right") - length("strip-depth") - SIDE_LANE_GAP &&
            top >= length("cy") + length("h") + TILE_EDGE_SHARE * length("rw") &&
            bottom <= length("hand-top") - length("own-meld-rise") &&
            bottom - top >= length("decision-h"),
        controls: length("decision-h") >= 48 && length("action-text") >= 14,
        fromRiverStart: Math.abs(left - riverStart) <= 0.1,
    };
}

/** The own hand's thirteenth tile's right edge, where a phone's calls end. */
function ownThirteenthEnd(lengths: BoardGeometry["lengths"]): number {
    const ow = lengths["ow"] ?? Number.NaN;
    return (lengths["own-start"] ?? Number.NaN) + 13 * ow + 12 * (lengths["own-gap"] ?? Number.NaN);
}

function callRowWidth(lengths: BoardGeometry["lengths"], slots: number): number {
    return (
        slots * (lengths["call-w"] ?? Number.NaN) +
        (slots - 1) * (lengths["call-gap"] ?? Number.NaN)
    );
}

describe("boardGeometry's decisions", () => {
    it.each([
        { height: 1080, width: 1920 },
        { height: 900, width: 1440 },
        { height: 768, width: 1366 },
        { height: 657, width: 1366 },
        { height: 720, width: 1280 },
        { height: 1551, width: 1502 },
        { height: 1000, width: 960 },
        { height: 600, width: 800 },
    ])(
        "stands a $width x $height live desktop's decisions in a band along the own row's top from the bottom river's first tile, right of the toasts, under the centre and the right river, short of the right strip's lane, its controls 40px tall or more",
        ({ height, width }) => {
            expect(bandPlace(windowGeometry({ height, width }, 10))).toEqual({
                clear: true,
                controls: true,
                fromRiverStart: true,
            });
        },
    );

    it.each([
        { fromLane: true, height: 375, insets: NO_INSETS, rows: 2, width: 667 },
        { fromLane: true, height: 390, insets: NO_INSETS, rows: 2, width: 750 },
        { fromLane: true, height: 430, insets: NO_INSETS, rows: 2, width: 932 },
        {
            fromLane: true,
            height: 275,
            insets: { ...NO_INSETS, left: 44, right: 44 },
            rows: 1,
            width: 896,
        },
        { fromLane: true, height: 331, insets: NO_INSETS, rows: 2, width: 891 },
    ])(
        "stands a $width x $height live phone's decisions in a band along the own row's top, from short of the left strip's lane to the own hand's thirteenth tile, 4px under the centre and the right river's first tiles, its bottom row under the left river's longest reach or the band from the centre's left edge, $rows row(s) of call buttons tall, as many as the widest prompt takes at its width",
        ({ fromLane, height, insets, rows, width }) => {
            const input = windowInput({ height, width }, 0, insets);
            const { family, lengths, tracks } = boardGeometry(input);
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const [left = 0, top = 0, right = 0, bottom = 0] = slotAreas(tracks)["actions"] ?? [];
            const lane = length("strip-depth") + SIDE_LANE_GAP;
            const leftRiverEnd =
                length("cy") -
                length("h") +
                (5 * length("rw") + length("rh")) * LYING_Y_SHARE +
                LATEST_DISCARD_GAP;
            const centreLeft = length("cx") - length("hx");

            expect(family).toBe("phone");
            expect({
                clear:
                    left >= length("col-left") + lane &&
                    Math.abs(right - ownThirteenthEnd(lengths)) <= 0.1 &&
                    top >= length("cy") + length("h") + 4 - 0.1 &&
                    bottom <= length("hand-top") - length("own-meld-rise") &&
                    (bottom - length("decision-h") >= leftRiverEnd - 0.1 ||
                        left >= centreLeft - 0.1),
                fromLane: left < centreLeft,
                holdsWidestPrompt: holdsWidestPhonePrompt(input),
                rows: Math.floor(
                    (bottom - top + length("decision-gap") + 0.1) /
                        (length("decision-h") + length("decision-gap")),
                ),
            }).toEqual({ clear: true, fromLane, holdsWidestPrompt: true, rows });
        },
    );

    it.each([
        { height: 375, insets: NO_INSETS, width: 667 },
        { height: 275, insets: { ...NO_INSETS, left: 44, right: 44 }, width: 896 },
        { height: 331, insets: NO_INSETS, width: 891 },
        { height: 236, insets: NO_INSETS, width: 667 },
        { height: 420, insets: NO_INSETS, width: 902 },
        { height: 250, insets: { ...NO_INSETS, left: 44, right: 44 }, width: 812 },
    ])(
        "stands a seated $width x $height phone's timer over the own drawn tile, at least the cog wide, level with the calls' bottom row, clear of Pass, inside the felt, the calls at most 16px apart",
        ({ height, insets, width }) => {
            const input = windowInput({ height, width }, 0, insets);
            const { areas, lengths } = boardGeometry({
                ...input,
                slots: { band: "play", decisionCapacity: 3, stickers: true },
            });
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const band = areas["actions"] ?? UNPLACED;
            const right = band.right + length("timer-shift");
            const left = right - length("timer-w");
            const drawnCentre =
                ownThirteenthEnd(lengths) +
                length("own-gap") +
                length("own-drawn-gap") +
                length("ow") / 2;

            expect({
                callsClose: length("call-gap") <= 16,
                clearOfPass: left >= band.right + 4,
                inFelt: right <= length("felt-right"),
                overDrawnTile: Math.abs((left + right) / 2 - drawnCentre) <= 0.1,
                wide: length("timer-w") >= 40,
            }).toEqual({
                callsClose: true,
                clearOfPass: true,
                inFelt: true,
                overDrawnTile: true,
                wide: true,
            });
        },
    );

    it("fits a 667 x 375 phone's three-button prompt in one row and five calls in two rows of tap targets", () => {
        const input = {
            appliedEdges: NO_INSETS,
            box: { height: 375, width: 667 },
            safeInsets: NO_INSETS,
        };
        const sparse = boardGeometry({ ...input, slots: { band: "play", decisionCapacity: 3 } });
        const dense = boardGeometry({ ...input, slots: { band: "play", decisionCapacity: 5 } });
        const band = dense.areas["actions"];
        assert(band !== undefined);
        expect(callRowWidth(sparse.lengths, 4)).toBeLessThanOrEqual(band.right - band.left);
        expect(dense.lengths["call-h"]).toBeGreaterThanOrEqual(40);
        expect(
            2 * (dense.lengths["call-h"] ?? Infinity) + (dense.lengths["call-row-gap"] ?? Infinity),
        ).toBeLessThanOrEqual(band.bottom - band.top + 0.01);
    });

    it("never draws a desktop's decision controls under 52px, nor smaller on a larger window", () => {
        const heights = [
            [1280, 720],
            [1920, 1080],
            [2560, 1440],
            [3440, 1440],
        ].map(
            ([width = 0, height = 0]) =>
                windowGeometry({ height, width }, 10).lengths["decision-h"] ?? 0,
        );

        expect(
            heights.filter((height, index) => height < Math.max(52, heights[index - 1] ?? 0)),
        ).toEqual([]);
    });
});
