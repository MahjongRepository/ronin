import { describe, expect, it } from "vitest";

import { decodeMeldCompact } from "@/shared/protocol/decoders/meld";

describe("decodeMeldCompact", () => {
    describe("chi", () => {
        it("decodes chi 4p-5p-6p seat 1 with different copies", () => {
            const result = decodeMeldCompact(5429);
            expect(result).toEqual({
                calledTileId: 41,
                callerSeat: 1,
                fromSeat: 0,
                meldType: "chi",
                tileIds: [36, 41, 44],
            });
        });
    });

    describe("pon", () => {
        it("decodes pon haku seat 2 from seat 0", () => {
            const result = decodeMeldCompact(20_718);
            expect(result).toEqual({
                calledTileId: 125,
                callerSeat: 2,
                fromSeat: 0,
                meldType: "pon",
                tileIds: [124, 125, 126],
            });
        });
    });

    describe("added_kan (shouminkan)", () => {
        it("decodes added_kan east wind seat 1 from seat 2 with its added tile", () => {
            const result = decodeMeldCompact(25_021);
            expect(result).toEqual({
                addedTileId: 111,
                calledTileId: 108,
                callerSeat: 1,
                fromSeat: 2,
                meldType: "added_kan",
                tileIds: [108, 109, 110, 111],
            });
        });
    });

    describe("open_kan (daiminkan)", () => {
        it("decodes open_kan 9s seat 3 from seat 0", () => {
            const result = decodeMeldCompact(27_195);
            expect(result).toEqual({
                calledTileId: 106,
                callerSeat: 3,
                fromSeat: 0,
                meldType: "open_kan",
                tileIds: [104, 105, 106, 107],
            });
        });
    });

    describe("closed_kan (ankan)", () => {
        it("decodes max valid value (27687)", () => {
            const result = decodeMeldCompact(27_687);
            expect(result).toEqual({
                calledTileId: null,
                callerSeat: 3,
                fromSeat: null,
                meldType: "closed_kan",
                tileIds: [132, 133, 134, 135],
            });
        });
    });

    describe("range errors", () => {
        it("throws on value exceeding max (27688)", () => {
            expect(() => decodeMeldCompact(27_688)).toThrow(RangeError);
        });
    });
});
