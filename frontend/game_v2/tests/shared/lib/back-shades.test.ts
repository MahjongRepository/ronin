import { describe, expect, it } from "vitest";

import { backShadesOf } from "@/shared/lib/back-shades";

function channels(hex: string): number[] {
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

function largestStep(first: string, second: string): number {
    const other = channels(second);
    return Math.max(
        ...channels(first).map((value, index) => Math.abs(value - (other[index] ?? 0))),
    );
}

describe("backShadesOf", () => {
    it("keeps a dark back's hue in its bevel, its shade darker than the base", () => {
        const navy = backShadesOf("#1f2a44");
        const [red = 0, green = 0, blue = 0] = channels(navy.rim);
        const shadeDarker = channels(navy.shade).every(
            (value, index) => value <= (channels("#1f2a44")[index] ?? 0),
        );

        expect([blue > green && green > red, shadeDarker]).toEqual([true, true]);
    });

    it("moves the shades smoothly between neighbouring backs, dark and saturated alike", () => {
        const steps = [
            largestStep(backShadesOf("#1f1f1f").shade, backShadesOf("#1e1e1e").shade),
            largestStep(backShadesOf("#0028ba").shade, backShadesOf("#0128ba").shade),
        ];
        expect(Math.max(...steps)).toBeLessThanOrEqual(3);
    });
});
