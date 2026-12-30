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

const RANKED_SEATS = [
    { [WIRE_KEY.RANK]: "1d" },
    { [WIRE_KEY.BOT_LEVEL]: "medium" },
    { [WIRE_KEY.BOT_LEVEL]: "easy" },
    { [WIRE_KEY.RANK]: "2k" },
];

const ACCOUNT_OUTCOMES = [
    { [WIRE_KEY.RANK]: "2d", [WIRE_KEY.RANK_CHANGE]: "up", [WIRE_KEY.RANK_TOTAL]: 750 },
    { [WIRE_KEY.RANK]: "1d", [WIRE_KEY.RANK_TOTAL]: 650 },
    { [WIRE_KEY.RANK]: "1d", [WIRE_KEY.RANK_TOTAL]: 550 },
    { [WIRE_KEY.RANK]: "1d", [WIRE_KEY.RANK_TOTAL]: 450 },
];

function startRankedForAccount(outcomes: readonly unknown[]): Record<string, unknown> {
    return {
        ...LIVE_GAME_STARTED,
        [WIRE_KEY.GAME_OPTIONS]: {
            [WIRE_KEY.HINTS]: true,
            [WIRE_KEY.RANKED]: {
                [WIRE_KEY.RANKED_SEATS]: RANKED_SEATS,
                [WIRE_KEY.RANK_OUTCOMES]: outcomes,
                [WIRE_KEY.RANK_TOTAL]: 550,
            },
        },
    };
}

describe("parseServerMessage", () => {
    describe("ranked games", () => {
        const seats = [
            { kind: "person", rank: "1d" },
            { kind: "bot", level: "medium" },
            { kind: "bot", level: "easy" },
            { kind: "person", rank: "2k" },
        ];

        it("reads an account's stakes from the start and a guest's mark from the snapshot", () => {
            const [, started] = parseServerMessage(startRankedForAccount(ACCOUNT_OUTCOMES));
            const [, reconnected] = parseServerMessage({
                ...WIRE_GAME_RECONNECTED,
                [WIRE_KEY.GAME_OPTIONS]: {
                    [WIRE_KEY.HINTS]: true,
                    [WIRE_KEY.RANKED]: {
                        [WIRE_KEY.RANKED_AS_GUEST]: true,
                        [WIRE_KEY.RANKED_SEATS]: RANKED_SEATS,
                    },
                },
            });

            expect(started).toMatchObject({
                options: {
                    ranked: {
                        seats,
                        viewerStake: {
                            kind: "account",
                            outcomesByPlace: [
                                { change: "up", rank: "2d", total: 750 },
                                { change: null, rank: "1d", total: 650 },
                                { change: null, rank: "1d", total: 550 },
                                { change: null, rank: "1d", total: 450 },
                            ],
                            total: 550,
                        },
                    },
                },
            });
            expect(reconnected).toMatchObject({
                options: { ranked: { seats, viewerStake: { kind: "guest" } } },
            });
        });

        it("refuses a start whose outcomes miss a place", () => {
            const [err] = parseServerMessage(startRankedForAccount(ACCOUNT_OUTCOMES.slice(0, 3)));

            expect(err?.message).toContain("ranks or outcomes");
        });
    });

    describe("error handling", () => {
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
    it("classifies a reconnect snapshot as a boundary", () => {
        expect(arrivalClassOf({ ...wireMeld(16_530), ...WIRE_GAME_RECONNECTED })).toEqual({
            kind: "boundary",
            newHand: false,
        });
    });
});
