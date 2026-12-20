import { describe, expect, expectTypeOf, it } from "vitest";

import { WIRE_KEY, parseReplayLine } from "@/shared/protocol";
import { EVENT_TYPE, GAME_TYPE } from "@/shared/protocol/constants";
import {
    drawSchema,
    errorEventSchema,
    gameEndSchema,
    gameStartedSchema,
    roundStartedSchema,
} from "@/shared/protocol/schemas/events";

const SEATS = [0, 1, 2, 3] as const;

interface WirePlayer {
    readonly [WIRE_KEY.AI_PLAYER]: number;
    readonly [WIRE_KEY.NAME]: string;
    readonly [WIRE_KEY.SEAT]: number;
}

interface WirePlayerView {
    readonly [WIRE_KEY.SEAT]: number;
    readonly [WIRE_KEY.SCORE]: number;
    readonly [WIRE_KEY.TILES]?: readonly number[];
}

/** A game start's four seats in seat order: `named` at its own seat, a plain player at each other. */
function fourPlayers(named: WirePlayer): WirePlayer[] {
    return SEATS.map((seat) =>
        seat === named[WIRE_KEY.SEAT]
            ? named
            : { [WIRE_KEY.AI_PLAYER]: 0, [WIRE_KEY.NAME]: `P${seat}`, [WIRE_KEY.SEAT]: seat },
    );
}

/** A deal's four seats in seat order: `shown` at its own seat, the starting score at each other. */
function fourViews(shown: WirePlayerView): WirePlayerView[] {
    return SEATS.map((seat) =>
        seat === shown[WIRE_KEY.SEAT] ? shown : { [WIRE_KEY.SEAT]: seat, [WIRE_KEY.SCORE]: 250 },
    );
}

describe("gameStartedSchema", () => {
    it("refuses a game start or a deal that does not list each of the four seats once, in seat order", () => {
        const players = fourPlayers({
            [WIRE_KEY.AI_PLAYER]: 0,
            [WIRE_KEY.NAME]: "Alice",
            [WIRE_KEY.SEAT]: 0,
        });
        const views = fourViews({ [WIRE_KEY.SEAT]: 0, [WIRE_KEY.SCORE]: 250 });
        const start = {
            [WIRE_KEY.DEALER_DICE]: [
                [1, 1],
                [1, 1],
            ],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.GAME_ID]: "g1",
            [WIRE_KEY.GAME_TYPE]: GAME_TYPE.HANCHAN,
            [WIRE_KEY.PLAYERS]: players,
            [WIRE_KEY.RIICHI_STICK_VALUE]: 10,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.GAME_STARTED,
        };
        const deal = {
            [WIRE_KEY.CURRENT_PLAYER]: 0,
            [WIRE_KEY.DORA_INDICATORS]: [10],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.HONBA]: 0,
            [WIRE_KEY.ROUND_NUMBER]: 0,
            [WIRE_KEY.PLAYERS]: views,
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.ROUND_IN_WIND]: 1,
            [WIRE_KEY.EVENT_TYPE]: 9,
            [WIRE_KEY.TILES_REMAINING]: 70,
            [WIRE_KEY.WIND]: 0,
        };

        for (const p of [players.slice(0, 3), [players[1], players[0], ...players.slice(2)]]) {
            expect(() => gameStartedSchema.parse({ ...start, [WIRE_KEY.PLAYERS]: p })).toThrow(
                "the game start does not seat every seat of its mode once, in seat order",
            );
        }
        expect(() =>
            roundStartedSchema.parse({ ...deal, [WIRE_KEY.PLAYERS]: views.slice(1) }),
        ).toThrow("the deal does not list every seat of a game mode once, in seat order");
    });
});

describe("roundStartedSchema (live)", () => {
    it("refuses a deal that names no round within its wind, or no live wall", () => {
        const deal = {
            [WIRE_KEY.CURRENT_PLAYER]: 0,
            [WIRE_KEY.DORA_INDICATORS]: [10],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.HONBA]: 0,
            [WIRE_KEY.MY_TILES]: [0],
            [WIRE_KEY.ROUND_NUMBER]: 1,
            [WIRE_KEY.PLAYERS]: fourViews({ [WIRE_KEY.SEAT]: 0, [WIRE_KEY.SCORE]: 250 }),
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.ROUND_IN_WIND]: 1,
            [WIRE_KEY.SEAT]: 0,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_STARTED,
            [WIRE_KEY.TILES_REMAINING]: 70,
            [WIRE_KEY.WIND]: 0,
        };
        const { [WIRE_KEY.ROUND_IN_WIND]: _roundInWind, ...unnamedRound } = deal;
        const { [WIRE_KEY.TILES_REMAINING]: _tilesRemaining, ...uncountedWall } = deal;

        expect(roundStartedSchema.parse(deal)).toMatchObject({
            roundInWind: 1,
            tilesRemaining: 70,
        });
        expect(() => roundStartedSchema.parse(unnamedRound)).toThrow();
        expect(() => roundStartedSchema.parse(uncountedWall)).toThrow();
    });

    it("parses the start confirm a first deal names to an awaited seat, its wait and timeout together or neither", () => {
        const deal = {
            [WIRE_KEY.CURRENT_PLAYER]: 0,
            [WIRE_KEY.DORA_INDICATORS]: [10],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.HONBA]: 0,
            [WIRE_KEY.MY_TILES]: [0],
            [WIRE_KEY.ROUND_NUMBER]: 0,
            [WIRE_KEY.PLAYERS]: fourViews({
                [WIRE_KEY.SEAT]: 0,
                [WIRE_KEY.SCORE]: 250,
            }),
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.ROUND_IN_WIND]: 1,
            [WIRE_KEY.SEAT]: 0,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_STARTED,
            [WIRE_KEY.TILES_REMAINING]: 70,
            [WIRE_KEY.WIND]: 0,
        };

        expect(
            roundStartedSchema.parse({
                ...deal,
                [WIRE_KEY.ROUND_ADVANCE_SECONDS]: 10,
                [WIRE_KEY.WAIT_ID]: 1,
            }).startConfirm,
        ).toEqual({ seconds: 10, waitId: 1 });
        expect(roundStartedSchema.parse(deal).startConfirm).toBeNull();
        expect(() => roundStartedSchema.parse({ ...deal, [WIRE_KEY.WAIT_ID]: 1 })).toThrow(
            "a deal names its start confirm's wait without its timeout, or its timeout without its wait",
        );
    });
});

describe("drawSchema", () => {
    it("decodes a live draw without a wall count", () => {
        // d = seat * 136 + tileId = 1 * 136 + 42 = 178
        const wire = {
            [WIRE_KEY.PACKED_MOVE]: 178,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW,
        };
        const result = drawSchema.parse(wire);
        expect(result).toMatchObject({
            availableActions: [],
            seat: 1,
            source: "live",
            tileId: 42,
            type: "draw",
        });
        expectTypeOf(result.source).toEqualTypeOf<"live">();
        expect(result).not.toHaveProperty("tilesRemaining");

        const [missingCount] = parseReplayLine(wire, "archive");
        expect(missingCount).toBeInstanceOf(Error);

        const [replayError, recorded] = parseReplayLine(
            {
                ...wire,
                [WIRE_KEY.TILES_REMAINING]: 66,
            },
            "archive",
        );
        expect(replayError).toBeNull();
        expect(recorded).toMatchObject({ source: "replay", tileId: 42, tilesRemaining: 66 });
    });

    it.each([
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: 0 }],
            name: "a discard, which the server never offers",
        },
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: 3, [WIRE_KEY.TILES]: [40] }],
            name: "a kan of a tile id, not a tile type",
        },
        {
            [WIRE_KEY.AVAILABLE_ACTIONS]: [{ [WIRE_KEY.ACTION]: 4, [WIRE_KEY.TILES]: [] }],
            name: "an added kan with no tile type",
        },
    ])("refuses an offer of $name", ({ [WIRE_KEY.AVAILABLE_ACTIONS]: aa }) => {
        expect(() =>
            drawSchema.parse({
                [WIRE_KEY.AVAILABLE_ACTIONS]: aa,
                [WIRE_KEY.PACKED_MOVE]: 5,
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.DRAW,
            }),
        ).toThrow();
    });
});

describe("errorEventSchema", () => {
    it("parses valid wire payload, with the wait id the refused action echoed", () => {
        const wire = {
            [WIRE_KEY.GAME_ERROR_CODE]: "not_your_turn",
            [WIRE_KEY.GAME_ERROR_MESSAGE]: "It's not your turn",
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ERROR,
            [WIRE_KEY.WAIT_ID]: 4,
        };
        const result = errorEventSchema.parse(wire);
        expect(result).toEqual({
            code: "not_your_turn",
            message: "It's not your turn",
            type: "error",
            waitId: 4,
        });
    });
});

function standing(seat: number): Record<string, number> {
    return { [WIRE_KEY.FINAL_SCORE]: 0, [WIRE_KEY.SEAT]: seat, [WIRE_KEY.SCORE]: 250 };
}

function placed(seat: number, place: number): Record<string, number> {
    return { ...standing(seat), [WIRE_KEY.PLACE]: place };
}

describe("gameEndSchema", () => {
    it("parses valid wire payload with standings, the final scores from whole tenths and the places by order", () => {
        const wire = {
            [WIRE_KEY.END_CAUSE]: "target_reached",
            [WIRE_KEY.LEFTOVER_BONUS]: 20,
            [WIRE_KEY.LEFTOVER_RIICHI]: 2,
            [WIRE_KEY.ROUND_COUNT]: 8,
            [WIRE_KEY.STANDINGS]: [
                { [WIRE_KEY.FINAL_SCORE]: 423, [WIRE_KEY.SEAT]: 0, [WIRE_KEY.SCORE]: 350 },
                { [WIRE_KEY.FINAL_SCORE]: 120, [WIRE_KEY.SEAT]: 1, [WIRE_KEY.SCORE]: 250 },
                { [WIRE_KEY.FINAL_SCORE]: -183, [WIRE_KEY.SEAT]: 2, [WIRE_KEY.SCORE]: 200 },
                { [WIRE_KEY.FINAL_SCORE]: -360, [WIRE_KEY.SEAT]: 3, [WIRE_KEY.SCORE]: 200 },
            ],
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.GAME_END,
            [WIRE_KEY.WINNER_SEAT]: 0,
        };
        const result = gameEndSchema.parse(wire);
        expect(result.type).toBe("game_end");
        expect(result.winnerSeat).toBe(0);
        expect(result.numRounds).toBe(8);
        expect(result.endCause).toBe("target_reached");
        expect(result.standings[0]).toEqual({ finalScore: 42.3, place: 1, score: 35_000, seat: 0 });
        expect(result.standings[2]).toEqual({
            finalScore: -18.3,
            place: 3,
            score: 20_000,
            seat: 2,
        });
        expect(() =>
            gameEndSchema.parse({
                ...wire,
                [WIRE_KEY.STANDINGS]: wire[WIRE_KEY.STANDINGS].map((entry) => ({
                    ...entry,
                    [WIRE_KEY.FINAL_SCORE]: 42.3,
                })),
            }),
        ).toThrow();
    });

    it("keeps a place two seats share as the server names it", () => {
        const result = gameEndSchema.parse({
            [WIRE_KEY.END_CAUSE]: "length",
            [WIRE_KEY.LEFTOVER_BONUS]: 0,
            [WIRE_KEY.LEFTOVER_RIICHI]: 0,
            [WIRE_KEY.ROUND_COUNT]: 8,
            [WIRE_KEY.STANDINGS]: [placed(2, 1), placed(0, 1), placed(1, 3), placed(3, 4)],
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.GAME_END,
            [WIRE_KEY.WINNER_SEAT]: 2,
        });

        expect(result.standings.map((s) => [s.seat, s.place])).toEqual([
            [2, 1],
            [0, 1],
            [1, 3],
            [3, 4],
        ]);
    });

    it("refuses standings that rank a seat twice, in whatever order the server ranks them", () => {
        const wire = {
            [WIRE_KEY.END_CAUSE]: "length",
            [WIRE_KEY.LEFTOVER_BONUS]: 0,
            [WIRE_KEY.LEFTOVER_RIICHI]: 0,
            [WIRE_KEY.ROUND_COUNT]: 8,
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.GAME_END,
            [WIRE_KEY.WINNER_SEAT]: 1,
        };

        expect(
            gameEndSchema.parse({ ...wire, [WIRE_KEY.STANDINGS]: [1, 2, 3, 0].map(standing) })
                .winnerSeat,
        ).toBe(1);
        expect(() =>
            gameEndSchema.parse({ ...wire, [WIRE_KEY.STANDINGS]: [1, 2, 3, 1].map(standing) }),
        ).toThrow("rank every seat of a game mode once");
    });
});
