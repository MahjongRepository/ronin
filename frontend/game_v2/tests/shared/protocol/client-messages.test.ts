import { describe, expect, it } from "vitest";

import { WIRE_KEY } from "@/shared/protocol";
import { buildJoinGameMessage, buildKanAction } from "@/shared/protocol/builders/client-messages";
import { CLIENT_MESSAGE_TYPE, GAME_ACTION, KAN_TYPE } from "@/shared/protocol/constants";

describe("client message builders", () => {
    it("buildJoinGameMessage creates correct wire format", () => {
        const msg = buildJoinGameMessage({
            claimId: "claim-a",
            gameTicket: "ticket-abc-123",
            seatVersion: 2,
        });
        expect(msg).toEqual({
            [WIRE_KEY.CLAIM_ID]: "claim-a",
            [WIRE_KEY.GAME_TICKET]: "ticket-abc-123",
            [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.JOIN_GAME,
            [WIRE_KEY.SEAT_VERSION]: 2,
        });
    });

    it("buildKanAction creates correct wire format with added kan", () => {
        const msg = buildKanAction(36, KAN_TYPE.ADDED, 7);
        expect(msg).toEqual({
            [WIRE_KEY.ACTION]: GAME_ACTION.CALL_KAN,
            [WIRE_KEY.ACTION_KAN_TYPE]: "added",
            [WIRE_KEY.EVENT_TYPE]: CLIENT_MESSAGE_TYPE.GAME_ACTION,
            [WIRE_KEY.TILE_ID]: 36,
            [WIRE_KEY.WAIT_ID]: 7,
        });
    });
});
