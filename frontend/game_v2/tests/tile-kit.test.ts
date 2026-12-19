import { DEFAULT_TILE_SET } from "@ronin/shared/tile-sets";
import { describe, expect, it } from "vitest";

import { buildTileKit, readCommittedKit, readKitSources } from "#scripts/tile-kit";

describe("the game server's tile kit", () => {
    it("is what npm run kit builds from the flat tile set, the theme and the tile styles", async () => {
        const built = buildTileKit(await readKitSources(DEFAULT_TILE_SET));

        expect(await readCommittedKit()).toBe(built);
    });
});
