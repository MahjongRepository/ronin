import { describe, expect, it } from "vitest";

import { NO_INSETS, SEATED_SLOTS, overlaps, windowInput } from "#tests/fixtures/board-geometry";
import { cogSquare, riverReserves } from "#tests/fixtures/board-rects";
import { FACE_FLOOR, PAGE_GUTTER } from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardRect } from "@/entities/table/lib/board-geometry-frame";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import { pillBox } from "@/entities/table/lib/table-view";
import { SEAT_POSITIONS } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

const RACKS = SEAT_POSITIONS.map((seat) => `norths-${seat}`);
const FLOATING_OVER_THE_TABLE: ReadonlySet<string> = new Set(["actions", "field", "toasts"]);

function boardWithRacks(width: number, height: number, gutter: number): BoardGeometry {
    return norths(
        boardGeometry({
            ...windowInput({ height, width }, gutter, NO_INSETS),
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
        ...Object.fromEntries(
            SEAT_POSITIONS.map((seat) => [`plate-${seat}`, pillBox(board, seat)]),
        ),
    };
    return Object.entries(others).filter(
        ([name]) => name !== rack && !FLOATING_OVER_THE_TABLE.has(name),
    );
}

describe("norths", () => {
    it.each([
        [667, 236, 0],
        [667, 375, 0],
        [750, 390, 0],
        [808, 275, 0],
        [891, 331, 0],
        [932, 430, 0],
        [768, 954, PAGE_GUTTER],
        [1024, 768, PAGE_GUTTER],
        [1280, 720, PAGE_GUTTER],
        [1366, 657, PAGE_GUTTER],
        [1440, 900, PAGE_GUTTER],
        [1920, 1080, PAGE_GUTTER],
        [2560, 1440, PAGE_GUTTER],
    ])(
        "lays a %ix%i window's four racks at a readable face clear of every other place",
        (width, height, gutter) => {
            const board = boardWithRacks(width, height, gutter);

            const met = RACKS.flatMap((rack) =>
                otherPlaces(board, rack)
                    .filter(([, place]) => overlaps(drawnRack(board, rack), place))
                    .map(([name]) => `${rack} x ${name}`),
            );

            expect(met).toEqual([]);
            expect(board.lengths["norths-tile"]).toBeGreaterThanOrEqual(FACE_FLOOR);
        },
    );
});
