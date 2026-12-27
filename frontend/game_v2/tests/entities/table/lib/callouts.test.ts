import { describe, expect, test } from "vitest";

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

        expect(
            eventCalls(
                { isRiichi: true, isTsumogiri: false, seat: 0, tileId: 8, type: "discard" },
                table,
            ),
        ).toEqual([{ kind: "riichi", riverIndex: 1, seat: 0 }]);
    });
});
