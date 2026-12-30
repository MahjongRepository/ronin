import { describe, expect, it } from "vitest";

import { WIRE_STICKER } from "#tests/fixtures/wire";
import { WIRE_KEY } from "@/shared/protocol";
import { parseSessionMessage } from "@/shared/protocol/schemas/session";

describe("parseSessionMessage", () => {
    describe("seat_control", () => {
        it("reads a reason as an AI player standing in for the seat's human, and none as the human's return", () => {
            const away = parseSessionMessage({
                [WIRE_KEY.SEAT_CONTROL_REASON]: 1,
                [WIRE_KEY.SEAT]: 2,
                [WIRE_KEY.SESSION_TYPE]: "seat_control",
            });
            const back = parseSessionMessage({
                [WIRE_KEY.SEAT]: 2,
                [WIRE_KEY.SESSION_TYPE]: "seat_control",
            });

            expect(away).toEqual({ reason: 1, seat: 2, type: "ai_replacement" });
            expect(back).toEqual({ seat: 2, type: "human_return" });
        });
    });

    describe("sticker", () => {
        it("reads the sender's seat, character and sticker, an id past the catalogue's included, and refuses id 0", () => {
            expect(parseSessionMessage(WIRE_STICKER)).toEqual({
                character: 2,
                seat: 2,
                sticker: 3,
                type: "sticker",
            });
            expect(parseSessionMessage({ ...WIRE_STICKER, [WIRE_KEY.STICKER]: 99 })).toMatchObject({
                sticker: 99,
            });
            expect(() => parseSessionMessage({ ...WIRE_STICKER, [WIRE_KEY.STICKER]: 0 })).toThrow();
        });
    });
});
