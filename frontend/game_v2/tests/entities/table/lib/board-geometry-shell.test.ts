import { describe, expect, it } from "vitest";

import {
    NO_INSETS,
    REPLAY_SLOTS,
    SEATED_SLOTS,
    UNPLACED,
    displacesNothing,
    overlaps,
    stickersSquare,
    windowGeometry,
    windowInput,
} from "#tests/fixtures/board-geometry";
import { TILE_EDGE_SHARE } from "@/entities/table/lib/board-constants";
import { boardGeometry, shellTracks } from "@/entities/table/lib/board-geometry";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import { ownMeldTile } from "@/entities/table/lib/strip-layout";
import { STANDING_BODY, STANDING_OVERHANG } from "@/entities/tile";

describe("boardGeometry's shell tracks", () => {
    it("reserves a phone's own row its standing body's overhang in whole pixels where it runs deeper than the margin, the foot within a pixel of the board's bottom", () => {
        const { lengths } = windowGeometry({ height: 375, width: 667 });
        const ow = lengths["ow"] ?? 0;
        const handTop = lengths["hand-top"] ?? 0;
        const foot = handTop + STANDING_BODY.height * ow;

        expect(375 - (handTop + (lengths["oh"] ?? 0))).toBe(Math.floor(STANDING_OVERHANG * ow));
        expect(foot - 375).toBeGreaterThanOrEqual(0);
        expect(foot - 375).toBeLessThan(1);
    });

    it("takes a phone's own melds larger than its river tile, at one tile any count of melds keeps in the row, lifted by what their edge passes the hand's foot", () => {
        const { lengths } = windowGeometry({ height: 375, width: 667 });
        const ow = lengths["ow"] ?? 0;
        const meld = lengths["own-meld-tile"] ?? 0;
        const row = { cap: meld, gap: lengths["g"] ?? 0, ow, width: lengths["own-row-w"] ?? 0 };

        expect(meld).toBeGreaterThan(lengths["rw"] ?? 0);
        expect(TILE_EDGE_SHARE * meld - (lengths["own-meld-lift"] ?? 0)).toBeLessThanOrEqual(
            Math.floor(STANDING_OVERHANG * ow),
        );
        expect(ownMeldTile(row)).toBe(meld);
    });

    it("centres a live phone's panel whatever notices show, reserving them no room beside it", () => {
        const { areas, lengths } = windowGeometry({ height: 393, width: 740 });

        expect(lengths["overlay-left"]).toBe(lengths["overlay-right"]);
        expect(lengths["overlay-right-beside-notices"]).toBeUndefined();
        expect(areas["field-beside"]).toBeUndefined();
    });

    it("keeps an empty or inverted area's end on a line past its start, a 0px track apart", () => {
        const kept = { bottom: 60, left: 40, right: 120, top: 20 };
        const inverted = { bottom: 50, left: 90, right: 70, top: 50 };

        expect(shellTracks({ inverted, kept }, { height: 100, width: 200 })).toEqual({
            columns:
                "40px [kept-start] 50px [inverted-start] 0px [inverted-end] 30px [kept-end] 80px",
            rows: "20px [kept-start] 30px [inverted-start] 0px [inverted-end] 10px [kept-end] 40px",
        });
    });
});

/** Where a browser that floors every track to its 1/64px layout unit starts a slot (px from the grid's start). */
function flooredStart(columns: string, slot: string): number {
    const before = columns.slice(0, columns.search(new RegExp(`\\b${slot}-start\\b`, "u")));
    return [...before.matchAll(/(?<size>[\d.e+-]+)px/gu)]
        .map(({ groups }) => Math.floor(Number(groups?.["size"]) * 64) / 64)
        .reduce((sum, size) => sum + size, 0);
}

describe("boardGeometry's own row", () => {
    it.each([
        [956, 440],
        [956, 363],
        [932, 430],
        [852, 393],
        [844, 340],
        [896, 275],
        [667, 375],
        [1280, 720],
        [1512, 860],
    ])(
        "starts and spaces its tiles on whole pixels in a browser's own layout of a %ix%i window, with and without places for Norths, so they are drawn alike whether or not another tile moves",
        (width, height) => {
            const insets = { bottom: 21, left: 47, right: 47, top: 0 };
            const seated = [NO_INSETS, insets].map((edges) =>
                boardGeometry({ ...windowInput({ height, width }, 0, edges), slots: SEATED_SLOTS }),
            );
            const boards = seated.flatMap((board) => [board, norths(board, SEATED_SLOTS)]);
            for (const { lengths, tracks } of boards) {
                const start = flooredStart(tracks.columns, "hand");

                expect(start).toBe(lengths["own-start"]);
                const steps = [start, lengths["ow"], lengths["own-gap"], lengths["own-drawn-gap"]];
                expect(steps.every(Number.isInteger)).toBe(true);
            }
        },
    );
});

describe("boardGeometry's stickers button", () => {
    it.each([
        { height: 375, insets: NO_INSETS, over: "the right rail", width: 667 },
        {
            height: 390,
            insets: { bottom: 21, left: 47, right: 47, top: 0 },
            over: "the right rail",
            width: 844,
        },
        {
            height: 275,
            insets: { bottom: 0, left: 44, right: 44, top: 0 },
            over: "the right rail",
            width: 808,
        },
        { height: 320, insets: NO_INSETS, over: "the felt", width: 568 },
    ])(
        "stands a seated $width x $height phone's stickers button over $over in the bottom right corner, off the own row, the room over it its popup's, everything else laid as on a spectator's board, which holds no button, nor does a replay's",
        ({ height, insets, over, width }) => {
            const input = windowInput({ height, width }, 0, insets);
            const seated = boardGeometry({ ...input, slots: SEATED_SLOTS });
            const spectator = boardGeometry(input);
            const replay = boardGeometry({ ...input, slots: REPLAY_SLOTS });
            const slot = stickersSquare(seated) ?? UNPLACED;

            expect({
                onOwnRow: overlaps(slot, seated.areas["hand"] ?? UNPLACED),
                overRail: slot.left >= (seated.lengths["felt-right"] ?? Number.NaN),
                right: seated.box.width - slot.right,
                room: seated.lengths["stickers-room"],
            }).toEqual({
                onOwnRow: false,
                overRail: over === "the right rail",
                right: seated.lengths["m"],
                room: slot.top,
            });
            expect(displacesNothing(seated, spectator)).toBe(true);
            expect([stickersSquare(spectator), stickersSquare(replay)]).toStrictEqual([
                undefined,
                undefined,
            ]);
        },
    );
});
