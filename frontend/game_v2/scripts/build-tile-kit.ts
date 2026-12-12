import { writeFile } from "node:fs/promises";

import { FLAT_TILE_SET } from "../src/entities/tile/lib/tile-config.ts";
import { measureArtClearance } from "./tile-kit-clearance.ts";
import { KIT_FACES, TILE_KIT_OUTPUT, buildTileKit, readKitSources } from "./tile-kit.ts";

const BLANK_FACES: ReadonlySet<string> = new Set(["5z"]);
const PAINTED_FACES: readonly string[] = KIT_FACES.filter((face) => !BLANK_FACES.has(face));

async function main(): Promise<void> {
    const kit = buildTileKit(await readKitSources(FLAT_TILE_SET));
    const clearances = await measureArtClearance(kit);
    const measured = new Set(clearances.map(({ face }) => face));
    const unpainted = PAINTED_FACES.filter((face) => !measured.has(face));
    if (unpainted.length > 0) {
        throw new Error(`no art painted for ${unpainted.join(", ")}`);
    }
    const crowded = clearances.filter(({ least }) => least < 0);
    if (crowded.length > 0) {
        const faces = crowded.map(({ face, least }) => `${face} (${least.toFixed(1)})`).join(", ");
        throw new Error(`art reaches the card's rim, in card units: ${faces}`);
    }
    await writeFile(TILE_KIT_OUTPUT, kit);
    console.log(`Tile kit: ${Buffer.byteLength(kit)} bytes`);
}

main().catch((error) => {
    console.error("Tile kit generation failed:", error);
    process.exit(1);
});
