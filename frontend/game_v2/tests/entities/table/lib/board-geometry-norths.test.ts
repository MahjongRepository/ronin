import { describe, expect, it } from "vitest";

import { NO_INSETS, SEATED_SLOTS, overlaps, windowInput } from "#tests/fixtures/board-geometry";
import { cogSquare, riverReserves } from "#tests/fixtures/board-rects";
import {
    LYING_Y_SHARE,
    MELD_GAP_EXTRA,
    MELD_UNITS,
    OWN_DRAWN_GAP,
    PAGE_GUTTER,
    STACKED_DEPTH,
    TILE_ASPECT,
    TILE_UNITS,
} from "@/entities/table/lib/board-constants";
import { type BoardGeometry, boardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardRect } from "@/entities/table/lib/board-geometry-frame";
import { norths } from "@/entities/table/lib/board-geometry-norths";
import {
    type MeldPlace,
    type StripLayout,
    type StripSeat,
    handLength,
    ownMeldTile,
    stripLayout,
} from "@/entities/table/lib/strip-layout";
import { SEAT_POSITIONS, type SeatPosition } from "@/entities/table/model/board-types";
import { LYING_BODY } from "@/entities/tile";

const STRIP_SEATS: readonly StripSeat[] = ["left", "right", "top"];
const MELD_COUNTS = [0, 1, 2, 3, 4];
const TOUCH = 0.01;

type Named = readonly [string, BoardRect];

function boardOf(width: number, height: number, gutter: number): BoardGeometry {
    return boardGeometry({
        ...windowInput({ height, width }, gutter, NO_INSETS),
        slots: SEATED_SLOTS,
    });
}

function layoutOf(board: BoardGeometry, seat: StripSeat, count: number): StripLayout {
    return stripLayout(
        seat,
        {
            drawn: true,
            hand: 14 - 3 * count,
            keepsNorth: true,
            melds: Array.from({ length: count }, () => ({
                depth: STACKED_DEPTH,
                units: MELD_UNITS,
            })),
        },
        board.strips!,
    );
}

/** A piece of a strip on the board: `length` along its line from its place, `depth` in from its seat's edge. */
function shown(
    board: BoardGeometry,
    seat: StripSeat,
    { along, depth, length, rise }: Readonly<Record<"along" | "depth" | "length" | "rise", number>>,
): BoardRect {
    const { bottom, left, right, top } = board.areas[`strip-${seat}`]!;
    if (seat === "top") {
        const near = top + rise * LYING_Y_SHARE;
        return {
            bottom: near + depth * LYING_Y_SHARE,
            left: right - along - length,
            right: right - along,
            top: near,
        };
    }
    return seat === "left"
        ? {
              bottom: top + along + length,
              left: left + rise,
              right: left + rise + depth,
              top: top + along,
          }
        : {
              bottom: bottom - along,
              left: right - rise - depth,
              right: right - rise,
              top: bottom - along - length,
          };
}

function laidTile(
    board: BoardGeometry,
    seat: StripSeat,
    { along, rise, tile }: MeldPlace,
    { depth, units }: Readonly<Record<"depth" | "units", number>>,
): BoardRect {
    const length = units * tile * (seat === "top" ? 1 : LYING_Y_SHARE);
    const face = shown(board, seat, { along, depth: depth * tile, length, rise });
    return { ...face, bottom: face.bottom + LYING_BODY.edge * tile };
}

function northOf(board: BoardGeometry, seat: StripSeat, count = 0): BoardRect {
    const { north } = layoutOf(board, seat, count);
    return laidTile(board, seat, north!, { depth: TILE_ASPECT, units: 1 });
}

function handAndMelds(board: BoardGeometry, seat: StripSeat, count: number): readonly Named[] {
    const { hand, melds } = layoutOf(board, seat, count);
    const tile = board.lengths["opponent-tile"]!;
    const length = handLength({ drawn: true, rw: tile, seat, tiles: 14 - 3 * count });
    return [
        [`${seat} hand`, shown(board, seat, { along: hand, depth: tile, length, rise: 0 })],
        ...melds.map((meld, index): Named => [
            `${seat} meld ${index} of ${count}`,
            laidTile(board, seat, meld, { depth: STACKED_DEPTH, units: MELD_UNITS }),
        ]),
    ];
}

function ownRow({ areas, lengths }: BoardGeometry): Readonly<Record<"north" | "row", BoardRect>> {
    const { bottom, left, right, top } = areas.hand!;
    const tile = lengths["own-meld-tile"]!;
    const lift = lengths["own-meld-lift"] ?? 0;
    const north = {
        bottom: bottom - lift + LYING_BODY.edge * tile,
        left: right - tile,
        right,
        top: bottom - lift - TILE_ASPECT * LYING_Y_SHARE * tile,
    };
    const gap = lengths["g"]! + MELD_GAP_EXTRA;
    return { north, row: { bottom, left, right: right - tile - gap, top } };
}

/** Where a strip's hand and melds end along its line, `count` melds laid. */
function lineEnd(board: BoardGeometry, seat: StripSeat, count: number): number {
    const { hand, melds } = layoutOf(board, seat, count);
    const last = melds.at(-1);
    return last === undefined
        ? hand + handLength({ drawn: true, rw: board.lengths["opponent-tile"]!, seat, tiles: 14 })
        : last.along + MELD_UNITS * last.tile * (seat === "top" ? 1 : LYING_Y_SHARE);
}

/** A seat's count's label on the board, over its Norths' own tile. */
function countOf(board: BoardGeometry, seat: SeatPosition): BoardRect {
    const [along, inward, width, height] = ["along", "inward", "width", "height"].map(
        (name) => board.lengths[`norths-count-${seat}-${name}`]!,
    ) as [number, number, number, number];
    function around(across: number, down: number): BoardRect {
        return {
            bottom: down + height / 2,
            left: across - width / 2,
            right: across + width / 2,
            top: down - height / 2,
        };
    }
    if (seat === "bottom") {
        const { left } = ownRow(board).north;
        const foot = board.areas["hand"]!.bottom - (board.lengths["own-meld-lift"] ?? 0);
        return around(left + along, foot - inward);
    }
    const { north } = layoutOf(board, seat, 0);
    const { bottom, left, right, top } = board.areas[`strip-${seat}`]!;
    if (seat === "top") {
        return around(right - north!.along - along, top + inward);
    }
    return seat === "left"
        ? around(left + north!.rise + inward, top + north!.along + along)
        : around(right - north!.rise - inward, bottom - north!.along - along);
}

function meets(first: BoardRect, second: BoardRect): boolean {
    return overlaps(
        {
            bottom: first.bottom - TOUCH,
            left: first.left + TOUCH,
            right: first.right - TOUCH,
            top: first.top + TOUCH,
        },
        second,
    );
}

const WINDOWS = [
    [568, 320, 0],
    [667, 236, 0],
    [667, 252, 0],
    [667, 375, 0],
    [750, 236, 0],
    [750, 390, 0],
    [808, 275, 0],
    [844, 390, 0],
    [891, 331, 0],
    [932, 430, 0],
    [768, 954, PAGE_GUTTER],
    [820, 1180, PAGE_GUTTER],
    [1024, 768, PAGE_GUTTER],
    [1024, 1070, PAGE_GUTTER],
    [1100, 1040, PAGE_GUTTER],
    [1110, 1100, PAGE_GUTTER],
    [1280, 720, PAGE_GUTTER],
    [1366, 657, PAGE_GUTTER],
    [1440, 900, PAGE_GUTTER],
    [1920, 1080, PAGE_GUTTER],
    [1920, 1200, PAGE_GUTTER],
    [2560, 1440, PAGE_GUTTER],
] as const;

/** The windows whose side lines hold four melds at the face floor: under them calls refit a side seat's melds. */
const ROOMY_WINDOWS = WINDOWS.filter(([, height]) => height > 236);

describe("norths", () => {
    it.each(WINDOWS)(
        "keeps a %ix%i window's Norths clear of every hand, meld, river and control, whatever the seats have called",
        (width, height, gutter) => {
            const board = norths(boardOf(width, height, gutter), SEATED_SLOTS);
            const own = ownRow(board);
            const stickers = {
                bottom: board.lengths["stickers-top"]! + board.lengths["menu-size"]!,
                left: board.lengths["stickers-left"]!,
                right: board.lengths["stickers-left"]! + board.lengths["menu-size"]!,
                top: board.lengths["stickers-top"]!,
            };
            const places: readonly Named[] = [
                ...Object.entries(riverReserves(board)),
                ["cog", cogSquare(board)!],
                ["stickers", stickers],
                ["switches", board.areas["switches"]!],
                ["furiten", board.areas["furiten"]!],
                ["own row", own.row],
                ...STRIP_SEATS.flatMap((seat) =>
                    MELD_COUNTS.flatMap((count) => handAndMelds(board, seat, count)),
                ),
            ];
            const laid: readonly Named[] = [
                ["bottom", own.north],
                ...STRIP_SEATS.map((seat): Named => [seat, northOf(board, seat)]),
            ];

            const met = laid.flatMap(([seat, north]) => [
                ...places
                    .filter(([name, place]) => !name.startsWith(seat) && meets(north, place))
                    .map(([name]) => `${seat} North x ${name}`),
                ...laid
                    .filter(([other, place]) => other !== seat && meets(north, place))
                    .map(([other]) => `${seat} North x ${other} North`),
            ]);

            const held = SEAT_POSITIONS.filter((seat) => seat !== "top" || height > 236);
            const covered = held.flatMap((seat) =>
                places
                    .filter(([name]) => !name.startsWith("river") && !name.startsWith(seat))
                    .filter(([, place]) => meets(countOf(board, seat), place))
                    .map(([name]) => `${seat} count x ${name}`),
            );

            expect(met).toEqual([]);
            expect(covered).toEqual([]);
        },
    );

    it.each(ROOMY_WINDOWS)(
        "moves no North laid on a %ix%i window and resizes no meld as calls come, the rivers as at a table of four",
        (width, height, gutter) => {
            const four = boardOf(width, height, gutter);
            const board = norths(four, SEATED_SLOTS);

            for (const seat of STRIP_SEATS) {
                const layouts = MELD_COUNTS.map((count) => layoutOf(board, seat, count));
                const place = layouts[0]!.north!;
                const tiles = layouts.flatMap(({ melds }) => melds.map(({ tile }) => tile));
                for (const [count, { north }] of layouts.entries()) {
                    const inLine = north!.rise === 0;
                    expect(inLine ? north!.along : Infinity).toBeGreaterThan(
                        lineEnd(board, seat, count),
                    );
                    expect(north!.along).toBeCloseTo(place.along, 0);
                    expect(north!.tile).toBeCloseTo(place.tile, 0);
                }
                expect(Math.max(...tiles) - Math.min(...tiles)).toBeLessThan(1);
            }
            for (const name of ["cx", "cy", "rw", "g"]) {
                expect(board.lengths[name]).toBe(four.lengths[name]);
            }
        },
    );

    it.each(WINDOWS)(
        "takes at most a tenth off a tile of a %ix%i window for the Norths' room",
        (width, height, gutter) => {
            const four = boardOf(width, height, gutter);
            const board = norths(four, SEATED_SLOTS);
            function ownMelds({ lengths }: BoardGeometry, keepsNorth: boolean): number {
                return ownMeldTile({
                    cap: lengths["own-meld-tile"]!,
                    gap: lengths["g"]!,
                    keepsNorth,
                    ow: lengths["ow"]!,
                    width: lengths["own-row-w"]!,
                });
            }

            const kept = [
                board.lengths["ow"]! / four.lengths["ow"]!,
                board.lengths["opponent-tile"]! / four.lengths["rw"]!,
                ownMelds(board, true) / ownMelds(four, false),
                ...STRIP_SEATS.map((seat) => {
                    const [before, after] = [four, board].map(
                        (shownBoard) =>
                            stripLayout(
                                seat,
                                {
                                    drawn: true,
                                    hand: 2,
                                    keepsNorth: shownBoard === board,
                                    melds: Array.from({ length: 4 }, () => ({
                                        depth: STACKED_DEPTH,
                                        units: MELD_UNITS,
                                    })),
                                },
                                shownBoard.strips!,
                            ).melds[0]!.tile,
                    );
                    return after! / before!;
                }),
            ];

            expect(Math.min(...kept)).toBeGreaterThanOrEqual(0.9);
        },
    );

    it.each([
        [667, 375],
        [750, 390],
        [844, 390],
        [932, 430],
    ])(
        "ends a %ix%i phone's decisions at the own hand's thirteenth tile where the Norths' room leaves it, the timer over the drawn one",
        (width, height) => {
            const slots = { ...SEATED_SLOTS, decisionCapacity: 5 };
            const { areas, lengths } = norths(
                boardGeometry({ ...windowInput({ height, width }, 0, NO_INSETS), slots }),
                slots,
            );
            const ow = lengths["ow"]!;
            const thirteenth = lengths["own-start"]! + 13 * ow + (12 * ow) / TILE_UNITS;
            const drawn = thirteenth + ow / TILE_UNITS + OWN_DRAWN_GAP * ow + ow / 2;
            const timerRight = areas["actions"]!.right + lengths["timer-shift"]!;

            expect(areas["actions"]!.right).toBeCloseTo(thirteenth, 6);
            expect(timerRight - lengths["timer-w"]! / 2).toBeCloseTo(drawn, 6);
        },
    );
});
