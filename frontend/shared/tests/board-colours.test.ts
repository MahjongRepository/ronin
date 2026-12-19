import {
    applyBoardAppearanceChange,
    applyBoardColour,
    restoreBoardColours,
} from "@ronin/shared/board-colours";
import { restoreTablePattern } from "@ronin/shared/table-pattern";
import { afterEach, describe, expect, it } from "vitest";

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

    it("keeps a white or black back's derived shades distinct from the base", () => {
        applyBoardColour("backColour", "#ffffff");
        expect(inline("--ronin-back")).toBe("#ffffff");
        expect(new Set(BACK_PROPERTIES.map(inline)).size).toBe(BACK_PROPERTIES.length);

        applyBoardColour("backColour", "#000000");
        expect(inline("--ronin-back")).toBe("#000000");
        expect(new Set(BACK_PROPERTIES.map(inline)).size).toBe(BACK_PROPERTIES.length);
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
