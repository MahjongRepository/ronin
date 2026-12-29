import { type TemplateResult, render } from "lit-html";
import { describe, expect, test } from "vitest";

import { type DiscardTile, Discards, LYING_BODY } from "@/entities/tile";

function renderTo(template: TemplateResult): HTMLElement {
    const el = document.createElement("div");
    render(template, el);
    return el;
}

function makeTiles(count: number, overrides?: Partial<DiscardTile>): DiscardTile[] {
    const faces = [
        "1m",
        "2m",
        "3m",
        "4m",
        "5m",
        "6m",
        "7m",
        "8m",
        "9m",
        "1p",
        "2p",
        "3p",
        "4p",
        "5p",
        "6p",
        "7p",
        "8p",
        "9p",
        "1s",
        "2s",
    ] as const;
    return Array.from({ length: count }, (_unused, i) => ({
        face: faces[i % faces.length],
        ...overrides,
    }));
}

describe("Discards tile classes", () => {
    test("reserves a riichi discard its sideways oblique slot, foreshortened along the screen's y axis in every river", () => {
        const slots = ([0, 90] as const).map((turn) => {
            const wrapper = renderTo(
                Discards([{ face: "5s", riichi: true }], "run-on", turn),
            ).querySelector<HTMLElement>(".discard-tile-riichi");
            return ["--slot-across-share", "--slot-down-share"].map((name) =>
                Number(wrapper?.style.getPropertyValue(name)),
            );
        });

        expect(slots).toEqual([
            [1, LYING_BODY.topShare],
            [LYING_BODY.topShare, 1],
        ]);
    });
});

function unevenTurns(river: readonly DiscardTile[]): string[] {
    const tiles = renderTo(Discards(river, "wrap", 90)).querySelectorAll<HTMLElement>(".tile");
    return Array.from(tiles, (tile) => tile.style.getPropertyValue("--uneven-turn"));
}

describe("Discards uneven turns", () => {
    test("leaves every laid tile at its own turn as the river grows, so only the new tile moves", () => {
        const river = makeTiles(20).map((tile, index) => ({ ...tile, tileId: index * 5 }));
        const full = unevenTurns(river);

        expect(new Set(full).size).toBeGreaterThan(10);
        for (const count of [1, 7, 19]) {
            expect(unevenTurns(river.slice(0, count))).toEqual(full.slice(0, count));
        }
    });
});

describe("Discards latest discard", () => {
    function latestBordered(
        count: number,
        turn: 0 | 90 | 180 | 270,
        riichiIndex: number | null = null,
    ): boolean {
        const tiles = makeTiles(count).map((tile, index) => ({
            ...tile,
            last: index === count - 1,
            riichi: index === riichiIndex,
        }));
        const overflow = turn === 0 || turn === 180 ? "run-on" : "wrap";
        return (
            renderTo(Discards(tiles, overflow, turn))
                .querySelector(".discard-tile--last")
                ?.classList.contains("discard-tile--bordered") ?? false
        );
    }

    test("is bordered along a side river's column past its first tile, and across a top or bottom row only where the row before reaches under it, a sideways riichi tile widening that row", () => {
        expect(latestBordered(3, 90)).toBe(true);
        expect(latestBordered(7, 270)).toBe(false);
        expect(latestBordered(3, 0)).toBe(false);
        expect(latestBordered(8, 180)).toBe(true);
        expect(latestBordered(19, 0)).toBe(false);
        expect(latestBordered(19, 0, 8)).toBe(true);
    });
});

describe("Discards row splitting", () => {
    test("a side river wraps 20 tiles into a fourth row of two, where a top or bottom river runs its third row on to eight", () => {
        function rowLengths(overflow: "run-on" | "wrap"): number[] {
            return [
                ...renderTo(Discards(makeTiles(20), overflow)).querySelectorAll(".discard-row"),
            ].map((row) => row.querySelectorAll(":scope > .discard-tile").length);
        }
        expect(rowLengths("wrap")).toEqual([6, 6, 6, 2]);
        expect(rowLengths("run-on")).toEqual([6, 6, 8]);
    });
});

describe("Discards paint order", () => {
    const TURNS = [0, 90, 180, 270] as const;

    function screenPlace(turn: (typeof TURNS)[number], row: number, index: number) {
        return {
            0: { across: index, down: row },
            180: { across: -index, down: -row },
            270: { across: row, down: -index },
            90: { across: -row, down: index },
        }[turn];
    }

    function tilesPaintedOverTheirSuccessor(turn: (typeof TURNS)[number]): string[] {
        const el = renderTo(Discards(makeTiles(20), "wrap", turn));
        const rows = [...el.querySelectorAll(".discard-row")].map((row) => [
            ...row.querySelectorAll<HTMLElement>(":scope > .discard-tile"),
        ]);
        const painted = rows
            .flatMap((row, rowIndex) =>
                row.map((tile, index) => ({
                    ...screenPlace(turn, rowIndex, index),
                    level: Number(tile.style.zIndex),
                })),
            )
            .toSorted((one, other) => one.level - other.level);
        const orderAt = new Map(
            painted.map(({ across, down }, order) => [`${across},${down}`, order]),
        );
        return painted.flatMap(({ across, down }, order) =>
            [`${across + 1},${down}`, `${across},${down + 1}`]
                .filter((next) => (orderAt.get(next) ?? Infinity) < order)
                .map((next) => `${across},${down} over ${next}`),
        );
    }

    function joined(el: HTMLElement): boolean[][] {
        return [...el.querySelectorAll(".discard-row")].map((row) =>
            [...row.querySelectorAll('.tile__body use[href^="#body-"]:not(.tile__apart)')].map(
                (use) => use.getAttribute("href")?.endsWith("-joined") === true,
            ),
        );
    }

    test("paints each tile after the ones to its left and above it on the screen, so no shadow falls on a tile, whatever the river's turn", () => {
        expect(TURNS.map((turn) => tilesPaintedOverTheirSuccessor(turn))).toEqual([[], [], [], []]);
    });

    test("squares a tile's top against the one above it on the screen, whatever the river's turn", () => {
        const tiles = makeTiles(8);
        const rivers = [
            Discards(tiles, "run-on", 0),
            Discards(tiles, "run-on", 180),
            Discards(tiles, "wrap", 270),
            Discards(tiles, "wrap", 90),
        ].map((river) => renderTo(river));

        expect(rivers.map((river) => joined(river))).toEqual([
            [
                [false, false, false, false, false, false],
                [true, true],
            ],
            [
                [true, true, false, false, false, false],
                [false, false],
            ],
            [
                [true, true, true, true, true, false],
                [true, false],
            ],
            [
                [false, true, true, true, true, true],
                [false, true],
            ],
        ]);
    });

    test("squares a tile's top where only a sideways riichi tile's extra width reaches it, whether or not the next discard has settled", () => {
        function squared(turn: 0 | 180, count: number, riichiIndex: number, latest: boolean) {
            const tiles = makeTiles(count).map((tile, index) => ({
                ...tile,
                last: latest && index === count - 1,
                riichi: index === riichiIndex,
            }));
            return joined(renderTo(Discards(tiles, "run-on", turn)));
        }

        expect(squared(0, 20, 8, false)[2]).toEqual([
            true,
            true,
            true,
            true,
            true,
            true,
            true,
            false,
        ]);
        for (const latest of [true, false]) {
            expect(squared(180, 8, 6, latest)[0]?.slice(0, 2)).toEqual([true, true]);
        }
    });

    test("keeps the round top of the latest discard, which lies apart, and of the tile it would lie over", () => {
        const tiles = makeTiles(8).map((tile, index) => ({ ...tile, last: index === 7 }));
        const rivers = ([0, 180, 270, 90] as const).map((turn) =>
            joined(renderTo(Discards(tiles, "wrap", turn))),
        );

        expect(rivers.map((rows) => [rows[0]?.[1], ...(rows[1] ?? [])])).toEqual([
            [false, true, false],
            [false, false, false],
            [true, false, false],
            [true, false, false],
        ]);
    });

    test("draws a side river's riichi discard upright on the screen and its others across", () => {
        const el = renderTo(
            Discards(
                makeTiles(2).map((tile, index) => ({ ...tile, riichi: index === 1 })),
                "wrap",
                90,
            ),
        );

        expect(
            [...el.querySelectorAll('.tile__body use[href^="#body-"]:not(.tile__apart)')].map(
                (use) => use.getAttribute("href"),
            ),
        ).toEqual(["#body-lying-sideways", "#body-lying-joined"]);
    });
});
