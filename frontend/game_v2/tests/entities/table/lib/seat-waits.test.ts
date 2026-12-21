import { describe, expect, test } from "vitest";

import { handKinds, handTiles } from "#tests/fixtures/hands";
import { copiesLeft, seenTiles, settledWaits } from "@/entities/table/lib/seat-waits";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";
import { tileType } from "@/shared/protocol";

function waitsAfterDiscard(hand: string, pointed: string): { kind: number; left: number }[] {
    const [pointedKind] = handKinds(pointed);
    const tiles = handTiles(hand);
    const pointedTile = tiles.find((tileId) => tileType(tileId) === pointedKind);
    const player = {
        ...createInitialPlayerState({ isAiPlayer: false, name: "Alice", score: 25_000, seat: 0 }),
        tiles,
    };
    const seen = seenTiles({ ...createInitialTableState(), players: [player] }, [0]);
    const held = tiles.filter((tileId) => tileId !== pointedTile);
    return settledWaits({ ...player, tiles: held }).map((kind) => ({
        kind,
        left: copiesLeft(kind, seen),
    }));
}

describe("copies left of a pointed tile's waits", () => {
    test("counts the pointed tile itself as seen", () => {
        const [oneMan, fourMan, sevenMan] = handKinds("147m");
        expect(waitsAfterDiscard("11223344556677m", "7m")).toEqual([
            { kind: oneMan, left: 2 },
            { kind: fourMan, left: 2 },
            { kind: sevenMan, left: 2 },
        ]);
    });

    test("keeps a wait whose last copy is the pointed tile", () => {
        const [fourPin, sevenPin] = handKinds("47p");
        expect(waitsAfterDiscard("123m234s56677778p", "7p")).toEqual([
            { kind: fourPin, left: 4 },
            { kind: sevenPin, left: 0 },
        ]);
    });
});

describe("copies left while a discard is unsettled", () => {
    test("counts another hand's latest discard once a draw, call or round end settles it, the seat's own at once", () => {
        const [discarded] = handTiles("5p");
        const [fivePin] = handKinds("5p");
        const players = [0, 1].map((seat) => ({
            ...createInitialPlayerState({ isAiPlayer: false, name: "Alice", score: 25_000, seat }),
            discards:
                seat === 1 ? [{ isRiichi: false, isTsumogiri: false, tileId: discarded }] : [],
        }));
        const open = {
            ...createInitialTableState(),
            lastDiscardSeat: 1,
            players,
        };

        expect(
            [
                seenTiles(open, [0]),
                seenTiles(open, [1]),
                seenTiles({ ...open, lastDiscardSeat: null }, [0]),
            ].map((seen) => copiesLeft(fivePin, seen)),
        ).toEqual([4, 3, 3]);
    });
});
