import { applyTileSet, pageTileSet, restoreTileSet } from "@ronin/shared/tile-set";
import { afterEach, describe, expect, it } from "vitest";

afterEach(() => {
    applyTileSet("ronin");
    localStorage.clear();
});

describe("tile set", () => {
    it("restores the kept set on the next page and falls back to Ronin for an unknown one", () => {
        applyTileSet("fluffy-stuff");
        document.documentElement.removeAttribute("data-tile-set");
        restoreTileSet();
        expect(pageTileSet()).toBe("fluffy-stuff");

        localStorage.setItem("ronin.v2.tile-set", '"mystery"');
        restoreTileSet();
        expect(pageTileSet()).toBe("ronin");
    });
});
