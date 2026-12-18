import { isMessageKey, reportI18nError, t } from "@/shared/i18n";
import { tileType } from "@/shared/protocol";

/** Tile face names matching sprite symbol IDs. */
const TILE_FACES = [
    "1m",
    "2m",
    "3m",
    "4m",
    "5m",
    "0m",
    "6m",
    "7m",
    "8m",
    "9m",
    "1p",
    "2p",
    "3p",
    "4p",
    "5p",
    "0p",
    "6p",
    "7p",
    "8p",
    "9p",
    "1s",
    "2s",
    "3s",
    "4s",
    "5s",
    "0s",
    "6s",
    "7s",
    "8s",
    "9s",
    "1z",
    "2z",
    "3z",
    "4z",
    "5z",
    "6z",
    "7z",
] as const;

type TileFace = (typeof TILE_FACES)[number];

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
    return (hasAkadora ? RED_FIVE_FACES.get(tileId) : undefined) ?? TYPE_FACES[tileType(tileId)];
}

function kindFace(kind: number): TileFace {
    return TYPE_FACES[kind];
}

const SUIT_ORDER = "mpsz";
const RANKS_PER_SUIT = 10;
const RED_FIVE_RANK = 4.5;

function faceOrder(face: TileFace): number {
    const [rank, suit] = face;
    return (
        SUIT_ORDER.indexOf(suit) * RANKS_PER_SUIT + (rank === "0" ? RED_FIVE_RANK : Number(rank))
    );
}

function compareFaces(first: TileFace, second: TileFace): number {
    return faceOrder(first) - faceOrder(second);
}

function facesNotation(held: readonly TileFace[], drawn: TileFace | null): string {
    const faces = drawn === null ? held : [...held, drawn];
    return faces
        .map((face, index) => {
            const [digit, suit] = face;
            return faces[index + 1]?.[1] === suit && index + 1 !== held.length ? digit : face;
        })
        .join("");
}

function plainFace(face: TileFace): TileFace {
    switch (face) {
        case "0m": {
            return "5m";
        }
        case "0p": {
            return "5p";
        }
        case "0s": {
            return "5s";
        }
        default: {
            return face;
        }
    }
}

const SUIT_KINDS = 9;
const WIND_KINDS = 4;
const DRAGON_KINDS = 3;
const FIRST_WIND = 3 * SUIT_KINDS;
const FIRST_DRAGON = FIRST_WIND + WIND_KINDS;

/** The run of kinds an indicator's kind wraps within: its suit's nine ranks, the four winds or the three dragons. */
function kindRun(kind: number): { readonly first: number; readonly size: number } {
    if (kind < FIRST_WIND) {
        return { first: kind - (kind % SUIT_KINDS), size: SUIT_KINDS };
    }
    return kind < FIRST_DRAGON
        ? { first: FIRST_WIND, size: WIND_KINDS }
        : { first: FIRST_DRAGON, size: DRAGON_KINDS };
}

/** The dora an indicator names: the next kind of its run, the last wrapping to the first. */
function doraFace(indicator: TileFace): TileFace {
    const kind = TYPE_FACES.indexOf(plainFace(indicator));
    const { first, size } = kindRun(kind);
    return TYPE_FACES[first + ((kind - first + 1) % size)];
}

function spokenTileName(face: TileFace): string {
    const [rank, suit] = face;
    const key = `tile.spoken.${suit}${rank}`;
    if (isMessageKey(key)) {
        return t(key);
    }
    reportI18nError(key, "unknown tile face");
    return t("tile.unknown");
}

export {
    compareFaces,
    doraFace,
    facesNotation,
    kindFace,
    plainFace,
    tile136toString,
    spokenTileName,
    TILE_FACES,
    FIVE_RED_MAN,
    FIVE_RED_PIN,
    FIVE_RED_SOU,
    RED_FIVES,
};
export type { TileFace };
