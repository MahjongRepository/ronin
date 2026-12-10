import { writeFile } from "node:fs/promises";

import { TILE_FACES_SET } from "../src/entities/tile/lib/tile-config.ts";
import { TILE_KIT_OUTPUT, buildTileKit, readKitSources } from "./tile-kit.ts";

async function main(): Promise<void> {
    const kit = buildTileKit(await readKitSources(TILE_FACES_SET));
    await writeFile(TILE_KIT_OUTPUT, kit);
    console.log(`Tile kit: ${Buffer.byteLength(kit)} bytes`);
}

main().catch((error) => {
    console.error("Tile kit generation failed:", error);
    process.exit(1);
});
