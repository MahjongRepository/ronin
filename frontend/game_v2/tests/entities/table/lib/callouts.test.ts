import { describe, expect, test } from "vitest";

import { makeDiscardEvent } from "#tests/fixtures/events";
import { eventCalls } from "@/entities/table/lib/callouts";
import {
    createInitialPlayerState,
    createInitialTableState,
} from "@/entities/table/model/initial-state";

describe("eventCalls", () => {
    test("a riichi's place in the river skips the discards other seats claimed", () => {
        const discards = [
            { isRiichi: false, isTsumogiri: false, tileId: 0 },
            { claimed: true, isRiichi: false, isTsumogiri: false, tileId: 4 },
            { isRiichi: true, isTsumogiri: false, tileId: 8 },
        ];
        const declarer = createInitialPlayerState({
            isAiPlayer: false,
            name: "Alice",
            score: 25_000,
            seat: 0,
        });
        const table = { ...createInitialTableState(), players: [{ ...declarer, discards }] };

        expect(eventCalls(makeDiscardEvent({ isRiichi: true, tileId: 8 }), table)).toEqual([
            { kind: "riichi", riverIndex: 1, seat: 0 },
        ]);
    });
});
