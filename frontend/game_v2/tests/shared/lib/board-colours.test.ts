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

    it("restores a saved custom back as the base and four distinct derived shades", () => {
        applyBoardColour("backColour", "#3567A8");
        document.documentElement.removeAttribute("style");

        restoreBoardColours();

        expect(inline("--ronin-back")).toBe("#3567a8");
        expect(new Set(BACK_PROPERTIES.map(inline)).size).toBe(BACK_PROPERTIES.length);
        expect(BACK_PROPERTIES.map(inline)).not.toContain("");
    });

    it("removes the back's inline properties when the default is chosen, and keeps storing it", () => {
        applyBoardColour("backColour", "#3567a8");

        applyBoardColour("backColour", BOARD_COLOUR_PRESETS.backColour[0].value);

        expect(BACK_PROPERTIES.map(inline)).toEqual(["", "", "", "", ""]);
        expect(localStorage.getItem("ronin.v2.back-colour")).toBe('"#dcb547"');
    });

    it("leaves a custom back intact when the table is reset to its default", () => {
        applyBoardColour("backColour", "#b83a3a");
        applyBoardColour("tableColour", "#1f4466");

        applyBoardColour("tableColour", "#23513e");

        expect(inline("--ronin-table-fill")).toBe("");
        expect(inline("--ronin-back")).toBe("#b83a3a");
    });

    it("applies nothing from an invalid stored value", () => {
        localStorage.setItem("ronin.v2.table-colour", '"green"');
        localStorage.setItem("ronin.v2.back-colour", "{");

        restoreBoardColours();

        expect(document.documentElement.getAttribute("style") ?? "").toBe("");
    });
});
