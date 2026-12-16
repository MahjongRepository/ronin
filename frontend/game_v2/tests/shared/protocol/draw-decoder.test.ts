import { describe, expect, it } from "vitest";

import { decodeDraw } from "@/shared/protocol/decoders/draw";

describe("decodeDraw", () => {
    it("decodes seat 2 tile 50", () => {
        expect(decodeDraw(322)).toEqual({ seat: 2, tileId: 50 });
    });

    it("decodes seat 3 last tile (max value 543)", () => {
        expect(decodeDraw(543)).toEqual({ seat: 3, tileId: 135 });
    });

    it("throws on value >= 544", () => {
        expect(() => decodeDraw(544)).toThrow(RangeError);
    });
});
