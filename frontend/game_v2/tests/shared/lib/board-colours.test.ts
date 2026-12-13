import { afterEach, describe, expect, it } from "vitest";

import { BOARD_COLOUR_PRESETS, applyBoardColour, restoreBoardColours } from "@/shared/lib";

const BACK_PROPERTIES = [
    "--ronin-back",
    "--ronin-back-light",
    "--ronin-back-shade",
    "--ronin-back-end",
    "--ronin-back-rim",
];

function inline(property: string): string {
    return document.documentElement.style.getPropertyValue(property);
}

describe("board colours", () => {
    afterEach(() => {
        document.documentElement.removeAttribute("style");
        localStorage.clear();
    });

    it("restores a saved custom back as the base and its derived shades", () => {
        applyBoardColour("backColour", "#4080C0");
        document.documentElement.removeAttribute("style");

        restoreBoardColours();

        expect(
            Object.fromEntries(BACK_PROPERTIES.map((property) => [property, inline(property)])),
        ).toEqual({
            "--ronin-back": "#4080c0",
            "--ronin-back-end": "#2c5783",
            "--ronin-back-light": "#6699cd",
            "--ronin-back-rim": "#7faad5",
            "--ronin-back-shade": "#3871a9",
        });
    });

    it("keeps a white or black back's derived shades distinct from the base", () => {
        applyBoardColour("backColour", "#ffffff");
        expect(inline("--ronin-back")).toBe("#ffffff");
        expect(new Set(BACK_PROPERTIES.map(inline)).size).toBe(BACK_PROPERTIES.length);

        applyBoardColour("backColour", "#000000");
        expect(inline("--ronin-back")).toBe("#000000");
        expect(new Set(BACK_PROPERTIES.map(inline)).size).toBe(BACK_PROPERTIES.length);
    });

    it("removes the back's inline properties when the default is chosen, and keeps storing it", () => {
        applyBoardColour("backColour", "#469be0");

        applyBoardColour("backColour", BOARD_COLOUR_PRESETS.backColour[0].value);

        expect(BACK_PROPERTIES.map(inline)).toEqual(["", "", "", "", ""]);
        expect(localStorage.getItem("ronin.v2.back-colour")).toBe('"#dcb547"');
    });

    it("leaves a custom back intact when the table is reset to its default", () => {
        applyBoardColour("backColour", "#ed6060");
        applyBoardColour("tableColour", "#1f4466");

        applyBoardColour("tableColour", "#23513e");

        expect(inline("--ronin-table-fill")).toBe("");
        expect(inline("--ronin-back")).toBe("#ed6060");
    });

    it("applies nothing from an invalid stored value", () => {
        localStorage.setItem("ronin.v2.table-colour", '"green"');
        localStorage.setItem("ronin.v2.back-colour", "{");

        restoreBoardColours();

        expect(document.documentElement.getAttribute("style") ?? "").toBe("");
    });
});
