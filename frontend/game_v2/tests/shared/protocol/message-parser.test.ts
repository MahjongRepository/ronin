import { describe, expect, it } from "vitest";

import { WIRE_GAME_RECONNECTED, wireMeld } from "#tests/fixtures/wire";
import { WIRE_KEY } from "@/shared/protocol";
import { EVENT_TYPE } from "@/shared/protocol/constants";
import { arrivalClassOf, parseServerMessage } from "@/shared/protocol/schemas/message";

const LIVE_GAME_STARTED = {
    [WIRE_KEY.DEALER_DICE]: [
        [1, 2],
        [3, 4],
    ],
    [WIRE_KEY.DEALER]: 0,
    [WIRE_KEY.GAME_ID]: "g-abc",
    [WIRE_KEY.GAME_TYPE]: 0,
    [WIRE_KEY.PLAYERS]: [0, 1, 2, 3].map((seat) => ({
        [WIRE_KEY.AI_PLAYER]: 0,
        [WIRE_KEY.NAME]: `P${seat}`,
        [WIRE_KEY.SEAT]: seat,
    })),
    [WIRE_KEY.RIICHI_STICK_VALUE]: 10,
    [WIRE_KEY.SEAT]: 0,
    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.GAME_STARTED,
    [WIRE_KEY.GAME_OPTIONS]: { [WIRE_KEY.HINTS]: true },
    [WIRE_KEY.TIMER_SETTINGS]: {
        [WIRE_KEY.BANK_SECONDS]: 20,
        [WIRE_KEY.GAME_START_CONFIRM]: 3,
        [WIRE_KEY.MAX_BANK_SECONDS]: 20,
        [WIRE_KEY.ROUND_ADVANCE_TIMEOUT]: 15,
        [WIRE_KEY.BASE_TURN_SECONDS]: 5,
    },
};

const LIVE_ROUND_STARTED = {
    [WIRE_KEY.CURRENT_PLAYER]: 0,
    [WIRE_KEY.DORA_INDICATORS]: [10],
    [WIRE_KEY.DEALER]: 0,
    [WIRE_KEY.HONBA]: 0,
    [WIRE_KEY.MY_TILES]: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12],
    [WIRE_KEY.ROUND_NUMBER]: 0,
    [WIRE_KEY.PLAYERS]: [0, 1, 2, 3].map((seat) => ({
        [WIRE_KEY.SEAT]: seat,
        [WIRE_KEY.SCORE]: 250,
    })),
    [WIRE_KEY.RIICHI_STICKS]: 0,
    [WIRE_KEY.ROUND_IN_WIND]: 1,
    [WIRE_KEY.SEAT]: 0,
    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_STARTED,
    [WIRE_KEY.TILES_REMAINING]: 70,
    [WIRE_KEY.WIND]: 0,
};

describe("parseServerMessage", () => {
    describe("error handling", () => {
        it("returns error with descriptive message for unknown integer t", () => {
            const raw = { [WIRE_KEY.EVENT_TYPE]: 99 };
            const [err, parsed] = parseServerMessage(raw);
            expect(err).toBeInstanceOf(Error);
            expect(err!.message).toContain("EVENT_TYPE=99");
            expect(parsed).toBeNull();
        });

        it.each([
            [
                "game start without its viewer seat",
                { ...LIVE_GAME_STARTED, [WIRE_KEY.SEAT]: undefined },
                WIRE_KEY.SEAT,
            ],
            [
                "game start without its timer settings",
                { ...LIVE_GAME_STARTED, [WIRE_KEY.TIMER_SETTINGS]: undefined },
                WIRE_KEY.TIMER_SETTINGS,
            ],
            [
                "game start without its options",
                { ...LIVE_GAME_STARTED, [WIRE_KEY.GAME_OPTIONS]: undefined },
                WIRE_KEY.GAME_OPTIONS,
            ],
            [
                "deal without the viewer's hand",
                { ...LIVE_ROUND_STARTED, [WIRE_KEY.MY_TILES]: undefined },
                WIRE_KEY.MY_TILES,
            ],
            [
                "deal without its viewer seat",
                { ...LIVE_ROUND_STARTED, [WIRE_KEY.SEAT]: undefined },
                WIRE_KEY.SEAT,
            ],
            [
                "draw without its wait id",
                {
                    [WIRE_KEY.BANK_SECONDS]: 20,
                    [WIRE_KEY.PACKED_MOVE]: 5,
                    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW,
                },
                WIRE_KEY.WAIT_ID,
            ],
            [
                "turn without its bank",
                {
                    [WIRE_KEY.KUIKAE_TILES]: [],
                    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.TURN,
                    [WIRE_KEY.WAIT_ID]: 5,
                },
                WIRE_KEY.BANK_SECONDS,
            ],
            [
                "call prompt without its wait id",
                {
                    [WIRE_KEY.BANK_SECONDS]: 20,
                    [WIRE_KEY.CALL_TYPE]: 0,
                    [WIRE_KEY.CALLER_SEAT]: 2,
                    [WIRE_KEY.FROM_SEAT]: 1,
                    [WIRE_KEY.EVENT_TYPE]: 3,
                    [WIRE_KEY.TILE_ID]: 50,
                },
                WIRE_KEY.WAIT_ID,
            ],
        ])("refuses a %s, which the live socket always stamps", (_name, raw, key) => {
            const [err, parsed] = parseServerMessage(raw);
            expect(err?.message).toContain(`no ${key},`);
            expect(parsed).toBeNull();
        });
    });
});

describe("arrivalClassOf", () => {
    it("classifies a meld as a tile move and a reconnect snapshot as a boundary", () => {
        const seatTwoPon = 16_530;
        expect(arrivalClassOf(wireMeld(seatTwoPon))).toEqual({
            kind: "move",
            move: "meld",
            opensWait: false,
        });
        expect(arrivalClassOf({ ...wireMeld(seatTwoPon), ...WIRE_GAME_RECONNECTED })).toEqual({
            kind: "boundary",
            newHand: false,
        });
    });
});
