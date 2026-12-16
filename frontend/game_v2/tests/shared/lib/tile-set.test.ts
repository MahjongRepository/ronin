import { afterEach, describe, expect, it } from "vitest";

import { applyTileSet, pageTileSet, restoreTileSet } from "@/shared/lib";

afterEach(() => {
    applyTileSet("ronin");
    localStorage.clear();
});

describe("tile set", () => {
    it("restores the kept set on the next page and falls back to Ronin for an unknown one", () => {
        applyTileSet("fluffy-stuff");
        document.documentElement.removeAttribute("data-tile-set");
        restoreTileSet();
        const kept = pageTileSet();
        localStorage.setItem("ronin.v2.tile-set", '"mystery"');
        restoreTileSet();

        expect([kept, pageTileSet()]).toEqual(["fluffy-stuff", "ronin"]);
    });
});
