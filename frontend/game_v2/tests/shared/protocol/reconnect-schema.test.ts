import { describe, expect, it } from "vitest";

import { WIRE_GAME_RECONNECTED, WIRE_ROUND_RECORD } from "#tests/fixtures/wire";
import { WIRE_KEY } from "@/shared/protocol";
import { gameReconnectedSchema } from "@/shared/protocol/schemas/reconnect";

function parsePayload(overrides?: Record<string, unknown>) {
    return gameReconnectedSchema.parse({ ...WIRE_GAME_RECONNECTED, ...overrides });
}

function firstThree(entries: unknown): unknown[] {
    return Array.isArray(entries) ? entries.slice(0, 3) : [];
}

describe("gameReconnectedSchema - latest discard", () => {
    it("reads the latest discard's seat, none when ld is absent, and refuses a null the server never sends", () => {
        expect(parsePayload({ [WIRE_KEY.LATEST_DISCARD_SEAT]: 1 }).latestDiscardSeat).toBe(1);
        expect(parsePayload().latestDiscardSeat).toBeNull();
        expect(() => parsePayload({ [WIRE_KEY.LATEST_DISCARD_SEAT]: null })).toThrow();
    });
});

describe("gameReconnectedSchema - viewer seat", () => {
    it("refuses a three-player snapshot naming the fourth seat, without throwing", () => {
        const snapshot = {
            ...WIRE_GAME_RECONNECTED,
            [WIRE_KEY.GAME_MODE]: 1,
            [WIRE_KEY.PLAYERS]: firstThree(WIRE_GAME_RECONNECTED[WIRE_KEY.PLAYERS]),
            [WIRE_KEY.PLAYER_STATES]: firstThree(WIRE_GAME_RECONNECTED[WIRE_KEY.PLAYER_STATES]),
            [WIRE_KEY.ROUND_HISTORY]: [
                { ...WIRE_ROUND_RECORD, [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 0, "2": 0 } },
            ],
        };

        const [accepted, refused] = [0, 3].map((seat) =>
            gameReconnectedSchema.safeParse({ ...snapshot, [WIRE_KEY.SEAT]: seat }),
        );

        expect(accepted.success).toBe(true);
        expect(refused.success).toBe(false);
    });
});
