import { describe, expect, it } from "vitest";

import { buildTileKit, readCommittedKit, readKitSources } from "#scripts/tile-kit";
import { TILE_FACES_SET } from "@/entities/tile/lib/tile-config";

describe("the game server's tile kit", () => {
    it("is what npm run kit builds from the active tile set, the theme and the tile styles", async () => {
        const built = buildTileKit(await readKitSources(TILE_FACES_SET));

        expect(await readCommittedKit()).toBe(built);
    });
});
