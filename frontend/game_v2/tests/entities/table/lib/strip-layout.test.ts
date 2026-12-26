import { describe, expect, it } from "vitest";

import {
    FACE_FLOOR,
    LYING_Y_SHARE,
    MELD_GAP_TIGHT,
    MELD_UNITS,
    STACKED_DEPTH,
    UPRIGHT_DEPTH,
} from "@/entities/table/lib/board-constants";
import { boardGeometry } from "@/entities/table/lib/board-geometry";
import { type BoardBox } from "@/entities/table/lib/board-geometry-frame";
import { wholePixelGaps } from "@/entities/table/lib/own-hand";
import {
    type StripContent,
    type StripRooms,
    handLength,
    ownMeldTile,
    stripLayout,
} from "@/entities/table/lib/strip-layout";
import { LYING_BODY } from "@/entities/tile";

const CHI = { depth: UPRIGHT_DEPTH, units: MELD_UNITS };
const KAN = { depth: STACKED_DEPTH, units: MELD_UNITS };
const SIDE = { handLine: 300, line: 300, obstacles: [] };
const ROOMS: StripRooms = {
    gap: 8,
    left: SIDE,
    right: SIDE,
    rw: 20,
    top: { anchor: 300, depth: 100, start: 0 },
};

function windowStrips(box: BoardBox): StripRooms {
    const { strips } = boardGeometry({
        appliedEdges: { bottom: 0, left: 0, right: 0, top: 0 },
        box,
        safeInsets: { bottom: 0, left: 0, right: 0, top: 0 },
        slots: { band: "play" },
    });
    if (!strips) {
        throw new Error("The board has no strip rooms");
    }
    return strips;
}

describe("stripLayout", () => {
    it("lays a short phone's two kans at the face floor past the switches and the badge where their line cannot hold them", () => {
        const rooms = windowStrips({ height: 236, width: 667 });
        const content: StripContent = { drawn: true, hand: 8, melds: [KAN, KAN] };

        const { melds } = stripLayout("left", content, rooms);

        expect(rooms.rw).toBeLessThan(FACE_FLOOR);
        expect(melds.map((meld) => meld.tile)).toEqual([FACE_FLOOR, FACE_FLOOR]);
        expect(melds[0]?.along).toBeGreaterThanOrEqual(
            handLength({ drawn: true, rw: rooms.rw, seat: "left", tiles: 8 }) + MELD_GAP_TIGHT,
        );
        for (const [index, meld] of melds.entries()) {
            const depth = KAN.depth * meld.tile;
            const end = meld.along + KAN.units * LYING_Y_SHARE * meld.tile;
            for (const obstacle of rooms.left.obstacles) {
                expect(
                    depth > obstacle.depth && meld.along < obstacle.to && end > obstacle.from,
                    `meld ${String(index)} (${String(depth)}px deep at ${String(meld.along)}..${String(end)}) over the obstacle ${String(obstacle.from)}..${String(obstacle.to)} at depth ${String(obstacle.depth)}`,
                ).toBe(false);
            }
        }
    });

    it("closes the gaps of a right seat's four melds so a phone browser's short box keeps them on its line", () => {
        const strips = windowStrips({ height: 251, width: 750 });
        const content: StripContent = { drawn: true, hand: 2, melds: [CHI, CHI, CHI, CHI] };

        const [first, second, , oldest] = stripLayout("right", content, strips).melds;

        const unit = CHI.units * LYING_Y_SHARE * FACE_FLOOR;
        const gap = (second?.along ?? Number.NaN) - (first?.along ?? Number.NaN) - unit;
        expect(first?.tile).toBe(FACE_FLOOR);
        expect(gap).toBeLessThan(strips.gap);
        expect(gap).toBeGreaterThanOrEqual(MELD_GAP_TIGHT);
        expect((oldest?.along ?? Number.NaN) + unit).toBeLessThanOrEqual(strips.right.line + 0.001);
    });

    it.each(["left", "right"] as const)(
        "keeps every %s meld in one ordered line beside the hand, scaling all shapes together",
        (seat) => {
            const content: StripContent = {
                drawn: true,
                hand: 2,
                melds: [KAN, KAN, CHI, CHI],
            };
            const { melds } = stripLayout(seat, content, ROOMS);
            expect(melds.map((meld) => meld.rise)).toEqual([0, 0, 0, 0]);
            expect(melds[0]?.along).toBeGreaterThanOrEqual(
                handLength({ drawn: true, rw: ROOMS.rw, seat, tiles: content.hand }) + ROOMS.gap,
            );
            for (const [index, shape] of content.melds.entries()) {
                const meld = melds[index];
                const end =
                    (meld?.along ?? Number.NaN) +
                    shape.units * LYING_Y_SHARE * (meld?.tile ?? Number.NaN);
                expect(end).toBeCloseTo(
                    index === melds.length - 1
                        ? SIDE.line
                        : (melds[index + 1]?.along ?? Number.NaN) - ROOMS.gap,
                    6,
                );
            }
        },
    );

    it.each([
        { atFloor: true, height: 375, width: 667 },
        { atFloor: true, height: 491, width: 704 },
        { atFloor: true, height: 540, width: 700 },
        { atFloor: true, height: 800, width: 1280 },
        { atFloor: true, height: 331, width: 891 },
        { atFloor: true, height: 275, width: 808 },
        { atFloor: true, height: 251, width: 844 },
    ])(
        "fits four kans on one line at $width x $height, under the face floor only where the floor overflows it",
        ({ atFloor, ...box }) => {
            const strips = windowStrips(box);
            const content: StripContent = {
                drawn: true,
                hand: 2,
                melds: [KAN, KAN, KAN, KAN],
            };
            for (const seat of ["left", "right"] as const) {
                const { melds } = stripLayout(seat, content, strips);
                expect(melds.map((meld) => meld.rise)).toEqual([0, 0, 0, 0]);
                expect(melds[0]?.along).toBeGreaterThanOrEqual(
                    handLength({ drawn: true, rw: strips.rw, seat, tiles: content.hand }) +
                        Math.min(strips.gap, MELD_GAP_TIGHT) -
                        0.001,
                );
                expect(melds.every((meld) => meld.tile >= FACE_FLOOR)).toBe(atFloor);
                const oldest = melds[3];
                expect(
                    (oldest?.along ?? Number.NaN) +
                        KAN.units * LYING_Y_SHARE * (oldest?.tile ?? Number.NaN),
                ).toBeLessThanOrEqual(strips[seat].line + 0.001);
            }
        },
    );

    it("fits a lone kan past the switches once scaling makes its stack shallow enough", () => {
        const left = {
            handLine: 245,
            line: 400,
            obstacles: [{ depth: 30, from: 245, to: 400 }],
        };
        const content: StripContent = { drawn: true, hand: 11, melds: [KAN] };
        const { melds } = stripLayout("left", content, { ...ROOMS, left });
        expect(melds).toHaveLength(1);
        const [kan] = melds;
        expect(kan?.rise).toBe(0);
        expect(kan?.along).toBeGreaterThan(
            handLength({ drawn: true, rw: ROOMS.rw, seat: "left", tiles: content.hand }),
        );
        expect(
            (kan?.along ?? Number.NaN) + KAN.units * LYING_Y_SHARE * (kan?.tile ?? 0),
        ).toBeCloseTo(left.line, 6);
    });

    it("ends a top kan's stack, its edge drawn, above the river's third row and keeps a pon at its size", () => {
        const top = { anchor: 400, depth: 30, start: 0 };
        const content: StripContent = { drawn: true, hand: 11, melds: [KAN] };
        const [kan] = stripLayout("top", content, { ...ROOMS, top }).melds;
        const [pon] = stripLayout("top", { ...content, melds: [CHI] }, { ...ROOMS, top }).melds;
        const tile = kan?.tile ?? Number.NaN;

        expect((STACKED_DEPTH * LYING_Y_SHARE + LYING_BODY.edge) * tile).toBeLessThanOrEqual(30);
        expect(tile).toBeLessThan(ROOMS.rw);
        expect(pon?.tile).toBe(tile);
    });

    it("slides the top strip's melds in by its line's inset at their size while a drawn tile fits beside the hand, else shrinks them", () => {
        const content: StripContent = { drawn: false, hand: 4, melds: [KAN, KAN] };
        function lastEnd(inset: number): { readonly end: number; readonly tile: number } {
            const { melds } = stripLayout("top", content, {
                ...ROOMS,
                top: { ...ROOMS.top, inset },
            });
            const last = melds.at(-1);
            return {
                end: (last?.along ?? 0) + KAN.units * (last?.tile ?? 0),
                tile: last?.tile ?? 0,
            };
        }
        const [whole, slid, squeezed] = [lastEnd(0), lastEnd(20), lastEnd(160)];

        expect(whole.tile).toBeLessThan(ROOMS.rw);
        expect(slid.tile).toBeCloseTo(whole.tile, 6);
        expect(slid.end).toBeCloseTo(whole.end - 20, 6);
        expect(squeezed.tile).toBeLessThan(whole.tile);
    });

    it("centres a side seat's full hand on its line, keeps it there through a call and slides it toward the line's start only as far as four kans need", () => {
        const side = { handLine: 320, line: 320, obstacles: [] };
        const rooms: StripRooms = { ...ROOMS, left: side, right: side };
        const full = handLength({ drawn: true, rw: rooms.rw, seat: "right", tiles: 14 });
        function laid(hand: number, melds: StripContent["melds"]): ReturnType<typeof stripLayout> {
            return stripLayout("right", { drawn: true, hand, melds }, rooms);
        }
        const dense = laid(2, [KAN, KAN, KAN, KAN]);
        const reserved = handLength({ drawn: true, rw: rooms.rw, seat: "right", tiles: 2 });

        expect(laid(14, []).hand).toBeCloseTo((side.line - full) / 2);
        expect(laid(11, [CHI]).hand).toBeCloseTo((side.line - full) / 2);
        expect(dense.hand).toBeLessThan((side.line - full) / 2);
        expect(dense.melds[0]?.along).toBeCloseTo(dense.hand + reserved + rooms.gap);
    });

    it("lays a seat's melds at one size whatever it calls, a kan's as large as a pon's", () => {
        const boxes = [
            { height: 375, width: 667 },
            { height: 390, width: 750 },
            { height: 331, width: 891 },
            { height: 430, width: 932 },
            { height: 748, width: 1004 },
            { height: 880, width: 1420 },
            { height: 1060, width: 1900 },
            { height: 1420, width: 2540 },
        ];
        const calls = [CHI, KAN].flatMap((newest) =>
            [CHI, KAN].flatMap((older) =>
                [0, 1, 2, 3].map((count) => [
                    newest,
                    ...Array.from({ length: count }, () => older),
                ]),
            ),
        );
        const resized = boxes.flatMap((box) => {
            const rooms = windowStrips(box);
            return (["left", "top", "right"] as const).flatMap((seat) => {
                const sizes = calls.flatMap((melds) =>
                    stripLayout(
                        seat,
                        { drawn: true, hand: 14 - 3 * melds.length, melds },
                        rooms,
                    ).melds.map(({ tile }) => tile.toFixed(3)),
                );
                return new Set(sizes).size === 1
                    ? []
                    : [`${box.width}x${box.height} ${seat} ${[...new Set(sizes)].join("/")}`];
            });
        });
        expect(resized).toEqual([]);
    });

    it("shows felt between a desktop side seat's melds and between them and its hand, past the edges drawn into the gaps, its hand kept in place through every call", () => {
        const boxes = [
            { height: 748, width: 1004 },
            { height: 637, width: 1346 },
            { height: 880, width: 1420 },
            { height: 1060, width: 1900 },
            { height: 1420, width: 2540 },
        ];
        const seats = boxes.flatMap((box) =>
            (["left", "right"] as const).map((seat) => ({ rooms: windowStrips(box), seat })),
        );
        const felts = seats.flatMap(({ rooms, seat }) =>
            [1, 2, 3, 4].flatMap((count) => {
                const hand = 14 - 3 * count;
                const melds = Array.from({ length: count }, () => KAN);
                const laid = stripLayout(seat, { drawn: true, hand, melds }, rooms);
                const handEnd =
                    laid.hand + handLength({ drawn: true, rw: rooms.rw, seat, tiles: hand });
                const ends = laid.melds.map(
                    ({ along, tile }) => along + MELD_UNITS * LYING_Y_SHARE * tile,
                );
                return laid.melds.map(({ along, tile }, index) => {
                    const edge =
                        LYING_BODY.edge * (seat === "left" && index === 0 ? rooms.rw : tile);
                    return along - (ends[index - 1] ?? handEnd) - edge;
                });
            }),
        );
        const hands = seats.map(({ rooms, seat }) =>
            [0, 1, 2, 3, 4].map((count) => {
                const melds = Array.from({ length: count }, () => KAN);
                return stripLayout(
                    seat,
                    { drawn: true, hand: 14 - 3 * count, melds },
                    rooms,
                ).hand.toFixed(3);
            }),
        );

        expect(Math.min(...felts)).toBeGreaterThanOrEqual(4 - 0.001);
        expect(hands.filter((starts) => new Set(starts).size > 1)).toEqual([]);
    });

    it("lays every opponent's strip out alike whether its hand has just discarded, drawn or called", () => {
        const boxes = [
            { height: 375, width: 667 },
            { height: 390, width: 844 },
            { height: 748, width: 1004 },
            { height: 700, width: 1260 },
            { height: 748, width: 1346 },
            { height: 1380, width: 1484 },
            { height: 1060, width: 1900 },
            { height: 1004, width: 748 },
            { height: 844, width: 390 },
        ];
        const sets = [
            [CHI],
            [CHI, CHI],
            [KAN, CHI, KAN],
            [CHI, CHI, CHI, CHI],
            [KAN, KAN, KAN, KAN],
        ];
        const unsteady = boxes.flatMap((box) => {
            const rooms = windowStrips(box);
            return (["left", "top", "right"] as const).flatMap((seat) =>
                sets.flatMap((melds) => {
                    const full = 14 - 3 * melds.length;
                    const states = [
                        { drawn: false, hand: full - 1 },
                        { drawn: true, hand: full },
                        { drawn: false, hand: full },
                    ].map((state) => JSON.stringify(stripLayout(seat, { ...state, melds }, rooms)));
                    return new Set(states).size === 1
                        ? []
                        : [`${box.width}x${box.height} ${seat} ${melds.length}`];
                }),
            );
        });
        expect(unsteady).toEqual([]);
    });
});

describe("ownMeldTile", () => {
    const ROW = { cap: 52, gap: 10, ow: 68, width: 1200 };

    it("shrinks the own melds from their cap to one size at which any count of them ends within the row beside the hand at its fullest, drawn tile and gap counted", () => {
        const width = 900;
        const tile = ownMeldTile({ ...ROW, width });
        const gaps = wholePixelGaps(ROW.ow);
        const ends = [1, 2, 3, 4].map((count) => {
            const tiles = 14 - 3 * count;
            const handWithDrawn = tiles * ROW.ow + (tiles - 1) * gaps.tile + gaps.drawn;
            return (
                handWithDrawn + gaps.drawn + count * MELD_UNITS * tile + (count - 1) * (ROW.gap + 2)
            );
        });

        expect(ownMeldTile(ROW)).toBe(ROW.cap);
        expect(tile).toBeLessThan(ROW.cap);
        expect(tile).toBeGreaterThan(FACE_FLOOR);
        expect(ends.filter((end) => end > width)).toEqual([]);
    });

    it("keeps the melds of a tight row at the face floor", () => {
        expect(ownMeldTile({ ...ROW, cap: 24, ow: 40, width: 300 })).toBe(FACE_FLOOR);
    });
});
