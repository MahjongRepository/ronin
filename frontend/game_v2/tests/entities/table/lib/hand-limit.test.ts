import { describe, expect, test } from "vitest";

import { handLimitName } from "@/entities/table/lib/hand-limit";
import { HAND_LIMIT } from "@/shared/protocol";

describe("handLimitName", () => {
    test("names the server's limit, never one worked back from the points or han", () => {
        const hand = { fu: 30, han: 5, yaku: [{ han: 5, yakuId: 39, yakumanCount: 0 }] };

        expect(
            handLimitName({
                ...hand,
                limit: HAND_LIMIT.MANGAN,
                points: 12_000,
                yakumanCount: null,
            }),
        ).toBe("Mangan");
        expect(
            handLimitName({ ...hand, limit: HAND_LIMIT.NONE, points: 8000, yakumanCount: null }),
        ).toBeNull();
        expect(
            handLimitName({
                ...hand,
                han: 13,
                limit: HAND_LIMIT.SANBAIMAN,
                points: 24_000,
                yakumanCount: null,
            }),
        ).toBe("Sanbaiman");
        expect(
            handLimitName({
                ...hand,
                han: 26,
                limit: HAND_LIMIT.YAKUMAN,
                points: 32_000,
                yakumanCount: 2,
            }),
        ).toBe("Double Yakuman");
    });
});
