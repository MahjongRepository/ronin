import { describe, expect, it } from "vitest";

import { WIRE_GAME_RECONNECTED } from "#tests/fixtures/wire";
import { WIRE_KEY } from "@/shared/protocol";
import { gameReconnectedSchema } from "@/shared/protocol/schemas/reconnect";

function parsePayload(overrides?: Record<string, unknown>) {
    return gameReconnectedSchema.parse({ ...WIRE_GAME_RECONNECTED, ...overrides });
}

describe("gameReconnectedSchema - latest discard", () => {
    it("reads the latest discard's seat, none when ld is absent, and refuses a null the server never sends", () => {
        expect(parsePayload({ [WIRE_KEY.LATEST_DISCARD_SEAT]: 1 }).latestDiscardSeat).toBe(1);
        expect(parsePayload().latestDiscardSeat).toBeNull();
        expect(() => parsePayload({ [WIRE_KEY.LATEST_DISCARD_SEAT]: null })).toThrow();
    });
});
