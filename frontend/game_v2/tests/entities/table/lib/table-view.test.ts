import { assert, describe, expect, it } from "vitest";

import { TILE_ASPECT, TOP_HAND_EDGE_SHARE } from "@/entities/table/lib/board-constants";
import { boardGeometry } from "@/entities/table/lib/board-geometry";
import { phoneBandHoldsPrompt } from "@/entities/table/lib/board-geometry-decisions";
import { type BoardBox, type BoardRect } from "@/entities/table/lib/board-geometry-frame";
import {
    type TableView,
    boardViewValues,
    surfaceViewValues,
    tableView,
} from "@/entities/table/lib/table-view";

const NO_EDGES = { bottom: 0, left: 0, right: 0, top: 0 };

const WIDE: readonly (readonly [string, BoardBox])[] = [
    ["a 2560x1440 window", { height: 1440, width: 2560 }],
    ["a 1440x900 window", { height: 900, width: 1440 }],
    ["a 1280x800 window", { height: 800, width: 1280 }],
    ["a laptop's 1366x657 window", { height: 657, width: 1366 }],
    ["a 1840x1380 window", { height: 1380, width: 1840 }],
    ["a tall 1680x1220 window", { height: 1220, width: 1680 }],
];

const WIDTH_BOUND: readonly (readonly [string, BoardBox])[] = [
    ["a 1024x768 window", { height: 768, width: 1024 }],
    ["an 800x600 window", { height: 600, width: 800 }],
    ["a 1000x1000 window", { height: 1000, width: 1000 }],
];

const SHORTEST_PHONE: readonly [string, BoardBox] = [
    "a 667x375 phone",
    { height: 375, width: 667 },
];

function viewOf(box: BoardBox): {
    readonly screen: ReturnType<typeof boardGeometry>;
    readonly view: ReturnType<typeof tableView>;
} {
    const screen = boardGeometry({
        appliedEdges: NO_EDGES,
        box,
        safeInsets: NO_EDGES,
        slots: { band: "play" as const },
    });
    return { screen, view: tableView(screen) };
}

function cssAffine(value: string): (left: number, top: number) => [number, number] {
    const [scaleX = 0, skewY = 0, skewX = 0, scaleY = 0, moveX = 0, moveY = 0] = value
        .replace(/^matrix\(|\)$/g, "")
        .split(",")
        .map(Number);
    return (left, top) => [
        scaleX * left + skewX * top + moveX,
        skewY * left + scaleY * top + moveY,
    ];
}

function topHandFoot(view: TableView): number {
    return (TILE_ASPECT + TOP_HAND_EDGE_SHARE) * (view.plane.lengths["rw"] ?? 0);
}

function topHandCameras(view: TableView): {
    readonly backScale: number;
    readonly concealed: (left: number, top: number) => [number, number];
    readonly revealed: (left: number, top: number) => [number, number];
} {
    const values = Object.fromEntries(surfaceViewValues(view));
    return {
        backScale: Number(values["--geo-top-hand-back-scale"]),
        concealed: cssAffine(values["--geo-camera-top-hand"] ?? ""),
        revealed: cssAffine(values["--geo-camera-top-hand-revealed"] ?? ""),
    };
}

function shownBackAspect(view: TableView, hand: (left: number, top: number) => number[]): number {
    const width = view.pieces["strip-top"].right - view.pieces["strip-top"].left;
    const foot = topHandFoot(view);
    const tileWidth = view.plane.lengths["rw"] ?? 0;
    const shownTileWidth = ((hand(width, foot)[0] - hand(0, foot)[0]) / width) * tileWidth;
    return (hand(0, foot)[1] - hand(0, 0)[1]) / shownTileWidth;
}

describe("the top hand", () => {
    it.each([...WIDE, ...WIDTH_BOUND, SHORTEST_PHONE])(
        "concealed on %s: on the revealed hand's foot at its width, a back at most 1.34 tall, as a revealing back scaled from its foot, its foot clear of the top river's third-row latest discard",
        (_shape, box) => {
            const { view } = viewOf(box);
            const { backScale, concealed, revealed } = topHandCameras(view);
            const width = view.pieces["strip-top"].right - view.pieces["strip-top"].left;
            const foot = topHandFoot(view);

            for (const along of [0, width]) {
                expect(concealed(along, foot)).toEqual(
                    revealed(along, foot).map((at) => expect.closeTo(at, 3)),
                );
                expect(concealed(along, 0)).toEqual(
                    revealed(along, foot * (1 - backScale)).map((at) => expect.closeTo(at, 3)),
                );
            }
            expect(shownBackAspect(view, concealed)).toBeCloseTo(
                Math.min(shownBackAspect(view, revealed), 1.34),
                3,
            );
            expect(view.pieces["strip-top"].top + foot).toBeLessThanOrEqual(
                view.pieces["river-top"].top - (view.plane.lengths["latest-drop-gap"] ?? 0),
            );
        },
    );
});

describe("tableView between the grid's windows", () => {
    it("never moves a phone's river tile more than 2px between neighbours 20 across or 10 down apart off the grid, 3px where the widest prompt first fits", () => {
        const widths = Array.from({ length: 15 }, (_unused, across) => 645 + 20 * across);
        const heights = Array.from({ length: 20 }, (_unused, down) => 305 + 10 * down);
        const boards = heights.map((height) =>
            widths.map((width) => {
                const { screen } = viewOf({ height, width });
                if (screen.family !== "phone") {
                    return null;
                }
                return {
                    holdsPrompt: phoneBandHoldsPrompt(screen.lengths),
                    river: screen.lengths["rw"] ?? 0,
                };
            }),
        );
        const cliffs = boards.flatMap((row, down) =>
            row.flatMap((board, across) =>
                [
                    [row[across + 1], widths[across + 1], heights[down]] as const,
                    [boards[down + 1]?.[across], widths[across], heights[down + 1]] as const,
                ].flatMap(([next, width, height]) => {
                    if (board === null || next === null || next === undefined) {
                        return [];
                    }
                    const bound = board.holdsPrompt === next.holdsPrompt ? 2 : 3;
                    return Math.abs(next.river - board.river) <= bound
                        ? []
                        : [
                              `${widths[across]}x${heights[down]} ${board.river} -> ${width}x${height} ${next.river}`,
                          ];
                }),
            ),
        );

        expect(cliffs).toStrictEqual([]);
    });
});

describe("a pocket board's hide-stickers button", () => {
    it.each([
        { height: 580, width: 780 },
        { height: 580, width: 880 },
        { height: 700, width: 940 },
        { height: 748, width: 1004 },
        { height: 880, width: 1180 },
        { height: 940, width: 1260 },
        { height: 1030, width: 1380 },
        { height: 1180, width: 1580 },
    ])(
        "stands clear of the play switches and the furiten mark over them on the left at $width x $height",
        (box) => {
            const { screen, view } = viewOf(box);
            const values = new Map(boardViewValues(view));
            function px(name: string): number {
                return Number.parseFloat(values.get(`--geo-sticker-mute-${name}`) ?? "");
            }
            const half = px("size") / 2;
            const { furiten, switches } = screen.areas;
            assert(furiten !== undefined && switches !== undefined);
            function clearOf(rect: BoardRect): boolean {
                return (
                    px("left-x") - half >= rect.right ||
                    px("left-x") + half <= rect.left ||
                    px("left-y") - half >= rect.bottom ||
                    px("left-y") + half <= rect.top
                );
            }

            expect(screen.arrangement).toBe("pocket");
            expect({ furiten: clearOf(furiten), switches: clearOf(switches) }).toEqual({
                furiten: true,
                switches: true,
            });
        },
    );
});

describe("a riichi's chip", () => {
    it.each([
        ...WIDE,
        ...WIDTH_BOUND,
        SHORTEST_PHONE,
        ["a phone's Safari box", { height: 236, width: 667 }] as const,
    ])(
        "under a first-row tile stays off the own hand on %s, its entrance's largest frame included",
        (_shape, box) => {
            const { screen, view } = viewOf(box);
            const values = Object.fromEntries(boardViewValues(view));
            const { lengths } = screen;
            const compassShift =
                (lengths["compass-river-extra"] ?? 0) -
                (lengths["compass-inset"] ?? 0) -
                (lengths["compass-river-trim"] ?? 0);
            const top =
                Number.parseFloat(values["--geo-shown-riichi-bottom-0"] ?? "") +
                Math.max(0, compassShift);
            const text = Number.parseFloat(values["--geo-riichi-callout-text"] ?? "");
            const largestChip = 1.06 * 1.2 * text;

            expect(top + largestChip).toBeLessThanOrEqual(
                (lengths["hand-top"] ?? 0) - (lengths["own-meld-rise"] ?? 0),
            );
        },
    );
});
