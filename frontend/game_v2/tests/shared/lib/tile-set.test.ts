import { afterEach, describe, expect, it, vi } from "vitest";

import { applyTileSet, pageTileSet, restoreTileSet, subscribeTileSet } from "@/shared/lib";

afterEach(() => {
    applyTileSet("ronin");
    localStorage.clear();
});

describe("tile set", () => {
    it("tells listeners only when the chosen set changes, so picking the shown set loads nothing", () => {
        const listener = vi.fn();
        const stop = subscribeTileSet(listener);

        applyTileSet("ronin");
        applyTileSet("fluffy-stuff");
        applyTileSet("fluffy-stuff");
        stop();
        applyTileSet("ronin");

        expect(listener.mock.calls).toEqual([["fluffy-stuff"]]);
    });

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
