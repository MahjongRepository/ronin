import { describe, expect, it } from "vitest";

import {
    LIVE_SLOTS,
    NO_INSETS,
    REPLAY_SLOTS,
    holdsWidestPhonePrompt,
    slotAreas,
    tenths,
    windowGeometry,
    windowInput,
} from "#tests/fixtures/board-geometry";
import {
    FACE_FLOOR,
    FULL_HAND,
    PAGE_GUTTER,
    PHONE_FELT_BY_HEIGHT,
    PHONE_OWN_FLOOR,
    PHONE_OWN_GIVEN_FOR_RIVER,
    SIDE_LANE_GAP,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardSlots } from "@/entities/table/lib/board-geometry-frame";
import { LYING_BODY, RIVER_ROW_SIZE } from "@/entities/tile";

/** The least air a phone's side strip keeps past its tiles' drawn edge above the own row (px), so they never touch. */
const SIDE_STRIP_OWN_AIR = 3;

/**
 * Whether a phone's felt is centred within rails that hold the cog, wider than its height's share only where a full
 * hand at the own floor or the column and its air needs it; its own row inside it with the gutter's air, the melds
 * ending at that air; the counters reaching its top-left edge; the cog and a one-column replay off it; and a replay's
 * panel clear of its controls.
 */
function feltPlaces(
    { box, lengths, tracks }: BoardGeometry,
    replay: BoardGeometry,
): Record<string, boolean> {
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const { corner = [], hand = [] } = slotAreas(tracks);
    const { actions = [] } = slotAreas(replay.tracks);
    const [replayLeft = 0] = actions;
    const [cornerLeft = 0] = corner;
    const feltLeft = length("felt-left");
    const feltRight = length("felt-right");
    const [handLeft = 0, , handRight = 0] = hand;
    const panelRight = box.width - (replay.lengths["overlay-right"] ?? 0);
    return {
        countersAtRim:
            length("counters-x") <= feltLeft + length("m") + 0.1 &&
            length("counters-x") + length("counters-w") >= feltLeft - 0.1,
        feltBounded:
            Math.abs(feltLeft + feltRight - box.width) <= 0.1 &&
            feltLeft >= length("m") + length("menu-size") &&
            (feltRight - feltLeft <= PHONE_FELT_BY_HEIGHT * box.height + 0.1 ||
                length("ow") <= PHONE_OWN_FLOOR ||
                Math.abs(
                    feltRight -
                        feltLeft -
                        (length("col-right") - length("col-left")) -
                        2 * PAGE_GUTTER,
                ) <= 0.1),
        ownRowInFelt:
            handLeft >= feltLeft + PAGE_GUTTER - 0.1 &&
            Math.abs(handRight - (feltRight - PAGE_GUTTER)) <= 0.1 &&
            handRight - handLeft >= FULL_HAND * length("ow") - 0.1,
        railsOffFelt:
            cornerLeft >= feltRight && (replay.replay !== "column" || replayLeft >= feltRight),
        replayPanelClear: panelRight <= replayLeft - 8 + 0.1,
    };
}

/**
 * Whether a phone's board stands on its table column inside its felt: the left bar holding the counters at the face
 * floor or more, every control in a bar, the felt between each side lane and its river's reserve under three river
 * tiles, both side strips' lines a full hand long and their tiles' drawn edge ending clear above the own row, the centre at its least size; the felt
 * centred, within rails a control wide, no wider than the height's share (or a full hand at the own floor, or the column
 * and its air), the own row inside it with its air, its melds ending at that air; the cog and a replay's column in the
 * right rail off the felt.
 */
function phonePlaces(geometry: BoardGeometry): Record<string, boolean> {
    const { box, lengths, strips, tracks } = geometry;
    function length(name: string): number {
        return lengths[name] ?? Number.NaN;
    }
    const areas = slotAreas(tracks);
    function area(slot: string): readonly number[] {
        return areas[slot] ?? [];
    }
    const rw = length("rw");
    const colLeft = length("col-left");
    const colRight = length("col-right");
    const lane = length("strip-depth") + SIDE_LANE_GAP;
    const rowTop = length("hand-top") - length("own-meld-rise");
    const leftStripFoot = area("strip-left")[3] ?? Infinity;
    const rightStripFoot = area("strip-right")[3] ?? Infinity;
    const replay = boardGeometry({
        appliedEdges: NO_INSETS,
        box,
        safeInsets: NO_INSETS,
        slots: REPLAY_SLOTS,
    });
    const [replayLeft = 0, replayTop = 0, replayRight = 0] =
        slotAreas(replay.tracks)["actions"] ?? [];
    return {
        ...feltPlaces(geometry, replay),
        centreWhole: length("w") >= Math.max(RIVER_ROW_SIZE * rw, 100) && length("c") >= 68,
        controlsInBars: [area("field"), area("furiten"), area("switches")].every(
            (place) => (place[2] ?? Infinity) <= colLeft,
        ),
        countersInLeftBar:
            length("counters-x") + length("counters-w") <= colLeft - 6 + 0.1 &&
            length("dora-w") >= FACE_FLOOR,
        feltUnderThreeTiles:
            length("reach-left") - (colLeft + lane) <= 3 * rw &&
            colRight - lane - length("reach-right") <= 3 * rw,
        fullHandAboveOwnRow:
            Math.min(strips?.left.line ?? 0, strips?.right.line ?? 0) >= length("full-reach") &&
            Math.max(leftStripFoot, rightStripFoot) + LYING_BODY.edge * rw <=
                rowTop - SIDE_STRIP_OWN_AIR,
        replayInRightBar:
            replayLeft >= colRight - 0.1 &&
            replayRight <= box.width - length("m") + 0.1 &&
            replayTop >= length("m") + length("menu-size"),
    };
}

describe("boardGeometry in a phone's browser", () => {
    it.each([
        { height: 360, width: 592 },
        { height: 375, width: 667 },
    ])(
        "sizes a $width x $height phone box's tiles and strips alike for a live board and a replay",
        (box) => {
            function placed(slots: BoardSlots): Pick<BoardGeometry, "strips"> & {
                readonly tiles: Record<"ow" | "rw", number | undefined>;
            } {
                const { lengths, strips } = boardGeometry({
                    appliedEdges: NO_INSETS,
                    box,
                    safeInsets: NO_INSETS,
                    slots,
                });
                return { strips, tiles: { ow: lengths["ow"], rw: lengths["rw"] } };
            }

            expect(placed(REPLAY_SLOTS)).toEqual(placed(LIVE_SLOTS));
        },
    );

    it.each([
        {
            browser: "iOS 26 Safari, its bars collapsed",
            height: 375,
            insets: NO_INSETS,
            width: 667,
        },
        { browser: "Android Chrome, its bars shown", height: 331, insets: NO_INSETS, width: 891 },
        {
            browser: "a phone narrower than its felt's rails, under the supported width",
            height: 320,
            insets: NO_INSETS,
            width: 568,
        },
        {
            browser: "Android Chrome, its bars collapsed",
            height: 387,
            insets: NO_INSETS,
            width: 891,
        },
    ])(
        "keeps a $width x $height phone box ($browser) a phone board whose river tile is at least the face floor over an own tile at its floor",
        ({ height, insets, width }) => {
            const { family, lengths } = windowGeometry({ height, width }, 0, insets);

            expect(family).toBe("phone");
            expect(lengths["rw"]).toBeGreaterThanOrEqual(FACE_FLOOR);
            expect(lengths["ow"]).toBeGreaterThanOrEqual(36);
            expect(lengths["oh"]).toBeGreaterThanOrEqual(48);
        },
    );

    it.each([
        {
            browser: "an iPhone 11 in iOS 26 Safari",
            height: 275,
            insets: { bottom: 0, left: 44, right: 44, top: 0 },
            width: 896,
        },
        {
            browser: "a Galaxy A25 in Android Chrome",
            height: 331,
            insets: NO_INSETS,
            width: 891,
        },
        {
            browser: "an iPhone SE in iOS 26 Safari",
            height: 236,
            insets: NO_INSETS,
            width: 667,
        },
        {
            browser: "an iPhone 13 in iOS 26 Safari",
            height: 251,
            insets: { bottom: 0, left: 47, right: 47, top: 0 },
            width: 844,
        },
    ])(
        "lays a $width x $height box ($browser, its bars shown) out as a phone board whose centre stays whole and reserves the side strips only the kans the box holds",
        ({ height, insets, width }) => {
            const { family, lengths } = windowGeometry({ height, width }, 0, insets);

            expect(family).toBe("phone");
            expect(lengths["side-reach"]).toBeLessThanOrEqual(
                (lengths["lines-end"] ?? 0) - (lengths["m"] ?? 0),
            );
            expect(lengths["c"]).toBeGreaterThanOrEqual(68 - 1);
        },
    );

    it.each([667, 750, 844])(
        "never shrinks the river tile of a %ipx wide phone board as its browser's bars leave it taller, up to a face it reads at",
        (width) => {
            const rivers = [236, 240, 244, 248, 252, 256, 260, 264, 268, 272].map(
                (height) => windowGeometry({ height, width }).lengths["rw"] ?? Number.NaN,
            );

            expect(rivers).toEqual(rivers.toSorted((one, other) => one - other));
            expect(rivers.at(-1)).toBeGreaterThanOrEqual(FACE_FLOOR);
        },
    );

    it.each([236, 253, 261])(
        "keeps a replay's controls under the settings button on a 750 x %i phone board, where a smaller own tile at the same river tile makes them room",
        (height) => {
            const { areas, lengths } = boardGeometry({
                ...windowInput({ height, width: 750 }, 0, NO_INSETS),
                slots: REPLAY_SLOTS,
            });
            const buttonFoot = (lengths["m"] ?? Number.NaN) + (lengths["menu-size"] ?? Number.NaN);

            expect(areas["actions"]?.top).toBeGreaterThanOrEqual(buttonFoot);
        },
    );

    it.each([{ height: 275, insets: { bottom: 0, left: 44, right: 44, top: 0 }, width: 896 }])(
        "stands a $width x $height box's side lanes beside its own row where above it they would cost the river tile, not hold three kans at the face floor or not leave the decisions' band the widest prompt's rows, both lines and the bars down to the board's foot, its felt holding the column within rails that hold the controls, held as the box grows a pixel taller, the counters crossing its rim",
        ({ height, insets, width }) => {
            const { box, lengths, strips, tracks } = windowGeometry({ height, width }, 0, insets);
            function length(name: string): number {
                return lengths[name] ?? Number.NaN;
            }
            const areas = slotAreas(tracks);
            const foot = box.height - length("m");

            expect({
                leftLaneShortOfRow: Math.round(
                    length("own-start") - (areas["strip-left"]?.[2] ?? Number.NaN),
                ),
                leftLine: strips?.left.line,
                rightLaneShortOfRow: Math.round(
                    (areas["strip-right"]?.[0] ?? Number.NaN) -
                        length("own-start") -
                        length("own-row-w"),
                ),
                rightLine: strips?.right.line,
                switchesFoot: areas["switches"]?.[3],
            }).toEqual({
                leftLaneShortOfRow: 6,
                leftLine: foot - length("m"),
                rightLaneShortOfRow: 6,
                rightLine: foot - length("m"),
                switchesFoot: tenths([foot])[0],
            });
            const shorter = windowGeometry({ height: height - 1, width }, 0, insets).lengths;
            expect({
                countersCrossRim: length("counters-x") + length("counters-w") > length("felt-left"),
                feltHeldAcrossHeight:
                    Math.abs((shorter["felt-left"] ?? 0) - length("felt-left")) <= PAGE_GUTTER,
                feltHoldsColumn:
                    length("felt-left") <= length("col-left") &&
                    length("felt-right") >= length("col-right") &&
                    Math.abs(length("felt-left") + length("felt-right") - box.width) <= 0.1,
                railsHoldControls:
                    length("felt-left") >=
                    length("m") + Math.max(length("replay-w"), length("menu-size")),
            }).toEqual({
                countersCrossRim: true,
                feltHeldAcrossHeight: true,
                feltHoldsColumn: true,
                railsHoldControls: true,
            });
        },
    );
});

describe("boardGeometry", () => {
    it.each([
        { height: 375, insets: NO_INSETS, width: 667 },
        { height: 539, insets: NO_INSETS, width: 1024 },
        { height: 539, insets: NO_INSETS, width: 1280 },
        { height: 390, insets: { bottom: 21, left: 47, right: 47, top: 0 }, width: 844 },
        { height: 530, insets: { bottom: 21, left: 44, right: 44, top: 0 }, width: 896 },
    ])(
        "gives a $width x $height window a phone board with small chrome, no gutter and a bare bottom edge, whichever padding the page holds",
        ({ height, insets, width }) => {
            for (const applied of [0, 10]) {
                expect(windowGeometry({ height, width }, applied, insets)).toMatchObject({
                    box: {
                        height: height - insets.top,
                        width: width - insets.left - insets.right,
                    },
                    chrome: "small",
                    family: "phone",
                    gutter: 0,
                });
            }
        },
    );

    it("never drops a phone's own tile by more than the river's 2px give as its window grows in height across the old cliff at 800 across", () => {
        const owns = Array.from(
            { length: 61 },
            (_unused, step) =>
                windowGeometry({ height: 380 + step, width: 800 }).lengths["ow"] ?? 0,
        );

        expect(
            owns.filter((ow, step) => ow < (owns[step - 1] ?? 0) - PHONE_OWN_GIVEN_FOR_RIVER),
        ).toEqual([]);
    });

    it("keeps a 770 x 300 phone's band holding the widest prompt", () => {
        expect(holdsWidestPhonePrompt(windowInput({ height: 300, width: 770 }, 0, NO_INSETS))).toBe(
            true,
        );
    });

    it.each([
        { height: 375, width: 667 },
        { height: 390, width: 667 },
        { height: 354, width: 724 },
        { height: 360, width: 800 },
        { height: 390, width: 750 },
        { height: 379, width: 761 },
        { height: 414, width: 808 },
        { height: 480, width: 850 },
        { height: 430, width: 932 },
        { height: 414, width: 1000 },
        { height: 500, width: 1024 },
    ])(
        "sizes a $width x $height window's phone board's tiles jointly in its felt: the own row inside it with its air, the felt bounded by the height and its rails, the left bar holding the counters, the side strips' lines a full hand long above the own row, the felt beside each side river under three river tiles, every control in a bar, the cog and a replay's column in the right rail off the felt",
        ({ height, width }) => {
            expect(phonePlaces(windowGeometry({ height, width }))).toEqual({
                centreWhole: true,
                controlsInBars: true,
                countersAtRim: true,
                countersInLeftBar: true,
                feltBounded: true,
                feltUnderThreeTiles: true,
                fullHandAboveOwnRow: true,
                ownRowInFelt: true,
                railsOffFelt: true,
                replayInRightBar: true,
                replayPanelClear: true,
            });
        },
    );
});
