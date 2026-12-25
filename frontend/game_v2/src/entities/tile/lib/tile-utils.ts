import { TILE_FACES, type TileFace, plainFace } from "@ronin/shared/tile-faces";

import { type GameMode } from "@/shared/game-mode";
import { tileType } from "@/shared/protocol";

const FIVE_RED_MAN = 16;
const FIVE_RED_PIN = 52;
const FIVE_RED_SOU = 88;

/** The red fives (aka-dora) by their 136-format ids, each its own face. */
const RED_FIVE_FACES: ReadonlyMap<number, TileFace> = new Map([
    [FIVE_RED_MAN, "0m"],
    [FIVE_RED_PIN, "0p"],
    [FIVE_RED_SOU, "0s"],
]);

const RED_FIVES: ReadonlySet<number> = new Set(RED_FIVE_FACES.keys());

/** Every tile type's face by its 34-format index: the suits' 1 to 9, then the honors, no red five among them. */
const TYPE_FACES: readonly TileFace[] = TILE_FACES.filter((face) => !face.startsWith("0"));

const MAX_TILE_ID = 135;

function assertValidTileId(tileId: number): void {
    if (!Number.isInteger(tileId) || tileId < 0 || tileId > MAX_TILE_ID) {
        throw new RangeError(`Invalid tile ID: ${tileId} (expected 0–${MAX_TILE_ID})`);
    }
}

/**
 * Convert a 136-format wire tile ID to a display name.
 *
 * Red fives (aka-dora) are IDs 16, 52, 88 — mapped to "0m", "0p", "0s".
 */
function tile136toString(tileId: number, hasAkadora = true): TileFace {
    assertValidTileId(tileId);
    return (hasAkadora ? RED_FIVE_FACES.get(tileId) : undefined) ?? kindFace(tileType(tileId));
}

function kindFace(kind: number): TileFace {
    const face = TYPE_FACES[kind];
    if (face === undefined) {
        throw new RangeError(`Invalid tile type: ${kind}`);
    }
    return face;
}

function doraKind(indicator: TileFace, mode: GameMode): number {
    const kind = mode.doraKindByIndicatorKind[TYPE_FACES.indexOf(plainFace(indicator))];
    if (kind === undefined) {
        throw new RangeError(`The indicator ${indicator} names no dora in ${mode.id}`);
    }
    return kind;
}

function doraFaces(indicators: readonly TileFace[], mode: GameMode): readonly TileFace[] {
    const kinds = indicators.map((indicator) => doraKind(indicator, mode));
    return [...new Set(kinds)].map(kindFace);
}

export {
    doraFaces,
    kindFace,
    tile136toString,
    FIVE_RED_MAN,
    FIVE_RED_PIN,
    FIVE_RED_SOU,
    RED_FIVES,
};
export {
    TILE_FACES,
    compareFaces,
    facesNotation,
    plainFace,
    spokenTileName,
} from "@ronin/shared/tile-faces";
export type { TileFace } from "@ronin/shared/tile-faces";
