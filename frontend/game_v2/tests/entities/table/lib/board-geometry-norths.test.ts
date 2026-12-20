import { describe, expect, it } from "vitest";

import { NO_INSETS, SEATED_SLOTS, overlaps } from "#tests/fixtures/board-geometry";
import { cogSquare, riverReserves } from "#tests/fixtures/board-rects";
import { FACE_FLOOR } from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardRect } from "@/entities/table/lib/board-geometry-frame";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import { LYING_BODY } from "@/entities/tile";

const RACKS = ["norths-bottom", "norths-right", "norths-top"];
const VACANT: ReadonlySet<string> = new Set(["strip-left", "river-left", "river-left-wrap"]);

function boardWithRacks(width: number, height: number): BoardGeometry {
    return norths(
        boardGeometry({
            appliedEdges: NO_INSETS,
            box: { height, width },
            safeInsets: NO_INSETS,
            slots: SEATED_SLOTS,
        }),
    );
}

function drawnRack({ areas, lengths }: BoardGeometry, name: string): BoardRect {
    const rack = areas[name]!;
    return { ...rack, bottom: rack.bottom + LYING_BODY.edge * lengths["norths-tile"]! };
}

function otherPlaces(
    board: BoardGeometry,
    rack: string,
): readonly (readonly [string, BoardRect])[] {
    const others: Readonly<Record<string, BoardRect>> = {
        ...board.areas,
        ...riverReserves(board),
        corner: cogSquare(board)!,
    };
    return Object.entries(others).filter(([name]) => name !== rack && !VACANT.has(name));
}

describe("norths", () => {
    it.each([
        [667, 375],
        [750, 390],
        [808, 275],
        [891, 331],
        [1420, 880],
    ])(
        "lays a %ix%i board's racks at a readable face clear of every other place",
        (width, height) => {
            const board = boardWithRacks(width, height);

            const met = RACKS.flatMap((rack) =>
                otherPlaces(board, rack)
                    .filter(([, place]) => overlaps(drawnRack(board, rack), place))
                    .map(([name]) => `${rack} x ${name}`),
            );

            expect(met).toEqual([]);
            expect(board.lengths["norths-tile"]).toBeGreaterThanOrEqual(FACE_FLOOR);
        },
    );

    it("keeps a squarish window's faces readable, its top rack over the right seat's lane", () => {
        const board = boardWithRacks(839, 825);

        expect(board.lengths["norths-tile"]).toBeGreaterThanOrEqual(FACE_FLOOR);
        expect(overlaps(drawnRack(board, "norths-top"), board.areas["strip-right"]!)).toBe(false);
        expect(overlaps(drawnRack(board, "norths-top"), cogSquare(board)!)).toBe(false);
    });
});
