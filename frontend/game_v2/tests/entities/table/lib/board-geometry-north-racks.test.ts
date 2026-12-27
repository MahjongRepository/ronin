import { describe, expect, it } from "vitest";

import {
    NO_INSETS,
    REPLAY_SLOTS,
    SEATED_SLOTS,
    overlaps,
    windowInput,
} from "#tests/fixtures/board-geometry";
import { cogSquare, riverReserves } from "#tests/fixtures/board-rects";
import { LYING_Y_SHARE, PAGE_GUTTER, TILE_ASPECT } from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { PLATE_GAP } from "@/entities/table/lib/board-geometry-controls";
import { type BoardRect, type BoardSlots } from "@/entities/table/lib/board-geometry-frame";
import { northRacks } from "@/entities/table/lib/board-geometry-north-racks";
import { boardViewValues, pillBox, tableView } from "@/entities/table/lib/table-view";
import { SEAT_POSITIONS, type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

const FLOATING_OVER_THE_TABLE: ReadonlySet<string> = new Set(["actions", "field", "toasts"]);
const RON_AND_PASS = 2;
const FULL_RACK = 4;

function boardWithRacks(
    width: number,
    height: number,
    gutter: number,
    slots: BoardSlots = SEATED_SLOTS,
): BoardGeometry {
    return northRacks(
        boardGeometry({ ...windowInput({ height, width }, gutter, NO_INSETS), slots }),
        slots,
    );
}

function drawnRack({ areas, lengths }: BoardGeometry, seat: SeatPosition): BoardRect {
    const rack = areas[`norths-${seat}`]!;
    return { ...rack, bottom: rack.bottom + LYING_BODY.edge * lengths["norths-tile"]! };
}

function ronRow({ areas, lengths }: BoardGeometry): BoardRect {
    const band = areas["actions"]!;
    return { ...band, top: band.bottom - lengths["call-h"]! };
}

function otherPlaces(board: BoardGeometry, seat: SeatPosition): readonly [string, BoardRect][] {
    const others: Readonly<Record<string, BoardRect>> = {
        ...board.areas,
        ...riverReserves(board),
        corner: cogSquare(board)!,
        ...Object.fromEntries(
            SEAT_POSITIONS.map((plate) => [`plate-${plate}`, pillBox(board, plate)]),
        ),
    };
    return Object.entries(others).filter(
        ([name]) => name !== `norths-${seat}` && !FLOATING_OVER_THE_TABLE.has(name),
    );
}

function pastFirstNorth({ areas, lengths }: BoardGeometry): BoardRect {
    const rack = areas["norths-right"]!;
    return { ...rack, bottom: rack.bottom - LYING_Y_SHARE * lengths["norths-tile"]! };
}

function centre({ bottom, left, right, top }: BoardRect): readonly [number, number] {
    return [(left + right) / 2, (top + bottom) / 2];
}

function nearestPlate(board: BoardGeometry, rack: BoardRect): SeatPosition {
    const [rackX, rackY] = centre(rack);
    function away(seat: SeatPosition): number {
        const [plateX, plateY] = centre(pillBox(board, seat));
        return Math.hypot(plateX - rackX, plateY - rackY);
    }
    return SEAT_POSITIONS.reduce((near, seat) => (away(seat) < away(near) ? seat : near));
}

function laidNorths(board: BoardGeometry, seat: "bottom" | "top", laid: number): BoardRect {
    const rack = drawnRack(board, seat);
    const taken = Math.min(laid * board.lengths["norths-tile"]!, rack.right - rack.left);
    return seat === "bottom"
        ? { ...rack, right: rack.left + taken }
        : { ...rack, left: rack.right - taken };
}

function oneWait(board: BoardGeometry, seat: SeatPosition, laid: number): BoardRect {
    const values = new Map(boardViewValues(tableView(board)));
    const across =
        laid > 0 && (seat === "bottom" || seat === "top")
            ? `-${seat}-norths-${laid}-x`
            : `-${seat}-x`;
    const [left, top, tile] = [across, `-${seat}-y`, "-tile"].map((name) =>
        Number.parseFloat(values.get(`--geo-waits${name}`)!),
    );
    const grows = seat === "right" || seat === "top" ? -tile! : tile!;
    const half = (TILE_ASPECT * tile!) / 2;
    return {
        bottom: top! + half,
        left: Math.min(left!, left! + grows),
        right: Math.max(left!, left! + grows),
        top: top! - half,
    };
}

describe("northRacks", () => {
    it.each([
        [667, 236, 0],
        [667, 375, 0],
        [750, 390, 0],
        [808, 275, 0],
        [844, 390, 0],
        [891, 331, 0],
        [932, 430, 0],
        [768, 954, PAGE_GUTTER],
        [1024, 768, PAGE_GUTTER],
        [1100, 1040, PAGE_GUTTER],
        [1280, 720, PAGE_GUTTER],
        [1366, 657, PAGE_GUTTER],
        [1440, 900, PAGE_GUTTER],
        [1920, 1080, PAGE_GUTTER],
        [1920, 1200, PAGE_GUTTER],
        [2560, 1440, PAGE_GUTTER],
    ])(
        "keeps a %ix%i window's four racks by their own plates, clear of full rivers and the waits, a ron's buttons over the right one's first North at most",
        (width, height, gutter) => {
            const board = boardWithRacks(width, height, gutter);
            const offered = boardWithRacks(width, height, gutter, {
                ...SEATED_SLOTS,
                decisionCapacity: RON_AND_PASS,
            });

            const met = SEAT_POSITIONS.flatMap((seat) => {
                const rack = drawnRack(board, seat);
                return otherPlaces(board, seat)
                    .filter(([, place]) => overlaps(rack, place))
                    .map(([name]) => `norths-${seat} x ${name}`);
            });
            const ron = ronRow(offered);
            const underButtons = [
                overlaps(drawnRack(board, "left"), ron),
                overlaps(drawnRack(board, "top"), ron),
                overlaps(pastFirstNorth(board), ron),
            ];
            const waitsOnRacks = SEAT_POSITIONS.flatMap((waits) =>
                SEAT_POSITIONS.filter((seat) =>
                    overlaps(oneWait(board, waits, FULL_RACK), drawnRack(board, seat)),
                ).map((seat) => `${waits} waits x norths-${seat}`),
            );
            const ownPill = pillBox(board, "bottom");
            const topPill = pillBox(board, "top");
            const gaps = [0, 1, 2, 3, FULL_RACK].flatMap((laid) => [
                oneWait(board, "bottom", laid).left -
                    Math.max(ownPill.right, laidNorths(board, "bottom", laid).right),
                Math.min(topPill.left, laidNorths(board, "top", laid).left) -
                    oneWait(board, "top", laid).right,
            ]);
            const owners = SEAT_POSITIONS.map((seat) =>
                nearestPlate(board, drawnRack(board, seat)),
            );

            expect(met).toEqual([]);
            expect(underButtons).toEqual([false, false, false]);
            expect(waitsOnRacks).toEqual([]);
            expect(gaps.map(Math.round)).toEqual(gaps.map(() => PLATE_GAP));
            expect(owners).toEqual(SEAT_POSITIONS);
            expect(SEAT_POSITIONS.map((seat) => offered.areas[`norths-${seat}`])).toEqual(
                SEAT_POSITIONS.map((seat) => board.areas[`norths-${seat}`]),
            );
        },
    );

    it.each([
        [1024, 768],
        [1200, 1000],
        [1280, 640],
        [1280, 720],
        [1280, 1024],
        [1366, 657],
        [1440, 700],
        [1440, 900],
        [1920, 1080],
    ])(
        "keeps a %ix%i replay's racks clear of its standing controls, the rivers and the plates",
        (width, height) => {
            const board = boardWithRacks(width, height, PAGE_GUTTER, REPLAY_SLOTS);

            const met = SEAT_POSITIONS.flatMap((seat) => {
                const rack = drawnRack(board, seat);
                return [...otherPlaces(board, seat), ["controls", board.areas["actions"]!] as const]
                    .filter(([, place]) => overlaps(rack, place))
                    .map(([name]) => `norths-${seat} x ${name}`);
            });

            expect(met).toEqual([]);
        },
    );
});
