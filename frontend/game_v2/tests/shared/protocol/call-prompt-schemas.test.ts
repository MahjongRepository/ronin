import { describe, expect, it } from "vitest";

import { WIRE_KEY } from "@/shared/protocol";
import { CALL_TYPE, EVENT_TYPE, KAN_TYPE, MELD_CALL_TYPE } from "@/shared/protocol/constants";
import { parseCallPrompt } from "@/shared/protocol/schemas/call-prompt";

describe("parseCallPrompt", () => {
    describe("chankan prompt (CALL_TYPE=2)", () => {
        it("refuses a chankan prompt that names no kan, or an open one, which chankan never robs", () => {
            const wire = {
                [WIRE_KEY.CALL_TYPE]: CALL_TYPE.CHANKAN,
                [WIRE_KEY.CALLER_SEAT]: 3,
                [WIRE_KEY.FROM_SEAT]: 1,
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.CALL_PROMPT,
                [WIRE_KEY.TILE_ID]: 100,
            };
            expect(() => parseCallPrompt(wire)).toThrow();
            expect(() =>
                parseCallPrompt({ ...wire, [WIRE_KEY.KAN_TYPE]: KAN_TYPE.OPEN }),
            ).toThrow();
        });
    });

    describe("meld prompt (CALL_TYPE=1)", () => {
        it.each([
            {
                [WIRE_KEY.AVAILABLE_CALLS]: [{ [WIRE_KEY.CALL_TYPE]: MELD_CALL_TYPE.CHI }],
                name: "a chi with no pair",
            },
            {
                [WIRE_KEY.AVAILABLE_CALLS]: [
                    { [WIRE_KEY.CALL_TYPE]: MELD_CALL_TYPE.CHI, [WIRE_KEY.CALL_OPTIONS]: [] },
                ],
                name: "a chi with an empty pair list",
            },
            { [WIRE_KEY.AVAILABLE_CALLS]: [], name: "no call at all" },
        ])("refuses a meld prompt offering $name", ({ [WIRE_KEY.AVAILABLE_CALLS]: ac }) => {
            const wire = {
                [WIRE_KEY.AVAILABLE_CALLS]: ac,
                [WIRE_KEY.CALL_TYPE]: CALL_TYPE.MELD,
                [WIRE_KEY.CALLER_SEAT]: 2,
                [WIRE_KEY.FROM_SEAT]: 1,
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.CALL_PROMPT,
                [WIRE_KEY.TILE_ID]: 20,
            };
            expect(() => parseCallPrompt(wire)).toThrow();
        });
    });

    describe("unknown call type", () => {
        it("throws on unknown clt value", () => {
            const wire = {
                [WIRE_KEY.CALL_TYPE]: 99,
                [WIRE_KEY.CALLER_SEAT]: 0,
                [WIRE_KEY.FROM_SEAT]: 1,
                [WIRE_KEY.EVENT_TYPE]: EVENT_TYPE.CALL_PROMPT,
                [WIRE_KEY.TILE_ID]: 10,
            };
            expect(() => parseCallPrompt(wire)).toThrow("Unknown call prompt type: CALL_TYPE=99");
        });
    });
});
