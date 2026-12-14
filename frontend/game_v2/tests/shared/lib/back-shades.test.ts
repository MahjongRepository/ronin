import { describe, expect, it } from "vitest";

import { backShadesOf } from "@/shared/lib/back-shades";

function channels(hex: string): number[] {
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

describe("backShadesOf", () => {
    it("keeps a dark back's hue in its bevel and moves its shades smoothly as the back darkens", () => {
        const navy = backShadesOf("#1f2a44");
        const [red = 0, green = 0, blue = 0] = channels(navy.rim);
        const lighter = channels(backShadesOf("#1f1f1f").shade);
        const darker = channels(backShadesOf("#1e1e1e").shade);

        expect([blue > green && green > red, navy.shade < "#1f2a44"]).toEqual([true, true]);
        const steps = lighter.map((value, index) => Math.abs(value - (darker[index] ?? 0)));
        expect(Math.max(...steps)).toBeLessThanOrEqual(2);
    });
});
