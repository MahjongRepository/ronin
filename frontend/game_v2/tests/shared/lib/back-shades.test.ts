import { readFileSync } from "node:fs";
import { resolve } from "node:path";

import { backShadesOf } from "@ronin/shared/back-shades";
import { describe, expect, it } from "vitest";

import { BOARD_COLOUR_PRESETS } from "@/shared/lib";

function channels(hex: string): number[] {
    return [1, 3, 5].map((start) => Number.parseInt(hex.slice(start, start + 2), 16));
}

function largestStep(first: string, second: string): number {
    const other = channels(second);
    return Math.max(
        ...channels(first).map((value, index) => Math.abs(value - (other[index] ?? 0))),
    );
}

function themeBack(theme: string, suffix: string): string | undefined {
    return new RegExp(`--ronin-back${suffix}: (#[0-9a-f]{6});`, "u").exec(theme)?.[1];
}

describe("backShadesOf", () => {
    it("derives the theme's default back shades by the same rule as any picked back", () => {
        const theme = readFileSync(
            resolve(import.meta.dirname, "../../../src/styles/_theme.scss"),
            "utf8",
        );
        const base = BOARD_COLOUR_PRESETS.backColour[0].value;
        const shades = backShadesOf(base);

        expect([
            base,
            shades.rim,
            shades.light,
            shades.shade,
            shades.end,
            shades.side,
            shades.sideLow,
        ]).toEqual(
            ["", "-rim", "-light", "-shade", "-end", "-side", "-side-low"].map((suffix) =>
                themeBack(theme, suffix),
            ),
        );
    });

    it("keeps a dark back's hue in its bevel, its shade darker than the base", () => {
        const navy = backShadesOf("#1f2a44");
        const [red = 0, green = 0, blue = 0] = channels(navy.rim);
        const shadeDarker = channels(navy.shade).every(
            (value, index) => value <= (channels("#1f2a44")[index] ?? 0),
        );

        expect(blue).toBeGreaterThan(green);
        expect(green).toBeGreaterThan(red);
        expect(shadeDarker).toBe(true);
    });

    it("lifts a near-black lying side as far as a pure black one", () => {
        const black = channels(backShadesOf("#000000").side);
        const nearBlack = channels(backShadesOf("#030604").side);
        const shade = channels(backShadesOf("#030604").shade);

        expect(
            Math.max(...black.map((value, index) => Math.abs(value - (nearBlack[index] ?? 0)))),
        ).toBeLessThanOrEqual(8);
        expect(nearBlack.every((value, index) => value > (shade[index] ?? 0))).toBe(true);
    });

    it("moves the shades smoothly between neighbouring backs, dark and saturated alike", () => {
        const steps = [
            largestStep(backShadesOf("#1f1f1f").shade, backShadesOf("#1e1e1e").shade),
            largestStep(backShadesOf("#0028ba").shade, backShadesOf("#0128ba").shade),
        ];
        expect(Math.max(...steps)).toBeLessThanOrEqual(3);
    });
});
