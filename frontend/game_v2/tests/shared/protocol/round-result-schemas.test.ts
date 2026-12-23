import { assert, describe, expect, it } from "vitest";

import { type RonRoundEnd, WIRE_KEY } from "@/shared/protocol";
import { ABORTIVE_DRAW_TYPE, EVENT_TYPE, ROUND_RESULT_TYPE } from "@/shared/protocol/constants";
import { parseRoundEnd } from "@/shared/protocol/schemas/round-results";

describe("parseRoundEnd", () => {
    describe("tsumo (RESULT_TYPE=0)", () => {
        it("reads a yakuman limit with its count and each yaku's, refusing a yakuman limit without its count", () => {
            const yakuman = {
                [WIRE_KEY.FU]: 0,
                [WIRE_KEY.HAN]: 26,
                [WIRE_KEY.HAND_LIMIT]: "yakuman",
                [WIRE_KEY.POINTS]: 640,
                [WIRE_KEY.YAKUMAN_COUNT]: 2,
                [WIRE_KEY.YAKU]: [
                    {
                        [WIRE_KEY.HAN]: 26,
                        [WIRE_KEY.YAKU_ID]: 113,
                        [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 2,
                    },
                ],
            };
            const wire = {
                [WIRE_KEY.CLOSED_TILES]: [0],
                [WIRE_KEY.DORA_INDICATORS]: [40],
                [WIRE_KEY.DEALER]: 0,
                [WIRE_KEY.HONBA_BONUS]: 0,
                [WIRE_KEY.HAND_RESULT]: yakuman,
                [WIRE_KEY.MELDS]: [],
                [WIRE_KEY.RIICHI_STICKS]: 0,
                [WIRE_KEY.RIICHI_COLLECTED]: 0,
                [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.TSUMO,
                [WIRE_KEY.SCORE_CHANGES]: { "0": 640, "1": -320, "2": -160, "3": -160 },
                [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "2": 250, "3": 250 },
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
                [WIRE_KEY.WINNER_SEAT]: 0,
                [WIRE_KEY.WINNING_TILE]: 0,
            };
            const result = parseRoundEnd(wire);
            if (result.resultType !== ROUND_RESULT_TYPE.TSUMO) {
                throw new Error("wrong type");
            }

            expect(result.handResult).toMatchObject({ limit: "yakuman", yakumanCount: 2 });
            expect(result.handResult.yaku).toEqual([{ han: 26, yakuId: 113, yakumanCount: 2 }]);
            expect(() =>
                parseRoundEnd({
                    ...wire,
                    [WIRE_KEY.HAND_RESULT]: { ...yakuman, [WIRE_KEY.YAKUMAN_COUNT]: undefined },
                }),
            ).toThrow("yakuman count");
            expect(() =>
                parseRoundEnd({
                    ...wire,
                    [WIRE_KEY.HAND_RESULT]: { ...yakuman, [WIRE_KEY.HAND_LIMIT]: "mangan" },
                }),
            ).toThrow("yakuman count");
        });

        it("reads the liable seat with what it pays and the honba bonus, refusing a seat without its liability", () => {
            const wire = {
                [WIRE_KEY.CLOSED_TILES]: [0],
                [WIRE_KEY.DORA_INDICATORS]: [40],
                [WIRE_KEY.DEALER]: 0,
                [WIRE_KEY.HONBA_BONUS]: 3,
                [WIRE_KEY.HAND_RESULT]: {
                    [WIRE_KEY.FU]: 30,
                    [WIRE_KEY.HAN]: 13,
                    [WIRE_KEY.HAND_LIMIT]: "none",
                    [WIRE_KEY.POINTS]: 130,
                    [WIRE_KEY.YAKU]: [
                        {
                            [WIRE_KEY.HAN]: 13,
                            [WIRE_KEY.YAKU_ID]: 40,
                            [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0,
                        },
                    ],
                },
                [WIRE_KEY.MELDS]: [6100],
                [WIRE_KEY.PAO_LIABILITY]: {
                    [WIRE_KEY.PAYS_HONBA]: true,
                    [WIRE_KEY.PAO_SHARE]: "all",
                    [WIRE_KEY.YAKU]: [103],
                },
                [WIRE_KEY.PAO_SEAT]: 2,
                [WIRE_KEY.RIICHI_STICKS]: 0,
                [WIRE_KEY.RIICHI_COLLECTED]: 0,
                [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.TSUMO,
                [WIRE_KEY.SCORE_CHANGES]: { "0": 320, "1": 0, "2": 0, "3": 0 },
                [WIRE_KEY.SCORES]: { "0": 570, "1": 250, "2": 250, "3": 250 },
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
                [WIRE_KEY.WINNER_SEAT]: 0,
                [WIRE_KEY.WINNING_TILE]: 0,
            };
            const result = parseRoundEnd(wire);
            expect(result).toHaveProperty("pao", {
                paysHonba: true,
                seat: 2,
                share: "all",
                yakuIds: [103],
            });
            expect(result).toHaveProperty("honbaBonus", 300);
            expect(() => parseRoundEnd({ ...wire, [WIRE_KEY.PAO_LIABILITY]: undefined })).toThrow(
                "liable seat",
            );
            expect(() => parseRoundEnd({ ...wire, [WIRE_KEY.PAO_SEAT]: undefined })).toThrow(
                "liable seat",
            );
            expect(() => parseRoundEnd({ ...wire, [WIRE_KEY.HONBA_BONUS]: undefined })).toThrow();
        });
    });

    it("refuses a meld its hand's seat did not call, a winner's or a tenpai hand's", () => {
        const seat0Meld = 6100;
        const tsumo = {
            [WIRE_KEY.CLOSED_TILES]: [0],
            [WIRE_KEY.DORA_INDICATORS]: [40],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.HONBA_BONUS]: 0,
            [WIRE_KEY.HAND_RESULT]: {
                [WIRE_KEY.FU]: 30,
                [WIRE_KEY.HAN]: 1,
                [WIRE_KEY.HAND_LIMIT]: "none",
                [WIRE_KEY.POINTS]: 10,
                [WIRE_KEY.YAKU]: [
                    { [WIRE_KEY.HAN]: 1, [WIRE_KEY.YAKU_ID]: 0, [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0 },
                ],
            },
            [WIRE_KEY.MELDS]: [seat0Meld],
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.RIICHI_COLLECTED]: 0,
            [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.TSUMO,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 10, "2": 0, "3": 0 },
            [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "2": 250, "3": 250 },
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
            [WIRE_KEY.WINNER_SEAT]: 1,
            [WIRE_KEY.WINNING_TILE]: 0,
        };
        const draw = {
            [WIRE_KEY.DORA_INDICATORS]: [40],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.NOTEN_SEATS]: [0, 2, 3],
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.EXHAUSTIVE_DRAW,
            [WIRE_KEY.SCORE_CHANGES]: { "0": -10, "1": 30, "2": -10, "3": -10 },
            [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "2": 250, "3": 250 },
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
            [WIRE_KEY.TENPAI_HANDS]: [
                {
                    [WIRE_KEY.CLOSED_TILES]: [52, 56, 60, 64, 68, 72, 76, 80, 84, 88],
                    [WIRE_KEY.MELDS]: [seat0Meld],
                    [WIRE_KEY.SEAT]: 1,
                },
            ],
            [WIRE_KEY.TENPAI_SEATS]: [1],
        };

        expect(() => parseRoundEnd(tsumo)).toThrow(
            "a winner's hand lists a meld another seat called",
        );
        expect(() => parseRoundEnd(draw)).toThrow("a shown hand lists a meld another seat called");
        expect(parseRoundEnd({ ...tsumo, [WIRE_KEY.WINNER_SEAT]: 0 }).type).toBe("round_end");
    });

    describe("ron (RESULT_TYPE=1)", () => {
        const firstWin = {
            [WIRE_KEY.CLOSED_TILES]: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44],
            [WIRE_KEY.HONBA_BONUS]: 0,
            [WIRE_KEY.HAND_RESULT]: {
                [WIRE_KEY.FU]: 30,
                [WIRE_KEY.HAN]: 3,
                [WIRE_KEY.HAND_LIMIT]: "none",
                [WIRE_KEY.POINTS]: 30,
                [WIRE_KEY.YAKU]: [
                    { [WIRE_KEY.HAN]: 1, [WIRE_KEY.YAKU_ID]: 0, [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0 },
                    { [WIRE_KEY.HAN]: 2, [WIRE_KEY.YAKU_ID]: 7, [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0 },
                ],
            },
            [WIRE_KEY.MELDS]: [],
            [WIRE_KEY.RIICHI_COLLECTED]: 1,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 40, "1": 0, "2": 0, "3": -40 },
            [WIRE_KEY.WINNER_SEAT]: 0,
        };
        const secondWin = {
            [WIRE_KEY.CLOSED_TILES]: [52, 56, 60, 64, 68, 72, 76, 80, 84, 88, 92, 96],
            [WIRE_KEY.HONBA_BONUS]: 0,
            [WIRE_KEY.HAND_RESULT]: {
                [WIRE_KEY.FU]: 30,
                [WIRE_KEY.HAN]: 2,
                [WIRE_KEY.HAND_LIMIT]: "none",
                [WIRE_KEY.POINTS]: 20,
                [WIRE_KEY.YAKU]: [
                    { [WIRE_KEY.HAN]: 2, [WIRE_KEY.YAKU_ID]: 7, [WIRE_KEY.YAKU_YAKUMAN_COUNT]: 0 },
                ],
            },
            [WIRE_KEY.MELDS]: [],
            [WIRE_KEY.RIICHI_COLLECTED]: 0,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 30, "2": 0, "3": -30 },
            [WIRE_KEY.WINNER_SEAT]: 1,
        };
        const ronWire = {
            [WIRE_KEY.DORA_INDICATORS]: [40],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.LOSER_SEAT]: 3,
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.RON,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 40, "1": 0, "2": 0, "3": -40 },
            [WIRE_KEY.SCORES]: { "0": 290, "1": 250, "2": 250, "3": 210 },
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
            [WIRE_KEY.WINNERS]: [firstWin],
            [WIRE_KEY.WINNING_TILE]: 48,
        };

        const thirdWin = {
            ...secondWin,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 0, "2": 20, "3": -20 },
            [WIRE_KEY.WINNER_SEAT]: 2,
        };

        function parseRon(wire: Record<string, unknown>): RonRoundEnd {
            const result = parseRoundEnd(wire);
            assert(result.resultType === ROUND_RESULT_TYPE.RON);
            return result;
        }

        it("parses three winners of one discard, each with its own hand and payments", () => {
            const result = parseRon({
                ...ronWire,
                [WIRE_KEY.SCORE_CHANGES]: { "0": 40, "1": 30, "2": 20, "3": -90 },
                [WIRE_KEY.WINNERS]: [firstWin, secondWin, thirdWin],
            });

            expect(
                result.winners.map((winner) => [
                    winner.winnerSeat,
                    winner.handResult.han,
                    winner.scoreChanges,
                ]),
            ).toEqual([
                [0, 3, { "0": 4000, "1": 0, "2": 0, "3": -4000 }],
                [1, 2, { "0": 0, "1": 3000, "2": 0, "3": -3000 }],
                [2, 2, { "0": 0, "1": 0, "2": 2000, "3": -2000 }],
            ]);
            expect(result.scoreChanges).toEqual({ "0": 4000, "1": 3000, "2": 2000, "3": -9000 });
        });

        it.each([
            ["no win", []],
            ["the discarder", [firstWin, { ...secondWin, [WIRE_KEY.WINNER_SEAT]: 3 }]],
            ["one winner twice", [firstWin, firstWin]],
        ])("refuses a ron of %s", (_name, winners) => {
            expect(() => parseRoundEnd({ ...ronWire, [WIRE_KEY.WINNERS]: winners })).toThrow(
                "distinct winners other than the discarder",
            );
        });
    });

    describe("exhaustive draw (RESULT_TYPE=3)", () => {
        it("reads the wait id and timeout of the round advance it opens, null without one, and refuses half of them", () => {
            const wire = {
                [WIRE_KEY.DORA_INDICATORS]: [40],
                [WIRE_KEY.DEALER]: 0,
                [WIRE_KEY.NOTEN_SEATS]: [1],
                [WIRE_KEY.RIICHI_STICKS]: 0,
                [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.EXHAUSTIVE_DRAW,
                [WIRE_KEY.SCORE_CHANGES]: { "0": 30, "1": -30, "2": 0, "3": 0 },
                [WIRE_KEY.SCORES]: { "0": 280, "1": 220, "2": 250, "3": 250 },
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
                [WIRE_KEY.TENPAI_HANDS]: [
                    { [WIRE_KEY.CLOSED_TILES]: [0], [WIRE_KEY.MELDS]: [], [WIRE_KEY.SEAT]: 0 },
                ],
                [WIRE_KEY.TENPAI_SEATS]: [0],
            };
            expect(
                parseRoundEnd({
                    ...wire,
                    [WIRE_KEY.ROUND_ADVANCE_SECONDS]: 20,
                    [WIRE_KEY.WAIT_ID]: 6,
                }).roundAdvance,
            ).toEqual({
                seconds: 20,
                waitId: 6,
            });
            expect(parseRoundEnd(wire).roundAdvance).toBeNull();
            expect(() => parseRoundEnd({ ...wire, [WIRE_KEY.WAIT_ID]: 6 })).toThrow(
                "without its timeout",
            );
            expect(() => parseRoundEnd({ ...wire, [WIRE_KEY.ROUND_ADVANCE_SECONDS]: 20 })).toThrow(
                "without its timeout",
            );
        });
    });

    describe("abortive draw (RESULT_TYPE=4)", () => {
        it("reads the riichi sticks the draw leaves on the table, and refuses a round end that names none", () => {
            const wire = {
                [WIRE_KEY.DORA_INDICATORS]: [40],
                [WIRE_KEY.DEALER]: 0,
                [WIRE_KEY.RIICHI_STICKS]: 4,
                [WIRE_KEY.ABORTIVE_REASON]: ABORTIVE_DRAW_TYPE.FOUR_RIICHI,
                [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.ABORTIVE_DRAW,
                [WIRE_KEY.SCORE_CHANGES]: { "0": 0, "1": 0, "2": 0, "3": 0 },
                [WIRE_KEY.SCORES]: { "0": 240, "1": 240, "2": 240, "3": 240 },
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
            };
            const { [WIRE_KEY.RIICHI_STICKS]: _left, ...unnamed } = wire;

            expect(parseRoundEnd(wire).riichiSticks).toBe(4);
            expect(() => parseRoundEnd(unnamed)).toThrow();
        });
    });

    describe("exhaustive draw with a nagashi mangan (RESULT_TYPE=3)", () => {
        const nagashiWire = {
            [WIRE_KEY.DORA_INDICATORS]: [40],
            [WIRE_KEY.DEALER]: 0,
            [WIRE_KEY.NOTEN_SEATS]: [2, 3],
            [WIRE_KEY.QUALIFYING_RIVERS]: [
                {
                    [WIRE_KEY.DISCARDS]: [
                        { [WIRE_KEY.TILE_ID]: 0 },
                        {
                            [WIRE_KEY.RIICHI_DISCARD]: true,
                            [WIRE_KEY.TSUMOGIRI]: true,
                            [WIRE_KEY.TILE_ID]: 132,
                        },
                    ],
                    [WIRE_KEY.SEAT]: 0,
                },
            ],
            [WIRE_KEY.QUALIFYING_SEATS]: [0],
            [WIRE_KEY.RIICHI_STICKS]: 0,
            [WIRE_KEY.RESULT_TYPE]: ROUND_RESULT_TYPE.EXHAUSTIVE_DRAW,
            [WIRE_KEY.SCORE_CHANGES]: { "0": 120, "1": 0, "2": -40, "3": -80 },
            [WIRE_KEY.SCORES]: { "0": 370, "1": 250, "2": 210, "3": 170 },
            [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
            [WIRE_KEY.TENPAI_HANDS]: [
                {
                    [WIRE_KEY.CLOSED_TILES]: [0, 4, 8, 12, 16, 20, 24, 28, 32, 36, 40, 44, 48],
                    [WIRE_KEY.MELDS]: [],
                    [WIRE_KEY.SEAT]: 0,
                },
            ],
            [WIRE_KEY.TENPAI_SEATS]: [0, 1],
        };

        it.each([
            ["a qualifying seat without its river", { [WIRE_KEY.QUALIFYING_RIVERS]: [] }],
            ["rivers without their seats", { [WIRE_KEY.QUALIFYING_SEATS]: undefined }],
            [
                "no qualifying seat",
                { [WIRE_KEY.QUALIFYING_RIVERS]: [], [WIRE_KEY.QUALIFYING_SEATS]: [] },
            ],
        ])("refuses a draw naming %s", (_name, change) => {
            const wire = Object.fromEntries(
                Object.entries({ ...nagashiWire, ...change }).filter(
                    ([, value]) => value !== undefined,
                ),
            );

            expect(() => parseRoundEnd(wire)).toThrow("river of each qualifying seat");
        });
    });

    describe("unknown result type", () => {
        it.each([2, 5])(
            "throws on result type %i, the double ron and nagashi codes retired",
            (code) => {
                const wire = {
                    [WIRE_KEY.DORA_INDICATORS]: [40],
                    [WIRE_KEY.DEALER]: 0,
                    [WIRE_KEY.RESULT_TYPE]: code,
                    [WIRE_KEY.SCORES]: { "0": 250, "1": 250, "2": 250, "3": 250 },
                    [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.ROUND_END,
                };
                expect(() => parseRoundEnd(wire)).toThrow(
                    `Unknown round result type: RESULT_TYPE=${code}`,
                );
            },
        );
    });
});
