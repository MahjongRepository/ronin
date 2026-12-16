import { describe, expect, it } from "vitest";

import { decodeDiscard } from "@/shared/protocol/decoders/discard";

describe("decodeDiscard", () => {
    it("decodes riichi flag", () => {
        expect(decodeDiscard(1234)).toEqual({
            isRiichi: true,
            isTsumogiri: false,
            seat: 1,
            tileId: 10,
        });
    });

    it("decodes max value (2175)", () => {
        expect(decodeDiscard(2175)).toEqual({
            isRiichi: true,
            isTsumogiri: true,
            seat: 3,
            tileId: 135,
        });
    });

    it("throws on value > 2175", () => {
        expect(() => decodeDiscard(2176)).toThrow(RangeError);
    });
});
