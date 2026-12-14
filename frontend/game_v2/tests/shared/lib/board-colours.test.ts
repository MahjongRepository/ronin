import { afterEach, describe, expect, it } from "vitest";

import {
    BOARD_COLOUR_PRESETS,
    applyBoardAppearanceChange,
    applyBoardColour,
    restoreBoardColours,
    restoreTablePattern,
} from "@/shared/lib";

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
        document.documentElement.removeAttribute("data-table-pattern");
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
            "--ronin-back-end": "#004883",
            "--ronin-back-light": "#4e8ecf",
            "--ronin-back-rim": "#5797d9",
            "--ronin-back-shade": "#2c6cab",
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

    it("inks the table pattern dark over a light table and light again over a dark one", () => {
        applyBoardColour("tableColour", "#c9c3b6");
        expect(inline("--ronin-table-pattern-ink")).toBe("var(--ronin-table-pattern-ink-on-light)");
        expect(inline("--ronin-table-pattern-ink-strong")).toBe(
            "var(--ronin-table-pattern-ink-on-light)",
        );

        applyBoardColour("tableColour", "#111111");
        expect(inline("--ronin-table-pattern-ink")).toBe("");
        expect(inline("--ronin-table-pattern-ink-strong")).toBe("");
    });

    it("restores a stored table pattern and falls back to seats from a retired one", () => {
        applyBoardAppearanceChange({ setting: "tablePattern", value: "flowers" });
        document.documentElement.removeAttribute("data-table-pattern");

        restoreTablePattern();
        expect(document.documentElement.dataset.tablePattern).toBe("flowers");

        localStorage.setItem("ronin.v2.table-pattern", '"frame"');
        restoreTablePattern();
        expect(document.documentElement.dataset.tablePattern).toBe("seats");
    });

    it("applies nothing from an invalid stored value", () => {
        localStorage.setItem("ronin.v2.table-colour", '"green"');
        localStorage.setItem("ronin.v2.back-colour", "{");

        restoreBoardColours();

        expect(document.documentElement.getAttribute("style") ?? "").toBe("");
    });
});
