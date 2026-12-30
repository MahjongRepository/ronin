import { describe, expect, it } from "vitest";

import { makeAddedKanEvent } from "#tests/fixtures/events";
import { type NoYaku, noYakuAfter } from "@/entities/client/model/no-yaku";
import { tileType } from "@/shared/protocol";

const NORTH = 120;

describe("noYakuAfter", () => {
    it("judges the hand the viewer's own nuki or added kan leaves, before its replacement draw", () => {
        const kan = makeAddedKanEvent({ callerSeat: 0 });
        const turn: NoYaku = {
            afterDiscard: [
                { discard: tileType(NORTH), waits: [22] },
                { discard: tileType(kan.addedTileId), waits: [23] },
            ],
            settled: [31],
        };
        const nuki = { seat: 0, tileId: NORTH, type: "nuki" } as const;

        expect(noYakuAfter(turn, nuki, 0).settled).toEqual([22]);
        expect(noYakuAfter(turn, kan, 0).settled).toEqual([23]);
        expect([nuki, kan].map((event) => noYakuAfter(turn, event, 1))).toEqual([turn, turn]);
    });
});
