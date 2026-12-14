import { describe, expect, it } from "vitest";

import { buildTileKit, readCommittedKit, readKitSources } from "#scripts/tile-kit";
import { DEFAULT_TILE_SET } from "@/shared/lib/tile-sets";

describe("the game server's tile kit", () => {
    it("is what npm run kit builds from the flat tile set, the theme and the tile styles", async () => {
        const built = buildTileKit(await readKitSources(DEFAULT_TILE_SET));

        expect(await readCommittedKit()).toBe(built);
    });

    it("refuses a sprite that lacks a face, even the blank one", async () => {
        const sources = await readKitSources(DEFAULT_TILE_SET);
        const sprite = sources.sprite.replace(/<symbol id="tile-5z".*?<\/symbol>/s, "");

        expect(() => buildTileKit({ ...sources, sprite })).toThrow(/missing: 5z/);
    });
});
